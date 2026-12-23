/**
 * Proves that this machine can convert a phone's video: makes a short QuickTime film, as an iPhone would
 * store it, and converts it exactly as an upload is. Used by deploy/hostinger/smoke.sh, and by hand:
 *   "${hope[@]}" run --rm -T --no-deps worker node dist/check-video.js
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ffmpegConverter, VIDEO_FILE } from "../src/lib/video";

const dir = await mkdtemp(path.join(tmpdir(), "hope-check-video-"));
try {
  const flat = path.join(dir, "flat.mov");
  const input = path.join(dir, "input.mov");
  const quiet = ["-nostdin", "-v", "error", "-y"];
  // iPhones record H.265, lying down with a rotation mark, and write the place into the file.
  execFileSync("ffmpeg", [...quiet, "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=60:duration=4", "-f", "lavfi", "-i", "sine=duration=4", "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none", "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", "-c:a", "aac", flat]);
  execFileSync("ffmpeg", [...quiet, "-display_rotation", "90", "-i", flat, "-c", "copy", "-metadata", "location=+31.5204+074.3587/", input]);
  const started = Date.now();
  const made = await ffmpegConverter.convert(input, "mov", dir);
  if (made.widthPx !== 720 || made.heightPx !== 1280 || made.durationSeconds !== 4) throw new Error(`Unexpected result: ${JSON.stringify(made)}`);
  const codec = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name:format_tags=location", "-of", "csv=p=0", path.join(dir, VIDEO_FILE)]).toString().trim().split(/\s+/);
  if (codec.join() !== "h264,aac") throw new Error(`Unexpected result: ${codec.join()}`);
  console.log(`Video conversion works (4 s of film in ${((Date.now() - started) / 1000).toFixed(1)} s, ${(await stat(path.join(dir, VIDEO_FILE))).size} bytes)`);
} finally {
  await rm(dir, { recursive: true, force: true });
}
