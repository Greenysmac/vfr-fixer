/** Hardware first, software where hardware is not an option: encoderFor, the software arguments and their size figures. */
import { describe, it, expect } from "vitest";
import { encoderFor, outputFormat, ffmpegArgs, SOFTWARE_QUALITY, QUALITY, quality, fileClass, FILE_CLASSES, BITS_PER_PIXEL, bitsPerPixel, estimateEncoder, neededFormat } from "./encode";
import type { ProbeResult, PictureFormat } from "./encode";
import { rateByLabel } from "./rates";
import type { MediaDetails } from "../types";
import { M1_MAX } from "./fixtures";

const d = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "HEVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0",
  primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", hdrFormat: null,
  frameRate: 30, frameRateOriginal: null, frameRateMin: 20, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 300, durationSec: 10, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});

const ALL: PictureFormat[] = ["8bit420", "10bit420", "12bit420", "16bit420", "8bit422", "10bit422", "12bit422", "16bit422", "444"];
/** Hardware that makes every format HEVC holds (no real encoder does). */
const FULL: ProbeResult = {
  platform: "mac", machine: "test", software: { prores: "prores_ks" },
  hardware: {
    prores: { encoder: "prores_videotoolbox", formats: ["10bit422"], maxWidth: 8192, maxHeight: 8192 },
    hevc: { encoder: "hevc_videotoolbox", formats: ["8bit420", "10bit420", "12bit420", "8bit422", "10bit422", "12bit422"], maxWidth: 8192, maxHeight: 8192 },
  },
};
const NONE: ProbeResult = { platform: "win", machine: "Intel Core i7", hardware: {}, software: { prores: "prores_ks" } };
/** NVENC as the probe finds it: HEVC 8-bit and 10-bit 4:2:0. */
const NVENC: ProbeResult = {
  platform: "win", machine: "NVIDIA RTX", software: { prores: "prores_ks" },
  hardware: {
    hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 },
  },
};
const AMF: ProbeResult = {
  platform: "win", machine: "AMD Radeon", software: { prores: "prores_ks" },
  hardware: {
    hevc: { encoder: "hevc_amf", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 },
  },
};

describe("one decision per file and codec (encoderFor)", () => {
  it("hardware that makes everything uses no software", () => {
    for (const f of ALL) expect(encoderFor("hevc", f, d(), FULL).speed).toBe("hardware");
  });
  it("no hardware uses software for everything, keeping what the codec holds", () => {
    for (const f of ALL) {
      expect(encoderFor("hevc", f, d(), NONE)).toEqual({ speed: "software", encoder: "libx265", format: neededFormat(f) });
    }
    expect(neededFormat("12bit422")).toBe("12bit422");
    expect(neededFormat("10bit420")).toBe("10bit420");
    expect(neededFormat("16bit420")).toBe("12bit420");
    expect(neededFormat("444")).toBe("10bit422");
  });
  it("an NVENC-style probe sends 10-bit 4:2:2 HEVC to libx265 and keeps 10-bit 4:2:0 in hardware", () => {
    expect(encoderFor("hevc", "10bit422", d(), NVENC)).toEqual({ speed: "software", encoder: "libx265", format: "10bit422" });
    expect(encoderFor("hevc", "10bit420", d(), NVENC)).toEqual({ speed: "hardware", encoder: "hevc_nvenc", format: "10bit420" });
  });
  it("a 10-bit file is always made 10-bit or deeper, in hardware or in libx265", () => {
    for (const probe of [M1_MAX, NVENC, NONE, AMF]) {
      for (const f of ["10bit420", "10bit422", "12bit420", "12bit422", "16bit420", "16bit422"] as PictureFormat[]) {
        expect(encoderFor("hevc", f, d(), probe).format).not.toMatch(/^8bit/);
      }
    }
  });
  it("untested AMF goes to software, even for 8-bit", () => {
    expect(encoderFor("hevc", "8bit420", d(), AMF)).toEqual({ speed: "software", encoder: "libx265", format: "8bit420" });
  });
  it("a frame larger than the hardware takes goes to software", () => {
    expect(encoderFor("hevc", "8bit420", d({ width: 12288, height: 6480 }), M1_MAX)).toEqual({ speed: "software", encoder: "libx265", format: "8bit420" });
    expect(encoderFor("hevc", "8bit420", d({ width: 3840, height: 2160 }), M1_MAX).speed).toBe("hardware");
  });
  it("ProRes is unchanged: hardware where the probe passed it, else prores_ks, always 10-bit 4:2:2", () => {
    expect(encoderFor("prores", "8bit420", d(), M1_MAX)).toEqual({ speed: "hardware", encoder: "prores_videotoolbox", format: "10bit422" });
    expect(encoderFor("prores", "8bit420", d(), NONE)).toEqual({ speed: "software", encoder: "prores_ks", format: "10bit422" });
  });
  it("outputFormat follows the same decision", () => {
    expect(outputFormat("hevc", "10bit422", NVENC)).toBe("10bit422");
    expect(outputFormat("hevc", "8bit422", NVENC)).toBe("8bit422");
    expect(outputFormat("hevc", "8bit422", M1_MAX)).toBe("10bit422");
  });
});

