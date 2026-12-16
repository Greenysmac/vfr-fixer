import { readFileSync } from "fs";
import { describe, it, expect } from "vitest";
import { ffmpegArgs, canCopyAudio, decodableAudio, audioProblem, outputFormat, pictureFormat, lossLine, hardwareSizeProblem, colorArgs, colorFilter, HARDWARE_QUALITY, QUALITY, FILE_CLASSES, BITS_PER_PIXEL, bitsPerPixel, hardwarePixFmt, readBackMatches, videoArgs, gopSize, codecAvailability, codecAvailabilities, runCodec, runCodecNote, speedFor, keepsMore, encoderFor } from "./encode";
import type { ProbeResult } from "./encode";
import { rateByLabel } from "./rates";
import type { MediaDetails } from "../types";
import { M1_MAX } from "./fixtures";
import { verifyOutput } from "./verify";

const d = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "HEVC", width: 3840, height: 2160, bitDepth: 10, chroma: "4:2:0",
  primaries: "BT.2020", transfer: "HLG", matrix: "BT.2020 non-constant", hdrFormat: "Dolby Vision",
  frameRate: 24, frameRateOriginal: null, frameRateMin: 23.077, frameRateMax: 24, frameRateMode: "VFR",
  frameCount: 646, durationSec: 26.92, rotation: 0, audioTracks: 2, timedMetadataTracks: 5, encodedApplication: null, encodedLibrary: "Apple QuickTime", ...over,
});


describe("picture formats", () => {
  it("reads the iPhone HLG clip as 10-bit 4:2:0", () => {
    expect(pictureFormat(d())).toBe("10bit420");
  });
  it("HEVC keeps a 10-bit file 10-bit, in hardware on the M1 Max", () => {
    expect(encoderFor("hevc", "10bit420", null, M1_MAX)).toEqual({ speed: "hardware", encoder: "hevc_videotoolbox", format: "10bit420" });
    expect(encoderFor("hevc", "8bit420", null, M1_MAX)).toEqual({ speed: "hardware", encoder: "hevc_videotoolbox", format: "8bit420" });
  });
  it("hardware HEVC keeps 10-bit 4:2:2 on the M1 Max", () => {
    expect(outputFormat("hevc", "10bit422", M1_MAX)).toBe("10bit422");
  });
  it("HEVC makes a 12-bit 4:2:2 source in libx265 on the M1 Max, and an 8-bit 4:2:2 one as 10-bit 4:2:2 in hardware", () => {
    expect(encoderFor("hevc", "12bit422", null, M1_MAX)).toEqual({ speed: "software", encoder: "libx265", format: "12bit422" });
    expect(encoderFor("hevc", "8bit422", null, M1_MAX)).toEqual({ speed: "hardware", encoder: "hevc_videotoolbox", format: "10bit422" });
  });
  it("ProRes 422 loses nothing from an 8-bit 4:2:0 phone clip", () => {
    expect(lossLine("8bit420", outputFormat("prores", "8bit420", M1_MAX))).toBeNull();
  });
  it("hardware HEVC refuses a frame beyond its measured limit, either way up", () => {
    expect(hardwareSizeProblem("hevc", d({ width: 12288, height: 6480 }), M1_MAX)).toMatch(/larger/);
    expect(hardwareSizeProblem("hevc", d({ width: 4320, height: 8192 }), M1_MAX)).toBeNull();
  });
});

