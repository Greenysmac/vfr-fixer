/**
 * Runs the real FFmpeg on this machine when there is one (skipped otherwise):
 * the probe, and a short conform of the test clips read back with MediaInfo.
 */
import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { findFfmpeg, probeHardware, runConform, freeBytes, findAddMeta, addMetadataTracks, ffmpegExitLine } from "./ffmpeg";
import { rateByLabel } from "../../shared/conform/rates";
import { verifyOutput } from "../../shared/conform/verify";
import { mediaDetails, normalizeTracks } from "../../shared/utils";

const req = createRequire(import.meta.url);
const fs = req("fs");
const os = req("os");
const path = req("path");
const cp = req("child_process");
const ffmpeg = findFfmpeg(req, null);
const hasMediainfo = (() => { try { cp.execFileSync("mediainfo", ["--Version"]); return true; } catch { return false; } })();
// The live tests run only when VFR_TEST_MEDIA names a folder of test clips holding "VFR files RR/RR - Img 1127.mp4" and "HEVC HDR iPhone video IMG_2079.MOV".
const TEST_MEDIA = process.env.VFR_TEST_MEDIA || "";
const live = !!ffmpeg && hasMediainfo && TEST_MEDIA !== "" && fs.existsSync(TEST_MEDIA) && os.platform() === "darwin";
const tmp = path.join(os.tmpdir(), "vfr-scanner-test-" + process.pid);

const details = (file: string) => mediaDetails(normalizeTracks(JSON.parse(cp.execFileSync("mediainfo", ["--Output=JSON", file]).toString())));
const readFormat = async (file: string) => { const d = details(file); return { bitDepth: d.bitDepth, chroma: d.chroma }; };

describe.skipIf(!live)("FFmpeg on a Mac", () => {
  it("probe finds what an Apple silicon Mac measured", async () => {
    const p = await probeHardware(req, ffmpeg!, readFormat, tmp);
    expect(p.platform).toBe("mac");
    // H.264 is no longer tested: neither the encoder nor its playback.
    expect(Object.keys(p.hardware).sort()).toEqual(["hevc", "prores"]);
    expect(p.hardware.hevc!.formats).toEqual(expect.arrayContaining(["8bit420", "10bit420"]));
    expect(Object.keys(p.software)).toEqual(["prores"]);
    // Each format that encoded was also decoded: VideoToolbox plays them back in hardware on the Mac.
    expect(p.playback!.hevc!["10bit420"]).toBe("hardware");
    expect(Object.keys(p.playback!).indexOf("h264")).toBe(-1);
    expect(p.hardware.prores!.formats).toEqual(["10bit422"]);
  }, 120000);

  it("conforms 1127 (VFR, max 30) to ProRes 30 that passes the check", async () => {
    const src = path.join(TEST_MEDIA, "VFR files RR/RR - Img 1127.mp4");
    const out = path.join(tmp, "RR - Img 1127 CFR 30.mov");
    try { fs.unlinkSync(out); } catch (_) {}
    const rate = { ...rateByLabel("30")!, from: "maximum" as const };
    const sd = details(src);
    let last = 0;
    const h = runConform(req, ffmpeg!, { source: src, output: out, rate, container: "mov" as const, codec: "prores", format: "10bit422", details: sd, hardwareEncoder: "prores_videotoolbox" }, (p) => (last = p.outTimeSec));
    const r = await h.done;
    expect(r.error).toBeNull();
    expect(last).toBeGreaterThan(5);
    expect(verifyOutput({ source: sd, output: details(out), rate, format: "10bit422" })).toEqual([]);
    // Never overwrites: a second run refuses and leaves the file.
    const again = await runConform(req, ffmpeg!, { source: src, output: out, rate, container: "mov" as const, codec: "prores", format: "10bit422", details: sd }, () => {}).done;
    expect(again.ok).toBe(false);
    expect(fs.existsSync(out)).toBe(true);
  }, 120000);

  it("free space reads a number", async () => {
    expect(await freeBytes(req, path.join(tmp, "not yet", "made"))).toBeGreaterThan(0);
  });

  it("the Mac metadata tool keeps the iPhone's metadata tracks and HLG", async () => {
    const tool = findAddMeta(req, path.resolve("src"));
    if (!tool) return;
    const src = path.join(TEST_MEDIA, "HEVC HDR iPhone video IMG_2079.MOV");
    const enc = path.join(tmp, "IMG_2079 encoding.mov");
    const fin = path.join(tmp, "IMG_2079 CFR 24.mov");
    for (const f of [enc, fin]) try { fs.unlinkSync(f); } catch (_) {}
    const sd = details(src);
    const rate = { ...rateByLabel("24")!, from: "average" as const };
    const r = await runConform(req, ffmpeg!, { source: src, output: enc, rate, container: "mov" as const, codec: "hevc", format: "10bit420", details: sd, hardwareEncoder: "hevc_videotoolbox" }, () => {}).done;
    expect(r.error).toBeNull();
    expect(await addMetadataTracks(req, tool, enc, src, fin)).toBeNull();
    const od = details(fin);
    expect(od.timedMetadataTracks).toBe(sd.timedMetadataTracks);
    expect(verifyOutput({ source: sd, output: od, rate, format: "10bit420" })).toEqual([]);
    expect(fs.existsSync(enc)).toBe(true); // kept until the caller has checked `fin`
  }, 300000);
});

describe("an encode that ends without a file says why in words on Windows", () => {
  it("a killed FFmpeg: the words, with the code after them", () => {
    expect(ffmpegExitLine(4294967295, "")).toBe("FFmpeg stopped before it finished (code 4294967295).");
    expect(ffmpegExitLine(4294967295, "frame=  120 fps= 60 q=28.0 size=    1024kB time=00:00:04.00")).toBe("FFmpeg stopped before it finished (code 4294967295).");
    expect(ffmpegExitLine(null, "")).toBe("FFmpeg stopped before it finished.");
  });
  it("FFmpeg's own last line when it said what went wrong", () => {
    expect(ffmpegExitLine(1, "x\nNo space left on device")).toBe("No space left on device");
  });
});