describe("the software encoders' arguments", () => {
  const job = (codec: "hevc", format: PictureFormat, label = "30") => ffmpegArgs({
    source: "/in/a.mp4", output: "/out/a.mp4", rate: { ...rateByLabel(label)!, from: "average" }, container: "mp4" as const, codec, format, details: d(),
  }).join(" ");
  it("ultrafast, at the file's class CRF, nothing else offered; libx265 is the only software encoder", () => {
    expect(SOFTWARE_QUALITY.hevc).toMatchObject({ encoder: "libx265", preset: "ultrafast" });
    expect(Object.keys(SOFTWARE_QUALITY)).toEqual(["hevc"]);
    // A 1080p 30 fps file.
    expect(job("hevc", "8bit420")).toContain("-c:v libx265 -preset ultrafast -crf 22");
  });
  it("exactly one keyframe a second, closed GOP, no scene-cut keyframes", () => {
    expect(job("hevc", "10bit422")).toContain("-g 30 -x265-params keyint=30:min-keyint=30:scenecut=0:open-gop=0:log-level=error");
    expect(job("hevc", "8bit420", "59.94")).toContain("keyint=60:min-keyint=60");
  });
  it("keeps the source format in the pixel format, and tags HEVC hvc1", () => {
    expect(job("hevc", "12bit422")).toContain("-pix_fmt yuv422p12le -tag:v hvc1");
    expect(job("hevc", "10bit420")).toContain("-pix_fmt yuv420p10le -tag:v hvc1");
  });
});

