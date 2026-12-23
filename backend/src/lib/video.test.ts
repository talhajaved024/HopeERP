import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { WHATSAPP_VIDEO_MAX_BYTES } from "@hope/shared";
import { encodingFor, ffmpegConverter, sniffContainer, UnusableVideoError } from "./video";

describe("sniffContainer", () => {
  it("knows a video by its content, not by its name", () => {
    expect(sniffContainer(Buffer.from("\0\0\0\x14ftypqt  "))).toBe("mov");
    expect(sniffContainer(Buffer.from("\0\0\0\x20ftypisom"))).toBe("mov");
    expect(sniffContainer(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe("matroska");
    for (const other of ["#EXTM3U\nhttp://x", "<html>", "RIFF    AVI ", ""]) expect(sniffContainer(Buffer.from(other))).toBeNull();
  });
});

describe("encodingFor", () => {
  it("makes videos of up to about four minutes fit WhatsApp", () => {
    for (const seconds of [1, 10, 60, 120, 240, 255]) {
      const { kbps } = encodingFor(seconds);
      expect(((kbps + 96) * 1000 * seconds) / 8, `${seconds}s`).toBeLessThan(WHATSAPP_VIDEO_MAX_BYTES);
    }
    expect(encodingFor(30)).toEqual({ kbps: 2500, maxEdge: 1280 });
    expect(encodingFor(600)).toEqual({ kbps: 900, maxEdge: 960 });
  });
});

/** Runs wherever FFmpeg is installed: on GitHub, and in the worker image. */
describe.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)("the real converter", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hope-video-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("turns a phone's portrait MOV into an upright MP4 without its location", async () => {
    const input = path.join(dir, "in.mov");
    // Filmed on its side: the picture is stored lying down with a rotation mark, as phones do.
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1920x1080:rate=60:duration=3", "-f", "lavfi", "-i", "sine=duration=3", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-metadata", "location=+31.5204+074.3587/", "-f", "mov", path.join(dir, "flat.mov")]);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-display_rotation", "90", "-i", path.join(dir, "flat.mov"), "-c", "copy", "-map_metadata", "0", "-f", "mov", input]);
    const made = await ffmpegConverter.convert(input, "mov", dir);
    expect(made).toEqual({ widthPx: 720, heightPx: 1280, durationSeconds: 3 });
    const video = readFileSync(path.join(dir, "video.mp4"));
    expect(video.toString("latin1", 4, 8)).toBe("ftyp");
    expect(video.includes("+31.5204")).toBe(false);
    expect(statSync(path.join(dir, "poster.png")).size).toBeGreaterThan(1000);
  }, 60_000);

  it("refuses a file that only looks like a video", async () => {
    const input = path.join(dir, "broken.mov");
    writeFileSync(input, Buffer.concat([Buffer.from("\0\0\0\x14ftypqt  \0\0\0\0qt  "), Buffer.alloc(2000, 7)]));
    await expect(ffmpegConverter.convert(input, "mov", dir)).rejects.toBeInstanceOf(UnusableVideoError);
  });
});
