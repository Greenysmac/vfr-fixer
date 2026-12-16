/**
 * A real encode on the software fallback (no hardware encoder in the job) with the GPL FFmpeg build (libx265 at
 * ultrafast), skipped where that build or MediaInfo is missing. A 3-second 320 x 240 clip, 60 fps for its first second
 * and 30 fps after, is made first, then conformed to HEVC at 30 and read back: codec, pixel format, constant frame rate
 * and a keyframe every second.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "module";
import { runConform } from "./ffmpeg";
import { rateByLabel } from "../../shared/conform/rates";
import { verifyOutput } from "../../shared/conform/verify";
import { quality, SOFTWARE_QUALITY } from "../../shared/conform/encode";
import type { Codec, PictureFormat } from "../../shared/conform/encode";
import { mediaDetails, normalizeTracks } from "../../shared/utils";

const req = createRequire(import.meta.url);
const fs = req("fs");
const os = req("os");
const path = req("path");
const cp = req("child_process");
const GPL_FFMPEG = path.join(os.homedir(), ".cache/vfr-scanner-ffmpeg/out", os.arch() === "arm64" ? "mac-arm64" : "mac-x64", "ffmpeg");
const hasMediainfo = (() => { try { cp.execFileSync("mediainfo", ["--Version"]); return true; } catch { return false; } })();
const live = os.platform() === "darwin" && fs.existsSync(GPL_FFMPEG) && hasMediainfo;
const tmp = path.join(os.tmpdir(), "vfr-scanner-sw-test-" + process.pid);
const details = (file: string) => mediaDetails(normalizeTracks(JSON.parse(cp.execFileSync("mediainfo", ["--Output=JSON", file]).toString())));

/** The time of each keyframe, from FFmpeg's showinfo filter on a decode. */
function keyframeTimes(file: string): number[] {
  const r = cp.spawnSync(GPL_FFMPEG, ["-hide_banner", "-nostdin", "-i", file, "-map", "0:v:0", "-vf", "showinfo", "-f", "null", "-"], { encoding: "utf8" });
  const out: number[] = [];
  for (const line of String(r.stderr).split("\n")) {
    const m = /pts_time:\s*([\d.]+).*iskey:1/.exec(line);
    if (m) out.push(Number(m[1]));
  }
  return out;
}

describe.skipIf(!live)("software encoders with the GPL FFmpeg on a Mac", () => {
  const src = path.join(tmp, "vfr-source.mp4");
  beforeAll(() => {
    fs.mkdirSync(tmp, { recursive: true });
    // 60 frames over the first second, then 60 frames over the next two: a variable frame rate source with a 60 maximum.
    cp.execFileSync(GPL_FFMPEG, [
      "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=60:duration=2",
      "-vf", "setpts='if(lt(N,60),N/60,1+(N-60)/30)/TB'", "-fps_mode", "passthrough", "-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-x265-params", "log-level=error", src,
    ]);
  });
  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const cases: Array<{ codec: Codec; format: PictureFormat; name: string; pixFmt: RegExp }> = [
    { codec: "hevc", format: "8bit420", name: "HEVC", pixFmt: /yuv420p/ },
    // The deeper formats the fallback keeps on any machine (asked for directly here; the plan asks for the source's).
    { codec: "hevc", format: "10bit422", name: "HEVC", pixFmt: /yuv422p10le/ },
    { codec: "hevc", format: "12bit420", name: "HEVC", pixFmt: /yuv420p12le/ },
  ];
  for (const c of cases) {
    it(`conforms the VFR clip to ${c.codec} ${c.format} at 30 with libx265, CFR, with a keyframe every second`, async () => {
      const sd = details(src);
      expect(sd.frameRateMode).toBe("VFR");
      const out = path.join(tmp, `vfr-source ${c.codec} ${c.format} CFR 30.mov`);
      const rate = { ...rateByLabel("30")!, from: "maximum" as const };
      const r = await runConform(req, GPL_FFMPEG, { source: src, output: out, rate, container: "mov" as const, codec: c.codec, format: c.format, details: sd }, () => {}).done;
      expect(r.error).toBeNull();
      const od = details(out);
      expect(od.format).toBe(c.name);
      expect(verifyOutput({ source: sd, output: od, rate, format: c.format })).toEqual([]);
      const info = cp.spawnSync(GPL_FFMPEG, ["-hide_banner", "-i", out], { encoding: "utf8" }).stderr as string;
      const video = info.split("\n").find((l) => /Video:/.test(l))!;
      expect(video).toMatch(c.pixFmt);
      expect(video).toContain("(hvc1 /");
      // Encoded by the software encoder at the table's CRF with a 30-frame keyint, as the encoder's own settings in the file say.
      const raw = JSON.parse(cp.execFileSync("mediainfo", ["--Output=JSON", out]).toString()).media.track.find((t: any) => t["@type"] === "Video");
      expect(raw.Encoded_Library_Name).toBe("x265");
      const set = String(raw.Encoded_Library_Settings);
      expect(set).toMatch(new RegExp(`(^| )crf=${quality(SOFTWARE_QUALITY.hevc.encoder, sd)}\\.0( |$)`));
      expect(set).toMatch(/(^| )keyint=30( |$)/);
      expect(set).toMatch(/(^| )min-keyint=30( |$)/);
      expect(set).toMatch(/(^| )scenecut=0( |$)/);
      // Closed GOP: x265 says so.
      expect(set).toMatch(/(^| )no-open-gop( |$)/);
      const keys = keyframeTimes(out);
      expect(keys[0]).toBe(0);
      // No gap longer than a second between keyframes, through to the end.
      const ends = [...keys, od.durationSec!];
      for (let k = 1; k < ends.length; k++) expect(ends[k] - ends[k - 1]).toBeLessThanOrEqual(1.0001);
      // Every keyframe on a whole second, and one on each whole second of the clip.
      for (const t of keys) expect(Math.abs(t - Math.round(t))).toBeLessThan(0.001);
      expect(keys.map(Math.round)).toEqual(Array.from({ length: Math.ceil(od.durationSec! - 0.001) }, (_, k) => k));
    }, 120000);
  }
});