describe("software size figures at ultrafast", () => {
  /** Bits per pixel of one measured file: bytes x 8 over width x height x frames. */
  const bpp = (bytes: number, w: number, h: number, frames: number) => (bytes * 8) / (w * h * frames);
  it("never below the largest measured file in its class and format (at the QUALITY values)", () => {
    const x265 = BITS_PER_PIXEL.software.libx265;
    expect(x265["50fps"]["8bit420"]).toBeGreaterThanOrEqual(bpp(8266975, 1920, 1080, 206)); // RR 1127, CRF 15
    expect(x265["50fps"]["10bit422"]).toBeGreaterThanOrEqual(bpp(5802723, 3840, 2160, 210)); // FX6
    expect(x265["50fps"]["10bit420"]).toBeGreaterThanOrEqual(bpp(19722463, 3840, 2160, 1051)); // IMG_0063
    expect(x265["1080p"]["8bit420"]).toBeGreaterThanOrEqual(bpp(8046134, 1920, 1080, 900)); // RR 1441, CRF 22
    expect(x265["2.7K"]["8bit420"]).toBeGreaterThanOrEqual(bpp(13051540, 2704, 1520, 883)); // GoPro, CRF 18
    expect(x265["4K 8-bit"]["8bit420"]).toBeGreaterThanOrEqual(bpp(4121459, 2160, 3840, 166)); // IMG_3113, CRF 27
    expect(x265["4K 10-bit"]["10bit420"]).toBeGreaterThanOrEqual(bpp(21058433, 3840, 2160, 220)); // IMG_7682, CRF 27
  });
  it("never below a file made in the Windows test run, at the QUALITY values", () => {
    const x265 = BITS_PER_PIXEL.software.libx265;
    expect(x265["50fps"]["8bit420"]).toBeGreaterThanOrEqual(bpp(8261010, 1920, 1080, 206)); // RR 1127
    expect(x265["1080p"]["8bit420"]).toBeGreaterThanOrEqual(bpp(3837882, 1920, 1080, 1143)); // RR 1163
    expect(x265["1080p"]["8bit420"]).toBeGreaterThanOrEqual(bpp(8707425, 1920, 1080, 969)); // RR 1441
    expect(x265["1080p"]["8bit420"]).toBeGreaterThanOrEqual(bpp(5334490, 1920, 1080, 174)); // RR 1447
    expect(x265["2.7K"]["8bit420"]).toBeGreaterThanOrEqual(bpp(13036517, 2704, 1520, 883)); // GoPro
    expect(x265["4K 8-bit"]["8bit420"]).toBeGreaterThanOrEqual(bpp(4115927, 2160, 3840, 166)); // IMG_3113
    expect(x265["4K 10-bit"]["10bit420"]).toBeGreaterThanOrEqual(bpp(31700291, 3840, 2160, 646)); // IMG_2079
  });
});

describe("Mac hardware size figure up to 1080p", () => {
  const bpp = (bytes: number, w: number, h: number, frames: number) => (bytes * 8) / (w * h * frames);
  it("never below RR 1447 made on a Mac at q 60, the clip that sets libx265's figure", () => {
    const vt = BITS_PER_PIXEL.hardware.hevc_videotoolbox["1080p"];
    expect(vt["8bit420"]).toBeGreaterThanOrEqual(bpp(5636347, 1920, 1080, 174));
    expect(vt["8bit420"]).toBe(0.13);
  });
});

describe("NVIDIA hardware size figures", () => {
  const bpp = (bytes: number, w: number, h: number, frames: number) => (bytes * 8) / (w * h * frames);
  const nv = () => BITS_PER_PIXEL.hardware.hevc_nvenc;
  it("never below a file made in the Windows test run, at the QUALITY values", () => {
    expect(nv()["50fps"]["8bit420"]).toBeGreaterThanOrEqual(bpp(3408853, 1920, 1080, 206)); // RR 1127, cq 30
    expect(nv()["1080p"]["8bit420"]).toBeGreaterThanOrEqual(bpp(4667674, 1920, 1080, 1143)); // RR 1163, cq 32
    expect(nv()["1080p"]["8bit420"]).toBeGreaterThanOrEqual(bpp(8086974, 1920, 1080, 969)); // RR 1441
    expect(nv()["1080p"]["8bit420"]).toBeGreaterThanOrEqual(bpp(3005041, 1920, 1080, 174)); // RR 1447
    expect(nv()["2.7K"]["8bit420"]).toBeGreaterThanOrEqual(bpp(10913516, 2704, 1520, 883)); // GoPro, cq 30
    expect(nv()["4K 8-bit"]["8bit420"]).toBeGreaterThanOrEqual(bpp(3027010, 2160, 3840, 166)); // IMG_3113, cq 38
    expect(nv()["4K 10-bit"]["10bit420"]).toBeGreaterThanOrEqual(bpp(18229204, 3840, 2160, 646)); // IMG_2079, cq 38
  });
  it("each class has its own figure, the largest clip rounded up to two significant figures", () => {
    expect(FILE_CLASSES.map((c) => nv()[c]["8bit420"])).toEqual([0.064, 0.067, 0.025, 0.018, 0.028]);
  });
  it("a format a class had no clip in takes the largest figure measured in that class", () => {
    for (const c of FILE_CLASSES) {
      const t = nv()[c];
      const most = Math.max(t["8bit420"], t["10bit420"], t["10bit422"]);
      expect([t["8bit420"], t["10bit420"], t["10bit422"]]).toEqual([most, most, most]);
    }
  });
  it("a format a class had no clip in takes the largest figure measured in that class", () => {
    for (const enc of ["libx265"]) {
      const t = BITS_PER_PIXEL.software[enc];
      for (const c of ["1080p", "2.7K", "4K 8-bit", "4K 10-bit"] as const) {
        const most = Math.max(t[c]["8bit420"], t[c]["10bit420"], t[c]["10bit422"]);
        expect([t[c]["8bit420"], t[c]["10bit420"], t[c]["10bit422"]]).toEqual([most, most, most]);
      }
    }
  });
  it("8-bit 4:2:2 takes the larger figure; the estimate uses the encoder the file gets", () => {
    expect(bitsPerPixel("hevc", "libx265", "8bit422", false, "50fps")).toBe(0.16);
    expect(estimateEncoder("hevc", M1_MAX, "12bit422", d())).toBe("libx265");
    expect(estimateEncoder("hevc", M1_MAX, "8bit420", d())).toBe("hevc_videotoolbox");
    expect(estimateEncoder("hevc", null)).toBe("libx265");
  });
});