describe("12-bit sources", () => {
  const twelve = d({ bitDepth: 12, chroma: "4:2:2", transfer: "BT.709", primaries: "BT.709", matrix: "BT.709", hdrFormat: null });
  it("reads a 12-bit 4:2:2 source as 12-bit", () => {
    expect(pictureFormat(twelve)).toBe("12bit422");
    expect(pictureFormat(d({ bitDepth: 12 }))).toBe("12bit420");
  });
  it("HEVC keeps 12-bit in libx265 (the hardware stops at 10), ProRes goes to 10-bit, and says so", () => {
    expect(encoderFor("hevc", "12bit422", null, M1_MAX)).toEqual({ speed: "software", encoder: "libx265", format: "12bit422" });
    expect(outputFormat("hevc", "12bit420", M1_MAX)).toBe("12bit420");
    expect(lossLine("12bit422", "10bit422")).toBe("12-bit 4:2:2 becomes 10-bit 4:2:2");
    expect(lossLine("12bit420", outputFormat("prores", "12bit420", M1_MAX))).toBe("12-bit 4:2:0 becomes 10-bit 4:2:2");
    expect(lossLine("12bit422", outputFormat("prores", "12bit422", M1_MAX))).toBe("12-bit 4:2:2 becomes 10-bit 4:2:2");
    const a = ffmpegArgs({ source: "/in/a.mov", output: "/out/a.mov", rate: { ...rateByLabel("24")!, from: "average" }, container: "mov" as const, codec: "hevc", format: "10bit422", details: twelve, hardwareEncoder: "hevc_videotoolbox" }).join(" ");
    expect(a).toContain("-pix_fmt p210le");
    expect(a).not.toMatch(/12le/);
  });
  it("the check accepts a 12-bit output and refuses a 10-bit one when 12-bit was planned", () => {
    const rate = { ...rateByLabel("24")!, from: "average" as const };
    const out = (bitDepth: number) => d({ bitDepth, chroma: "4:2:2", frameRateMode: "CFR", frameRate: 24, frameRateMin: null, frameRateMax: null });
    expect(verifyOutput({ source: twelve, output: out(12), rate, format: "12bit422" })).toEqual([]);
    expect(verifyOutput({ source: twelve, output: out(10), rate, format: "12bit422" })).toEqual(["it came out 10-bit 4:2:2, not 12-bit 4:2:2"]);
  });
});

describe("sources above 12 bit", () => {
  const deep = (bitDepth: number, chroma = "4:2:0") => d({ bitDepth, chroma, transfer: "BT.709", primaries: "BT.709", matrix: "BT.709", hdrFormat: null });
  it("are not read as 12-bit", () => {
    expect(pictureFormat(deep(14))).toBe("16bit420");
    expect(pictureFormat(deep(16, "4:2:2"))).toBe("16bit422");
    expect(pictureFormat(deep(12))).toBe("12bit420");
  });
  it("HEVC says 12-bit, ProRes 10-bit, and nothing is silent", () => {
    expect(lossLine("16bit420", outputFormat("hevc", "16bit420", M1_MAX))).toBe("14-bit or 16-bit 4:2:0 becomes 12-bit 4:2:0");
    expect(lossLine("16bit422", outputFormat("hevc", "16bit422", M1_MAX))).toBe("14-bit or 16-bit 4:2:2 becomes 12-bit 4:2:2");
    expect(lossLine("16bit422", outputFormat("prores", "16bit422", M1_MAX))).toMatch(/becomes 10-bit 4:2:2$/);
  });
});

