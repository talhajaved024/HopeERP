import { spawn } from "node:child_process";
import { constants, setPriority } from "node:os";
import path from "node:path";
import { PROJECT_VIDEO_MAX_SECONDS, WHATSAPP_VIDEO_MAX_BYTES } from "@hope/shared";
import { logger } from "./logger";

/**
 * Converts a phone video to a small H.264 MP4 that every browser and WhatsApp can play, with FFmpeg.
 * The input comes from outside, so FFmpeg reads one local file as the container we recognised, opens
 * nothing else (no network, no playlists), and is stopped when it takes too long.
 */
export type VideoContainer = "mov" | "matroska";

export interface ConvertedVideo {
  widthPx: number;
  heightPx: number;
  durationSeconds: number;
}

/** A reason the person who uploaded the video can act on. Final: trying again would not help. */
export class UnusableVideoError extends Error {}

export interface VideoConverter {
  /** Writes `<dir>/video.mp4` and `<dir>/poster.png`. */
  convert(input: string, container: VideoContainer, dir: string): Promise<ConvertedVideo>;
}

export const VIDEO_FILE = "video.mp4";
export const POSTER_FILE = "poster.png";

/** MP4, MOV and 3GP (ISO media, with or without a leading `ftyp`), or WebM. By content, never by name. */
export function sniffContainer(head: Buffer): VideoContainer | null {
  if (head.length >= 8 && ["ftyp", "moov", "mdat", "wide", "free"].includes(head.toString("latin1", 4, 8))) return "mov";
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return "matroska";
  return null;
}

const AUDIO_KBPS = 96;
/** Room for the container and the rate control's tolerance. */
const TARGET_BYTES = WHATSAPP_VIDEO_MAX_BYTES * 0.9;

/**
 * Picture size and bit rate. Up to about four minutes a video is made to fit WhatsApp; a longer one
 * would look poor at that size, so it keeps a normal rate and is shown in the portals only.
 */
export function encodingFor(durationSeconds: number): { kbps: number; maxEdge: number } {
  const budget = Math.floor((TARGET_BYTES * 8) / 1000 / Math.max(durationSeconds, 1)) - AUDIO_KBPS;
  if (budget < 350) return { kbps: 900, maxEdge: 960 };
  return { kbps: Math.min(budget, 2500), maxEdge: budget < 800 ? 854 : 1280 };
}

const SAFE_INPUT = ["-protocol_whitelist", "file"];
const CONVERT_TIMEOUT_MS = 20 * 60_000;
/** A little over 4K (4096 x 2304). Memory for decoding grows with the picture, and the server also runs the database. */
const MAX_PIXELS = 4096 * 2304;

function run(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      // Not the worker's own environment: it holds the database password and the keys.
      env: { PATH: process.env.PATH },
    });
    try {
      // The server also answers people: conversion takes what they leave.
      if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Not allowed everywhere; it only makes the conversion less polite.
    }
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (err = (err + d.toString("utf8")).slice(-2000)));
    child.on("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (e.code !== "ENOENT") return reject(e);
      logger.error({ command }, "FFmpeg is not installed: videos cannot be converted");
      reject(new UnusableVideoError("Videos can't be converted on this server yet. Send photos instead."));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(out);
      logger.warn({ command, code, timedOut, detail: err.slice(-500) }, "video tool refused a file");
      reject(new UnusableVideoError(timedOut ? "The video took too long to convert. Send a shorter one." : "The video could not be read. Record it again, or send it as MP4."));
    });
  });
}

interface Probe {
  format?: { duration?: string };
  streams?: { codec_type?: string; width?: number; height?: number }[];
}

async function probe(file: string, container: VideoContainer): Promise<Probe> {
  const args = ["-v", "error", ...SAFE_INPUT, "-f", container, "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file];
  return JSON.parse(await run("ffprobe", args, 60_000)) as Probe;
}

export const ffmpegConverter: VideoConverter = {
  async convert(input, container, dir) {
    const source = await probe(input, container);
    const duration = Number(source.format?.duration);
    const film = source.streams?.find((s) => s.codec_type === "video");
    if (!film?.width || !film.height || !Number.isFinite(duration) || duration <= 0)
      throw new UnusableVideoError("The file has no video in it");
    if (duration > PROJECT_VIDEO_MAX_SECONDS) throw new UnusableVideoError(`Videos can be at most ${PROJECT_VIDEO_MAX_SECONDS / 60} minutes long`);

    if (film.width * film.height > MAX_PIXELS) throw new UnusableVideoError("The picture is too large. Record the video in 4K or lower.");

    const { kbps, maxEdge } = encodingFor(duration);
    const video = path.join(dir, VIDEO_FILE);
    // FFmpeg turns the picture upright first; then the longer edge is limited, both edges kept even.
    const scale = `scale=w='if(gte(iw,ih),min(${maxEdge},trunc(iw/2)*2),-2)':h='if(gte(iw,ih),-2,min(${maxEdge},trunc(ih/2)*2))',format=yuv420p`;
    await run(
      "ffmpeg",
      [
        "-nostdin", "-v", "error", "-y", ...SAFE_INPUT, "-f", container, "-i", input,
        // One picture and one sound track; no subtitles, data, chapters, or metadata (phones store where it was filmed).
        "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
        "-vf", scale, "-fpsmax", "30",
        // The length is only what the file says about itself: a longer film is cut there.
        "-t", String(Math.min(duration * 1.05 + 2, PROJECT_VIDEO_MAX_SECONDS + 1)),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-maxrate", `${kbps}k`, "-bufsize", `${kbps}k`, "-threads", "2",
        "-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`, "-ac", "2", "-movflags", "+faststart", video,
      ],
      CONVERT_TIMEOUT_MS,
    );
    const poster = path.join(dir, POSTER_FILE);
    await run("ffmpeg", ["-nostdin", "-v", "error", "-y", "-ss", String(Math.min(1, duration / 2)), "-i", video, "-frames:v", "1", "-update", "1", poster], 60_000);

    const made = await probe(video, "mov");
    const picture = made.streams?.find((s) => s.codec_type === "video");
    return { widthPx: picture?.width ?? 0, heightPx: picture?.height ?? 0, durationSeconds: Math.round(duration) };
  },
};

let current: VideoConverter = ffmpegConverter;
export const getVideoConverter = (): VideoConverter => current;
/** Swapped by tests, which run without FFmpeg. */
export function setVideoConverter(converter: VideoConverter): void {
  current = converter;
}