describe("quality and size by class of file", () => {
  const at = (over: Partial<MediaDetails>) => fileClass(d({ frameRate: 30, frameRateMax: 30, streamFrameRate: 30, ...over }));
  it("50 fps or more by the stream's r_frame_rate, first", () => {
    expect(at({ streamFrameRate: 50 })).toBe("50fps");
    expect(at({ streamFrameRate: 49.99 })).toBe("1080p");
    // RR 1127: 120 tbr, a 28.5 average.
    expect(at({ streamFrameRate: 120, frameRate: 28.546, frameRateMax: 30 })).toBe("50fps");
    expect(at({ streamFrameRate: 59.94, width: 3840, height: 2160, bitDepth: 10 })).toBe("50fps");
    // Before the FFmpeg probe has run, MediaInfo's highest rate stands in.
    expect(at({ streamFrameRate: undefined, frameRateMax: 60 })).toBe("50fps");
    expect(at({ streamFrameRate: undefined, frameRate: 28.546, frameRateMax: 30 })).toBe("1080p");
  });
  it("then by pixel count, portrait the same as landscape", () => {
    expect(at({ width: 1920, height: 1080 })).toBe("1080p");
    expect(at({ width: 1920, height: 1088 })).toBe("1080p");
    expect(at({ width: 1080, height: 1920 })).toBe("1080p");
    expect(at({ width: 1920, height: 1089 })).toBe("2.7K");
    expect(at({ width: 2704, height: 1520 })).toBe("2.7K");
    expect(at({ width: 2704 * 1520 + 1, height: 1 })).toBe("4K 8-bit");
    expect(at({ width: 2160, height: 3840 })).toBe("4K 8-bit");
    expect(fileClass(null)).toBe("1080p");
  });
  it("4K and above splits by bit depth", () => {
    expect(at({ width: 3840, height: 2160, bitDepth: 8 })).toBe("4K 8-bit");
    expect(at({ width: 3840, height: 2160, bitDepth: 10 })).toBe("4K 10-bit");
    expect(at({ width: 2160, height: 3840, bitDepth: 12 })).toBe("4K 10-bit");
    // Below 4K, bit depth doesn't matter.
    expect(at({ width: 1920, height: 1080, bitDepth: 10 })).toBe("1080p");
  });
  it("quality() gives the table value for each encoder and class", () => {
    const table: Record<string, number[]> = {
      libx265: [15, 22, 18, 27, 27],
      hevc_videotoolbox: [64, 60, 64, 57, 41],
      hevc_nvenc: [30, 32, 30, 38, 38],
      hevc_qsv: [24, 26, 24, 28, 28],
      hevc_amf: [22, 22, 22, 22, 22],
    };
    expect(Object.keys(QUALITY).sort()).toEqual(Object.keys(table).sort());
    const files = [
      d({ streamFrameRate: 120, frameRate: 28.5 }),
      d({ width: 1920, height: 1080 }),
      d({ width: 2704, height: 1520 }),
      d({ width: 3840, height: 2160, bitDepth: 8 }),
      d({ width: 3840, height: 2160, bitDepth: 10 }),
    ];
    expect(files.map(fileClass)).toEqual(FILE_CLASSES);
    for (const e of Object.keys(table)) expect(files.map((f) => quality(e, f))).toEqual(table[e]);
    expect(() => quality("nope", d())).toThrow();
  });
  it("a class's own value reaches the command, and the size figure its own class", () => {
    const args = (over: Partial<MediaDetails>) => ffmpegArgs({ source: "/a.mp4", output: "/b.mp4", rate: { ...rateByLabel("30")!, from: "average" }, container: "mp4" as const, codec: "hevc", format: "8bit420", details: d(over) }).join(" ");
    expect(args({ width: 3840, height: 2160 })).toContain("-crf 27 ");
    expect(args({ width: 1920, height: 1080 })).toContain("-crf 22 ");
    expect(args({ width: 1920, height: 1080, streamFrameRate: 120 })).toContain("-crf 15 ");
    expect(bitsPerPixel("hevc", "libx265", "10bit420", false, "4K 10-bit")).toBe(0.093);
    expect(bitsPerPixel("hevc", "libx265", "8bit420", false, "1080p")).toBe(0.12);
  });
});