describe("the FFmpeg command", () => {
  const job = (over = {}) => ({
    source: "/in/IMG_2079.MOV", output: "/out/IMG_2079 CFR 24.mov", rate: { ...rateByLabel("24")!, from: "average" as const },
    container: "mov" as const, codec: "hevc" as const, format: "10bit420" as const, details: d(), hardwareEncoder: "hevc_videotoolbox", ...over,
  });
  it("maps the first real video stream (0:V:0 leaves out attached pictures)", () => {
    const a = ffmpegArgs(job());
    expect(a).toContain("0:V:0");
    expect(a).not.toContain("0:v:0");
  });
  it("hardware HEVC 10-bit, HLG tags, constant rate, audio copied, never overwrites", () => {
    const a = ffmpegArgs(job());
    // A 4K 10-bit file: q 41 (QUALITY, class "4K 10-bit").
    expect(a.join(" ")).toContain("-c:v hevc_videotoolbox -allow_sw 0 -q:v 41 -g 24 -bf 0 -profile:v main10 -tag:v hvc1 -pix_fmt p010le");
    expect(a.join(" ")).toContain("-color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc");
    expect(a.join(" ")).toContain("-fps_mode cfr -r 24");
    expect(a).toContain("-n");
    expect(a.join(" ")).toContain("-map 0:V:0 -map 0:a? ");
    expect(a.join(" ")).toContain("-c:a copy");
    expect(a.join(" ")).toContain("-noautorotate -i /in/IMG_2079.MOV");
    expect(a[a.length - 1]).toBe("/out/IMG_2079 CFR 24.mov");
  });
  it("29.97 goes in as the exact fraction", () => {
    expect(ffmpegArgs(job({ rate: { ...rateByLabel("29.97")!, from: "original" } })).join(" ")).toContain("-r 30000/1001");
  });
  it("hardware ProRes matches the relink test command", () => {
    expect(ffmpegArgs(job({ codec: "prores", format: "10bit422", hardwareEncoder: "prores_videotoolbox" })).join(" "))
      .toContain("-c:v prores_videotoolbox -profile:v standard -allow_sw 0 -pix_fmt p210le");
  });
  it("ProRes without a hardware encoder uses prores_ks", () => {
    expect(ffmpegArgs(job({ codec: "prores", format: "10bit422", hardwareEncoder: undefined })).join(" "))
      .toContain("-c:v prores_ks -profile:v 2 -vendor apl0 -pix_fmt yuv422p10le");
  });
  it("names libx265 only when the job has no hardware encoder, and never libx264", () => {
    for (const codec of ["hevc", "prores"] as const) {
      for (const hardwareEncoder of ["hevc_videotoolbox", "hevc_nvenc", "hevc_qsv", "hevc_amf", "prores_videotoolbox"]) {
        expect(ffmpegArgs(job({ codec, hardwareEncoder, format: "8bit420" })).join(" ")).not.toMatch(/x26[45]/);
      }
    }
    expect(ffmpegArgs(job({ codec: "hevc", hardwareEncoder: undefined, format: "8bit420" })).join(" ")).toContain("-c:v libx265");
    expect(ffmpegArgs(job({ codec: "hevc", hardwareEncoder: undefined, format: "10bit420" })).join(" ")).not.toMatch(/x264/);
    expect(ffmpegArgs(job({ codec: "prores", hardwareEncoder: undefined, format: "10bit422" })).join(" ")).not.toMatch(/x26[45]/);
  });
  it("no color tags when the source has none", () => {
    expect(colorArgs(d({ primaries: null, transfer: null, matrix: null }))).toEqual([]);
  });
});