describe("Smaller, slower: every HEVC file made by libx265", () => {
  const d = (over: Partial<MediaDetails> = {}) => ({ width: 1920, height: 1080, ...over }) as MediaDetails;
  it("sends every HEVC file to libx265 at the format it needs, and leaves ProRes alone", () => {
    for (const f of ["8bit420", "10bit420", "10bit422", "12bit422", "444"] as PictureFormat[]) {
      expect(encoderFor("hevc", f, d(), M1_MAX, "smaller")).toEqual({ speed: "software", encoder: "libx265", format: neededFormat(f) });
    }
    expect(encoderFor("hevc", "8bit420", d(), M1_MAX, "fast").speed).toBe("hardware");
    expect(encoderFor("hevc", "8bit420", d(), M1_MAX).speed).toBe("hardware");
    expect(encoderFor("prores", "8bit420", d(), M1_MAX, "smaller")).toEqual(encoderFor("prores", "8bit420", d(), M1_MAX));
  });
  it("estimates with the software figures", () => {
    expect(estimateEncoder("hevc", M1_MAX, "8bit420", d(), "smaller")).toBe("libx265");
    expect(estimateEncoder("hevc", M1_MAX, "8bit420", d(), "fast")).toBe("hevc_videotoolbox");
  });
  it("writes libx265 arguments at the class CRF, ultrafast", () => {
    const rate = { ...rateByLabel("30")!, from: "average" as const };
    const e = encoderFor("hevc", "8bit420", d(), M1_MAX, "smaller");
    const args = ffmpegArgs({ source: "/m/a.mov", output: "/m/a CFR 30.mov", rate, container: "mov" as const, codec: "hevc", format: e.format, details: d(), hardwareEncoder: undefined }).join(" ");
    expect(args).toContain("-c:v libx265 -preset ultrafast -crf 22");
  });
  it("labels the frames with the source's color ahead of libx265, as on the hardware path", () => {
    const rate = { ...rateByLabel("30")!, from: "average" as const };
    const e = encoderFor("hevc", "10bit422", d(), M1_MAX, "smaller");
    const fx6 = { ...d(), primaries: "BT.709", transfer: "0E06040101010605", matrix: "BT.709", range: "Limited" } as MediaDetails;
    const args = ffmpegArgs({ source: "/m/a.mxf", output: "/m/a CFR 50.mov", rate, container: "mov" as const, codec: "hevc", format: e.format, details: fx6, hardwareEncoder: undefined }).join(" ");
    expect(args).toContain("-map 0:V:0 -map 0:a? -vf setparams=range=tv:color_primaries=bt709:colorspace=bt709 -c:v libx265 ");
  });
});