describe("the conform never converts color (setparams)", () => {
  const bt709 = { primaries: "BT.709", transfer: "BT.709", matrix: "BT.709" };
  const job = (over = {}, details: Partial<MediaDetails> = {}) => ({
    source: "/in/a.mxf", output: "/out/a CFR 50.mov", rate: { ...rateByLabel("50")!, from: "average" as const },
    container: "mov" as const, codec: "hevc" as const, format: "10bit422" as const, details: d(details), hardwareEncoder: "hevc_videotoolbox", ...over,
  });
  it("labels the frames with MediaInfo's BT.709 values, with and without range", () => {
    expect(colorFilter(d(bt709))).toEqual(["-vf", "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709"]);
    expect(colorFilter(d({ ...bt709, range: "Limited" }))).toEqual(["-vf", "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709"]);
  });
  it("labels the frames with MediaInfo's HLG values, with and without range", () => {
    expect(colorFilter(d())).toEqual(["-vf", "setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc"]);
    expect(colorFilter(d({ range: "Limited" }))).toEqual(["-vf", "setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc"]);
  });
  it("names only what MediaInfo gave: a full range Sony file with nothing else, the FX6 with a transfer the maps don't know", () => {
    expect(colorFilter(d({ primaries: null, transfer: null, matrix: null, range: "Full" }))).toEqual(["-vf", "setparams=range=pc"]);
    expect(colorFilter(d({ ...bt709, transfer: "0E06040101010605", range: "Limited" }))).toEqual(["-vf", "setparams=range=tv:color_primaries=bt709:colorspace=bt709"]);
  });
  it("no filter, and the command as before, when MediaInfo gives none of the four", () => {
    const none = { primaries: null, transfer: null, matrix: null, range: null };
    expect(colorFilter(d(none))).toEqual([]);
    expect(colorFilter(d({ primaries: null, transfer: null, matrix: null }))).toEqual([]);
    expect(colorFilter(null)).toEqual([]);
    expect(colorFilter(d({ primaries: "Unknown", transfer: "", matrix: "Other", range: "Something" }))).toEqual([]);
    const a = ffmpegArgs(job({}, none));
    expect(a).not.toContain("-vf");
    expect(a.join(" ")).toContain("-map 0:V:0 -map 0:a? -c:v hevc_videotoolbox ");
  });
  it("goes once, after the input and ahead of the encoder, on every encoder path", () => {
    const paths = [
      { codec: "hevc" as const, hardwareEncoder: "hevc_videotoolbox" },
      { codec: "hevc" as const, hardwareEncoder: "hevc_nvenc", format: "10bit420" as const },
      { codec: "hevc" as const, hardwareEncoder: "hevc_qsv" },
      { codec: "hevc" as const, hardwareEncoder: "hevc_amf", format: "10bit420" as const },
      { codec: "hevc" as const, hardwareEncoder: undefined },
      { codec: "prores" as const, hardwareEncoder: "prores_videotoolbox" },
      { codec: "prores" as const, hardwareEncoder: undefined },
    ];
    for (const p of paths) {
      const a = ffmpegArgs(job(p, { ...bt709, range: "Limited" }));
      const vf = a.indexOf("-vf");
      expect(a.filter((x) => x === "-vf" || x === "-filter:v" || x === "-filter_complex")).toEqual(["-vf"]);
      expect(a[vf + 1]).toBe("setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709");
      expect(vf).toBeGreaterThan(a.indexOf("-i"));
      expect(vf).toBeLessThan(a.indexOf("-c:v"));
      expect(a).not.toContain("-hwaccel");
      // The output keeps the same tags as before.
      expect(a.join(" ")).toContain("-color_primaries bt709 -color_trc bt709 -colorspace bt709");
    }
  });
});

describe("the audio in the FFmpeg command", () => {
  const job = (audioCodecs?: string[] | null) => ({
    source: "/in/a.webm", output: "/out/a CFR 30.mov", rate: { ...rateByLabel("30")!, from: "average" as const },
    container: "mov" as const, codec: "hevc" as const, format: "8bit420" as const, audioCodecs, hardwareEncoder: "hevc_videotoolbox",
  });
  const audioPart = (a: string[]) => a.slice(a.indexOf("-map"), a.indexOf("-map") + 4).concat(a.filter((_, i) => a[i - 1] === "-c:a"));
  it("copies when every stream is aac, alac or a listed pcm", () => {
    for (const c of ["aac", "alac", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_s16be", "pcm_s24be"]) {
      expect(canCopyAudio([c, "aac"], "mov")).toBe(true);
      expect(ffmpegArgs(job([c, "aac"])).join(" ")).toContain("-c:a copy");
    }
  });
  it("encodes every audio stream to pcm_s24le when one can't go in a .mov, keeping the mapping", () => {
    for (const c of ["opus", "flac", "vorbis", "mp3", "pcm_alaw"]) {
      const a = ffmpegArgs(job(["aac", c]));
      expect(a.join(" ")).toContain("-map 0:V:0 -map 0:a?");
      expect(a.join(" ")).toContain("-c:a pcm_s24le");
      expect(a.join(" ")).not.toContain("-c:a copy");
    }
    expect(audioPart(ffmpegArgs(job(["opus"])))).toContain("pcm_s24le");
  });
  it("copies when the probe said nothing, as before", () => {
    expect(ffmpegArgs(job(undefined)).join(" ")).toContain("-c:a copy");
    expect(ffmpegArgs(job(null)).join(" ")).toContain("-c:a copy");
    expect(canCopyAudio(undefined, "mov")).toBe(true);
  });
  it("copies when the file has no audio streams", () => {
    expect(canCopyAudio([], "mov")).toBe(true);
  });
});

describe("Apple spatial audio and sound FFmpeg can't convert", () => {
  const MOV = { ext: ".mov" as const, muxer: "mov" as const };
  const job = (audioCodecs: string[]) => ({
    source: "/in/a.mov", output: "/out/a CFR 30.mov", rate: { ...rateByLabel("30")!, from: "average" as const },
    container: "mov" as const, codec: "prores" as const, format: "10bit422" as const, audioCodecs,
  });
  it("copies Apple's APAC (apple_apac) instead of decoding it", () => {
    expect(canCopyAudio(["aac", "apple_apac"], "mov")).toBe(true);
    expect(ffmpegArgs(job(["aac", "apple_apac"])).join(" ")).toContain("-c:a copy");
    expect(ffmpegArgs(job(["aac", "apple_apac"])).join(" ")).not.toContain("pcm_s24le");
  });
  // The lines come from the bundled FFmpeg 9.1: `ffmpeg -codecs`.
  const text = [
    "Codecs:", " D..... = Decoding supported", " ..A... = Audio codec", " -------",
    " D.VI.S 012v                 Uncompressed 4:2:2 10-bit",
    " DEA.L. aac                  AAC (Advanced Audio Coding)",
    " ..A.L. apple_apac           Apple Positional Audio Codec",
    " D.AIL. mp3                  MP3 (MPEG audio layer 3)",
    " DEAIL. opus                 Opus",
    " D.S... dvd_subtitle         DVD subtitles",
  ].join("\n");
  it("lists only the audio codecs it can decode", () => {
    const d = decodableAudio(text)!;
    expect(Array.from(d).sort()).toEqual(["aac", "mp3", "opus"]);
    expect(decodableAudio("nothing useful")).toBeNull();
  });
  it("names a sound that is neither copyable nor decodable", () => {
    const d = decodableAudio(text);
    expect(audioProblem(["aac", "apple_apac"], d, MOV)).toBeNull(); // copyable
    expect(audioProblem(["aac", "opus"], d, MOV)).toBeNull(); // decodable
    expect(audioProblem(["opus", "weird_codec"], d, MOV)).toMatch(/weird_codec.*left alone/);
    expect(audioProblem(["weird_codec"], null, MOV)).toBeNull(); // unknown: as before
    expect(audioProblem(null, d, MOV)).toBeNull();
  });
});

describe("quality, one value per hardware encoder (H3)", () => {
  const job = (hardwareEncoder: string, codec: "hevc" = "hevc") => ({
    source: "/in/a.mov", output: "/out/a.mov", rate: { ...rateByLabel("29.97")!, from: "original" as const },
    container: "mov" as const, codec, format: "8bit420" as const, hardwareEncoder,
  });
  it("puts each encoder's value for the file's class in its own units (no details: up to 1080p)", () => {
    expect(ffmpegArgs(job("hevc_videotoolbox")).join(" ")).toContain("-c:v hevc_videotoolbox -allow_sw 0 -q:v 60 ");
    expect(ffmpegArgs(job("hevc_nvenc")).join(" ")).toContain("-c:v hevc_nvenc -rc vbr -cq 32 -b:v 0 ");
    expect(ffmpegArgs(job("hevc_qsv")).join(" ")).toContain("-c:v hevc_qsv -global_quality 26 ");
    expect(ffmpegArgs(job("hevc_amf")).join(" ")).toContain("-c:v hevc_amf -rc cqp -qp_i 20 -qp_p 22 ");
  });
  it("has no H.264 rows any more", () => {
    expect(Object.keys(QUALITY).filter((k) => /264/.test(k))).toEqual([]);
    expect(Object.keys(HARDWARE_QUALITY).filter((k) => /264/.test(k))).toEqual([]);
    expect(Object.keys(BITS_PER_PIXEL.software)).toEqual(["libx265"]);
  });
  it("is a one-place edit: changing the table changes the command", () => {
    const was = { ...QUALITY.hevc_videotoolbox };
    try {
      for (const c of FILE_CLASSES) QUALITY.hevc_videotoolbox[c] = 58;
      expect(ffmpegArgs(job("hevc_videotoolbox")).join(" ")).toContain("-q:v 58 ");
    } finally {
      Object.assign(QUALITY.hevc_videotoolbox, was);
    }
  });
  it("keeps the measured size figures beside the quality values, per encoder and format", () => {
    const every = (v: object) => ({ "50fps": v, "1080p": v, "2.7K": v, "4K 8-bit": v, "4K 10-bit": v });
    const one = (v: number) => ({ "8bit420": v, "10bit420": v, "10bit422": v });
    expect(BITS_PER_PIXEL.hardware).toEqual({
      hevc_videotoolbox: { "50fps": { "8bit420": 0.091, "10bit420": 0.055, "10bit422": 0.042 }, "1080p": one(0.13), "2.7K": one(0.024), "4K 8-bit": one(0.034), "4K 10-bit": one(0.084) },
      hevc_nvenc: { "50fps": one(0.064), "1080p": one(0.067), "2.7K": one(0.025), "4K 8-bit": one(0.018), "4K 10-bit": one(0.028) },
      hevc_qsv: every({ "8bit420": 0.048, "10bit420": 0.091, "10bit422": 0.091 }),
    });
  });
  it("picks the figure for the encoder and the format written; screen recordings take the same", () => {
    expect(bitsPerPixel("hevc", "hevc_videotoolbox", "10bit422", false, "50fps")).toBe(0.042);
    expect(bitsPerPixel("hevc", "hevc_videotoolbox", "10bit420", false, "4K 10-bit")).toBe(0.084);
    expect(bitsPerPixel("hevc", "hevc_nvenc", "8bit420")).toBe(0.067);
    expect(bitsPerPixel("hevc", "hevc_nvenc", "10bit420", false, "4K 10-bit")).toBe(0.028);
    expect(bitsPerPixel("hevc", "hevc_qsv", "12bit422")).toBe(0.091); // nearest of the three formats
    expect(bitsPerPixel("hevc", "hevc_videotoolbox", "8bit420", true)).toBe(bitsPerPixel("hevc", "hevc_videotoolbox", "8bit420", false));
    expect(bitsPerPixel("prores", "prores_videotoolbox", "10bit422")).toBe(BITS_PER_PIXEL.prores);
  });
  it("an encoder with no measured figures (AMF), or none, takes the largest any measured encoder of that codec has", () => {
    expect(bitsPerPixel("hevc", "hevc_amf", "8bit420")).toBe(0.13);
    expect(bitsPerPixel("hevc", "hevc_amf", "8bit420", false, "4K 8-bit")).toBe(0.048);
    expect(bitsPerPixel("hevc", null, "10bit420")).toBe(0.13);
    expect(bitsPerPixel("hevc", undefined, "10bit422", false, "4K 10-bit")).toBe(0.091);
  });
  it("converts no value from another encoder's scale", () => {
    const src = readFileSync(new URL("./encode.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/51\s*-\s*\w+\s*\*\s*51/);
    for (const e of Object.keys(HARDWARE_QUALITY)) expect(HARDWARE_QUALITY[e].args(QUALITY[e]["1080p"])).toContain(String(QUALITY[e]["1080p"]));
  });
});

describe("Quick Sync 4:2:2", () => {
  const job = (hardwareEncoder: string, format: "8bit420" | "10bit420" | "10bit422") => ({
    source: "/in/a.mov", output: "/out/a.mov", rate: { ...rateByLabel("25")!, from: "original" as const }, container: "mov" as const, codec: "hevc" as const, format, hardwareEncoder,
  });
  it("asks hevc_qsv for y210le with the rext profile, since FFmpeg swaps p210le for it silently", () => {
    const a = videoArgs(job("hevc_qsv", "10bit422")).join(" ");
    expect(a).toContain("-profile:v rext");
    expect(a).toContain("-pix_fmt y210le");
    expect(a).not.toContain("p210le");
    expect(hardwarePixFmt("hevc_qsv", "10bit422")).toBe("y210le");
  });
  it("leaves VideoToolbox on p210le with rext, and Quick Sync 4:2:0 as it was", () => {
    const vt = videoArgs(job("hevc_videotoolbox", "10bit422")).join(" ");
    expect(vt).toContain("-profile:v rext");
    expect(vt).toContain("-pix_fmt p210le");
    expect(videoArgs(job("hevc_qsv", "10bit420")).join(" ")).toContain("-pix_fmt p010le");
    expect(videoArgs(job("hevc_qsv", "8bit420")).join(" ")).toContain("-pix_fmt nv12");
    expect(hardwarePixFmt("hevc_nvenc", "10bit422")).toBe("p210le");
  });
});

describe("the probe's read-back: a format an encoder only pretends to take doesn't count", () => {
  it("a 10-bit request that came back 8-bit 4:2:0 fails", () => {
    expect(readBackMatches("hevc", "10bit420", { bitDepth: 8, chroma: "4:2:0" })).toBe(false);
    expect(readBackMatches("hevc", "10bit422", { bitDepth: 8, chroma: "4:2:0" })).toBe(false);
  });
  it("hevc_nvenc: a 4:2:2 request that came back 10-bit 4:4:4 fails", () => {
    expect(readBackMatches("hevc", "10bit422", { bitDepth: 10, chroma: "4:4:4" })).toBe(false);
  });
  it("a 10-bit request that came back nv12 (8-bit 4:2:0, no bit depth named) fails", () => {
    expect(readBackMatches("hevc", "10bit420", { bitDepth: null, chroma: "4:2:0" })).toBe(false);
  });
  it("passes what came back as asked, and fails a missing or mismatched read-back", () => {
    expect(readBackMatches("hevc", "8bit420", { bitDepth: 8, chroma: "4:2:0" })).toBe(true);
    expect(readBackMatches("hevc", "10bit420", { bitDepth: 10, chroma: "4:2:0" })).toBe(true);
    expect(readBackMatches("hevc", "10bit422", { bitDepth: 10, chroma: "4:2:2" })).toBe(true);
    expect(readBackMatches("prores", "10bit422", { bitDepth: null, chroma: "4:2:2" })).toBe(true); // MediaInfo leaves out ProRes depth
    expect(readBackMatches("hevc", "10bit420", { bitDepth: null, chroma: "4:2:0" })).toBe(false);
    expect(readBackMatches("hevc", "10bit420", { bitDepth: 10, chroma: "4:4:4" })).toBe(false);
    expect(readBackMatches("hevc", "10bit422", { bitDepth: 10, chroma: null })).toBe(false);
    expect(readBackMatches("hevc", "8bit420", null)).toBe(false);
  });
});

describe("a keyframe every second (H2)", () => {
  const job = (label: string, hardwareEncoder: string, codec: "hevc" | "prores") => ({
    source: "/in/a.mov", output: "/out/a.mov", rate: { ...rateByLabel(label)!, from: "original" as const }, container: "mov" as const, codec, format: "8bit420" as const, hardwareEncoder,
  });
  it("is a GOP of the target rate, rounded", () => {
    expect(gopSize({ ...rateByLabel("23.976")!, from: "original" })).toBe(24);
    expect(gopSize({ ...rateByLabel("29.97")!, from: "original" })).toBe(30);
    expect(gopSize({ ...rateByLabel("60")!, from: "original" })).toBe(60);
  });
  it("goes on every HEVC encoder, not on ProRes", () => {
    for (const e of ["hevc_videotoolbox", "hevc_nvenc", "hevc_qsv", "hevc_amf"]) {
      expect(ffmpegArgs(job("25", e, "hevc"))).toEqual(expect.arrayContaining(["-g", "25"]));
    }
    expect(ffmpegArgs(job("59.94", "hevc_videotoolbox", "hevc")).join(" ")).toContain("-g 60 ");
    expect(ffmpegArgs(job("25", "prores_videotoolbox", "prores"))).not.toContain("-g");
  });
});

describe("what this machine can make", () => {
  const NO_HEVC: ProbeResult = { ...M1_MAX, hardware: { prores: M1_MAX.hardware.prores } };
  const NONE: ProbeResult = { platform: "win", machine: "Intel Core i7", hardware: {}, software: { prores: "prores_ks" } };
  it("both formats once the test is done, hardware or not; HEVC waits for the test", () => {
    const all = { available: true, reason: null };
    expect(codecAvailabilities(M1_MAX)).toEqual({ prores: all, hevc: all });
    expect(codecAvailabilities(NONE)).toEqual({ prores: all, hevc: all });
    expect(codecAvailability("hevc", NO_HEVC)).toEqual(all);
    expect(codecAvailability("prores", null)).toEqual(all);
    expect(codecAvailability("hevc", null)).toEqual({ available: false, reason: "The test of this machine hasn't finished yet." });
  });
  it("a run keeps its codec on a machine with no hardware encoder for it (software makes it), so nothing is said", () => {
    expect(runCodec("hevc", NO_HEVC)).toBe("hevc");
    expect(runCodec("hevc", NONE)).toBe("hevc");
    expect(runCodecNote("hevc", NO_HEVC)).toBeNull();
    expect(runCodecNote("hevc", NONE)).toBeNull();
    expect(runCodecNote("prores", NONE)).toBeNull();
  });
  it("ProRes runs in hardware where the probe passed it and the frame fits, else prores_ks", () => {
    expect(speedFor("prores", d({ width: 3840, height: 2160 }), M1_MAX)).toBe("hardware");
    expect(speedFor("prores", d({ width: 12288, height: 6480 }), M1_MAX)).toBe("software");
    expect(speedFor("prores", d(), NONE)).toBe("software");
    expect(speedFor("hevc", d(), NONE)).toBe("software");
    expect(speedFor("hevc", d(), M1_MAX)).toBe("hardware");
  });
  it("compares what two outputs keep", () => {
    expect(keepsMore("10bit422", "10bit420")).toBe(true);
    expect(keepsMore("10bit422", "10bit422")).toBe(false);
    expect(keepsMore("10bit420", "8bit422")).toBe(false);
  });
});

describe("closed GOP for the hardware HEVC encoders", () => {
  const job = (hardwareEncoder: string, codec: "hevc" | "prores" = "hevc") => ({
    source: "/in/a.mov", output: "/out/a.mov", rate: { ...rateByLabel("24")!, from: "original" as const }, container: "mov" as const, codec, format: "8bit420" as const, hardwareEncoder,
  });
  const after = (enc: string, next: string[]) => {
    const a = videoArgs(job(enc));
    const g = a.indexOf("-g");
    expect(a[g + 1]).toBe("24");
    expect(a.slice(g + 2, g + 2 + next.length)).toEqual(next);
  };
  it("VideoToolbox: no B-frames, right after -g", () => after("hevc_videotoolbox", ["-bf", "0"]));
  it("NVENC: forced IDR, no scenecut, strict GOP", () => after("hevc_nvenc", ["-forced-idr", "1", "-no-scenecut", "1", "-strict_gop", "1"]));
  it("QSV: +cgop and idr_interval 0, never 1", () => {
    after("hevc_qsv", ["-flags", "+cgop", "-idr_interval", "0"]);
    expect(videoArgs(job("hevc_qsv")).join(" ")).not.toContain("-idr_interval 1");
  });
  it("AMF: one GOP per IDR, IDR headers", () => after("hevc_amf", ["-gops_per_idr", "1", "-header_insertion_mode", "idr"]));
  it("ProRes and libx265 are untouched", () => {
    expect(videoArgs(job("prores_videotoolbox", "prores")).join(" ")).not.toMatch(/-bf|-forced-idr|cgop|gops_per_idr/);
    const sw = videoArgs({ ...job("x"), hardwareEncoder: undefined }).join(" ");
    expect(sw).toContain("open-gop=0");
    expect(sw).not.toMatch(/-bf |cgop|forced-idr/);
  });
});
