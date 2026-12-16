/**
 * Which encoder each file goes through, what it keeps, and the FFmpeg command.
 *
 * Measured on an Apple silicon Mac:
 * - Hardware H.264 (VideoToolbox) is 8-bit 4:2:0 only, up to 4096 x 4096, and
 *   FFmpeg quietly turns a 10-bit or 4:2:2 request into 8-bit 4:2:0, so the
 *   output is read back (verify.ts) instead of trusting the exit code.
 * - Hardware HEVC did 8192 x 4320 Main 10 and 10-bit 4:2:2.
 *
 * ProRes 422 uses prores_videotoolbox where the probe passed it, else prores_ks,
 * which runs on any CPU. Quality is one value per encoder and class of file (QUALITY, quality()).
 *
 * HEVC: hardware first, software where hardware is not an option. Each file and codec is decided on its own
 * (encoderFor): the hardware encoder when the test of this machine says it makes the format the file needs at that frame
 * size, else libx265 at ultrafast (SOFTWARE_QUALITY), which keeps the source's format on any machine.
 *
 * The two formats are HEVC and ProRes 422; H.264 is no longer offered.
 */
import type { MediaDetails } from "../types";
import type { TargetRate } from "./rates";
import type { Muxer, OutputContainer } from "./container";

export type Codec = "prores" | "hevc";

/**
 * How a file is encoded: on the machine's hardware encoder, or on the CPU (prores_ks, libx265).
 * Not a user setting: it follows from the codec, the file and what the probe found (encoderFor).
 */
export type Speed = "hardware" | "software";

/**
 * A source picture format, as the encoder sees it. Only libx265 keeps 12 bit; every other encoder here
 * stops at 10, so a 12-bit source becomes 10-bit. "16bit" stands for a source above 12 bit (14 or 16): no encoder keeps it.
 */
export type PictureFormat = "8bit420" | "10bit420" | "12bit420" | "16bit420" | "8bit422" | "10bit422" | "12bit422" | "16bit422" | "444";

export const CODEC_NAMES: Record<Codec, string> = { prores: "ProRes 422", hevc: "HEVC (H.265)" };
export const FORMAT_NAMES: Record<PictureFormat, string> = {
  "8bit420": "8-bit 4:2:0",
  "10bit420": "10-bit 4:2:0",
  "12bit420": "12-bit 4:2:0",
  "16bit420": "14-bit or 16-bit 4:2:0",
  "8bit422": "8-bit 4:2:2",
  "10bit422": "10-bit 4:2:2",
  "12bit422": "12-bit 4:2:2",
  "16bit422": "14-bit or 16-bit 4:2:2",
  "444": "4:4:4",
};

/** What one hardware encoder on this machine did in the probe. */
export interface HardwareCaps {
  encoder: string;
  /** Picture formats the probe encoded and read back unchanged. */
  formats: PictureFormat[];
  maxWidth: number;
  maxHeight: number;
}

/**
 * Whether this machine plays a codec and format back in hardware: "hardware" (VideoToolbox on the Mac, D3D11 on
 * Windows decoded it), "software" (FFmpeg fell back to decoding it on the CPU), "unknown" (the check didn't say).
 */
export type Playback = "hardware" | "software" | "unknown";

export interface ProbeResult {
  platform: "mac" | "win" | "other";
  /** "Apple M1 Max", "NVIDIA GeForce RTX 4070"; for the dialog line. */
  machine: string;
  hardware: Partial<Record<Codec, HardwareCaps>>;
  /** The CPU encoder this FFmpeg build has for ProRes (prores_ks), used where the hardware has none. */
  software: { prores?: string };
  /** For each codec and format the hardware encoded in the probe, how this machine decodes it. Missing: not tested. */
  playback?: Partial<Record<Codec, Partial<Record<PictureFormat, Playback>>>>;
}

/**
 * Whether this machine can make a codec at all, and why not in plain words. Once the test of this machine is done every codec
 * can: ProRes with prores_ks, HEVC with libx265 where the hardware can't.
 */
export interface CodecAvailability {
  available: boolean;
  /** Why not, as a sentence; null when available. */
  reason: string | null;
}

const SHORT_NAMES: Record<Codec, string> = { prores: "ProRes", hevc: "HEVC" };

export function codecAvailability(codec: Codec, probe: ProbeResult | null): CodecAvailability {
  if (codec === "prores") return { available: true, reason: null };
  // Which encoder a file gets is only known from the test, so HEVC waits for it.
  if (!probe) return { available: false, reason: "The test of this machine hasn't finished yet." };
  return { available: true, reason: null };
}

/** Every codec with whether this machine can make it, for the codec choice. */
export function codecAvailabilities(probe: ProbeResult | null): Record<Codec, CodecAvailability> {
  return { prores: codecAvailability("prores", probe), hevc: codecAvailability("hevc", probe) };
}

/** The codec a run really uses: the chosen one (a machine with no hardware encoder for it uses software). */
export function runCodec(chosen: Codec, probe: ProbeResult | null): Codec {
  return !probe || codecAvailability(chosen, probe).available ? chosen : "prores";
}

/** The one line a run says when its chosen codec fell back to ProRes 422; null when it didn't (it never does now). */
export function runCodecNote(chosen: Codec, probe: ProbeResult | null): string | null {
  if (runCodec(chosen, probe) === chosen) return null;
  return `This machine has no hardware ${SHORT_NAMES[chosen]} encoder, so these files become ProRes 422.`;
}

/**
 * What an HEVC file needs written to keep its source: libx265 keeps 8 to 12 bit, 4:4:4 becomes 10-bit 4:2:2 and a
 * 14-bit or 16-bit source becomes 12-bit (the two things no encoder here keeps).
 */
export function neededFormat(src: PictureFormat): PictureFormat {
  if (src === "444") return "10bit422";
  return at12(src);
}

/** True when the stored test played this HEVC format back in hardware; false when it fell back or wasn't tested. */
export function playsInHardware(probe: ProbeResult | null, codec: Codec, f: PictureFormat): boolean {
  return playsHere(probe, codec, f) === "smooth";
}

/**
 * How a format plays on this machine, by the stored test: "smooth" (decoded in hardware), "stutter" (decoded in
 * software) or "untested" (no test, a test with no playback data, or the format wasn't played). The one place this
 * is decided: the Plays smoothly? rows, the 10-bit verdict and chip, the Conform lines and the finished card all read it.
 */
export type PlaysHere = "smooth" | "stutter" | "untested";

export function playsHere(probe: ProbeResult | null, codec: Codec, f: PictureFormat): PlaysHere {
  const pb = probe && probe.playback && probe.playback[codec];
  const s = pb ? pb[f] : undefined;
  return s === "hardware" ? "smooth" : s === "software" ? "stutter" : "untested";
}

/** The nearest format the hardware can write for a source, keeping bit depth before chroma (the 0.6.0 rule). */
function hardwareOutput(caps: HardwareCaps, src: PictureFormat): PictureFormat {
  if (caps.formats.indexOf(src) >= 0) return src;
  const prefs: PictureFormat[] =
    src === "10bit422" || src === "12bit422" || src === "16bit422" || src === "444" ? ["10bit422", "10bit420", "8bit420"] :
    src === "8bit422" ? ["8bit422", "10bit422", "8bit420"] :
    src === "10bit420" || src === "12bit420" || src === "16bit420" ? ["10bit420", "8bit420"] : ["8bit420"];
  for (const f of prefs) if (caps.formats.indexOf(f) >= 0) return f;
  return "8bit420";
}

/** Hardware encoders the panel never uses: AMF was not tested (no AMD hardware here), so its files go to software. */
const UNTESTED_ENCODER = /_amf$/;

/**
 * How HEVC is made: "fast" is the hardware encoder where it keeps the file, libx265 where it
 * doesn't; "smaller" is libx265 for every file, slower but smaller at the same quality values.
 */
export type HevcMode = "fast" | "smaller";

/** Which encoder makes one file in one codec, and the format it writes. */
export interface EncoderChoice {
  speed: Speed;
  /** The FFmpeg encoder name: the probe's hardware encoder, libx265 or prores_ks. */
  encoder: string;
  format: PictureFormat;
}

/**
 * The one decision per file and codec. HEVC: the hardware encoder when the test found one that was
 * tested, the frame fits it, and the format it writes keeps everything the file needs (neededFormat); otherwise
 * libx265, which writes neededFormat on any machine, at any frame size. ProRes: prores_videotoolbox where the probe passed it
 * and the frame fits, else prores_ks; always 10-bit 4:2:2. `d` is the file's details, for the frame size; without
 * them the size is not checked. With `mode` "smaller" every HEVC file goes to libx265.
 */
export function encoderFor(codec: Codec, src: PictureFormat, d: MediaDetails | undefined | null, probe: ProbeResult | null, mode: HevcMode = "fast"): EncoderChoice {
  if (codec === "prores") {
    const hw = !!probe && !!probe.hardware.prores && (!d || !hardwareSizeProblem("prores", d, probe));
    return { speed: hw ? "hardware" : "software", encoder: hw ? probe!.hardware.prores!.encoder : "prores_ks", format: "10bit422" };
  }
  const need = neededFormat(src);
  const caps = mode === "fast" && probe && probe.hardware[codec];
  if (caps && caps.formats.length && !UNTESTED_ENCODER.test(caps.encoder) && (!d || !hardwareSizeProblem(codec, d, probe))) {
    const out = caps.formats.indexOf(need) >= 0 ? need : hardwareOutput(caps, src);
    if (lossLine(need, out) === null) return { speed: "hardware", encoder: caps.encoder, format: out };
  }
  return { speed: "software", encoder: SOFTWARE_QUALITY.hevc.encoder, format: need };
}

/** How a file is encoded in a codec on this machine (encoderFor). */
export function speedFor(codec: Codec, d: MediaDetails | undefined | null, probe: ProbeResult | null): Speed {
  return encoderFor(codec, pictureFormat(d), d || null, probe).speed;
}

export function pictureFormat(d: MediaDetails | undefined | null): PictureFormat {
  // MediaInfo leaves BitDepth out for ProRes, which is always 10-bit or more.
  const prores = !!d && /prores/i.test(d.format || "");
  const depth = d && d.bitDepth ? (d.bitDepth > 12 ? 16 : d.bitDepth > 10 ? 12 : d.bitDepth > 8 ? 10 : 8) : prores ? 10 : 8;
  const chroma = (d && d.chroma) || "4:2:0";
  if (chroma.indexOf("4:4:4") === 0) return "444";
  if (chroma.indexOf("4:2:2") === 0) return depth === 16 ? "16bit422" : depth === 12 ? "12bit422" : depth === 10 ? "10bit422" : "8bit422";
  return depth === 16 ? "16bit420" : depth === 12 ? "12bit420" : depth === 10 ? "10bit420" : "8bit420";
}

/** The same chroma at 12-bit, the most libx265 keeps. */
function at12(f: PictureFormat): PictureFormat {
  return f === "16bit420" ? "12bit420" : f === "16bit422" ? "12bit422" : f;
}

/**
 * What the encoder writes for a source format (encoderFor): ProRes is always 10-bit 4:2:2; HEVC keeps what the
 * codec can hold, in hardware where it keeps it, else in software. `d` adds the frame-size check.
 */
export function outputFormat(codec: Codec, src: PictureFormat, probe: ProbeResult | null, d?: MediaDetails | null, mode: HevcMode = "fast"): PictureFormat {
  return encoderFor(codec, src, d || null, probe, mode).format;
}

const depthOf = (f: PictureFormat) => (f === "8bit420" || f === "8bit422" ? 8 : f === "16bit420" || f === "16bit422" ? 16 : f === "12bit420" || f === "12bit422" ? 12 : 10);
const chromaOf = (f: PictureFormat) => (f === "444" ? 3 : f.indexOf("422") > 0 ? 2 : 1);

/** True when output `a` keeps more of a source than output `b`: no less depth or chroma, and more of one. */
export function keepsMore(a: PictureFormat, b: PictureFormat): boolean {
  return depthOf(a) >= depthOf(b) && chromaOf(a) >= chromaOf(b) && (depthOf(a) > depthOf(b) || chromaOf(a) > chromaOf(b));
}

/** Plain words for what a file loses, or null when it keeps everything. */
export function lossLine(src: PictureFormat, out: PictureFormat): string | null {
  const depth = depthOf;
  const chroma = chromaOf;
  if (depth(out) >= depth(src) && chroma(out) >= chroma(src)) return null; // same or more keeps everything
  return `${FORMAT_NAMES[src]} becomes ${FORMAT_NAMES[out]}`;
}

/** Why the hardware can't take this file at all (size), or null. */
export function hardwareSizeProblem(codec: Codec, d: MediaDetails | undefined | null, probe: ProbeResult | null): string | null {
  const caps = probe && probe.hardware[codec];
  if (!caps) return `this machine has no hardware ${CODEC_NAMES[codec]} encoder`;
  const w = (d && d.width) || 0;
  const h = (d && d.height) || 0;
  const fits = (w <= caps.maxWidth && h <= caps.maxHeight) || (h <= caps.maxWidth && w <= caps.maxHeight);
  return fits ? null : `${w} x ${h} is larger than this machine's hardware ${CODEC_NAMES[codec]} encoder takes (${caps.maxWidth} x ${caps.maxHeight})`;
}

/**
 * Classes of file for the quality values and the size figures, from what the panel reads of the source, decided in
 * this order:
 * - "50fps": the video stream's r_frame_rate is 50 or more (streamFrameRate, from the FFmpeg probe; a VFR phone clip
 *   cut from 120 fps reads 120 with a 28.5 average, and belongs here). Before the probe has run, MediaInfo's highest
 *   rate stands in for it.
 * - "1080p": up to 1920 x 1088 pixels;
 * - "2.7K": up to 2704 x 1520 pixels;
 * - "4K 8-bit" and "4K 10-bit": everything larger, by the source's bit depth (10 or more is "4K 10-bit").
 * By pixel count, so a portrait 2160 x 3840 clip is 4K. A file with no details is taken as up to 1080p.
 */
export type FileClass = "50fps" | "1080p" | "2.7K" | "4K 8-bit" | "4K 10-bit";
export const FILE_CLASSES: FileClass[] = ["50fps", "1080p", "2.7K", "4K 8-bit", "4K 10-bit"];
export function fileClass(d: MediaDetails | undefined | null): FileClass {
  if (!d) return "1080p";
  const stream = typeof d.streamFrameRate === "number" ? d.streamFrameRate : Math.max(d.frameRateMax || 0, d.frameRate || 0);
  if (stream >= 50) return "50fps";
  const px = d.width && d.height ? d.width * d.height : 0;
  if (px <= 1920 * 1088) return "1080p";
  if (px <= 2704 * 1520) return "2.7K";
  return (d.bitDepth || 8) >= 10 ? "4K 10-bit" : "4K 8-bit";
}
/** One value for every class (AMF, which was never measured). */
function everyClass<T>(v: T): Record<FileClass, T> {
  return { "50fps": v, "1080p": v, "2.7K": v, "4K 8-bit": v, "4K 10-bit": v };
}
/** Values in class order: 50 fps or more, up to 1080p, up to 2.7K, 4K 8-bit, 4K 10-bit. */
function byClass<T>(fps50: T, hd: T, k27: T, k4: T, k4ten: T): Record<FileClass, T> {
  return { "50fps": fps50, "1080p": hd, "2.7K": k27, "4K 8-bit": k4, "4K 10-bit": k4ten };
}

/**
 * Quality: one fixed value per encoder and class of file, in that encoder's own units. Change a value here and
 * nothing else. Each value is measured on that encoder itself; none is converted from another encoder's scale.
 * VideoToolbox q:v is 1 to 100, higher is better; NVENC cq, Quick Sync global_quality and the x265 CRF are
 * 1 to 51, lower is better. The aim in every class: nine of ten clips at VMAF p5 90 or better, at the smallest total.
 */
export const QUALITY: Record<string, Record<FileClass, number>> = {
  // Mac: a ten-clip measurement on Apple silicon.
  hevc_videotoolbox: byClass(64, 60, 64, 57, 41),
  libx265: byClass(15, 22, 18, 27, 27),
  // Windows: a calibration run, one clip per cell; the 50 fps class was not measured there and keeps the
  // earlier single value.
  hevc_nvenc: byClass(30, 32, 30, 38, 38),
  hevc_qsv: byClass(24, 26, 24, 28, 28),
  // AMF: unchanged from 0.5.8 and untested on AMD hardware (encoderFor never picks it). The P-frame QP; I-frames get 2 less.
  hevc_amf: everyClass(22),
};

/** The quality value for one encoder and one file (QUALITY by its class). */
export function quality(encoder: string, d: MediaDetails | undefined | null): number {
  const t = QUALITY[encoder];
  if (!t) throw new Error(`No quality value for ${encoder}`);
  return t[fileClass(d)];
}

/** The FFmpeg arguments each hardware encoder takes for its quality value. */
export const HARDWARE_QUALITY: Record<string, { args: (value: number) => string[] }> = {
  hevc_videotoolbox: { args: (v) => ["-q:v", String(v)] },
  hevc_nvenc: { args: (v) => ["-rc", "vbr", "-cq", String(v), "-b:v", "0"] },
  hevc_qsv: { args: (v) => ["-global_quality", String(v)] },
  hevc_amf: { args: (v) => ["-rc", "cqp", "-qp_i", String(v - 2), "-qp_p", String(v)] },
};

/**
 * The software encoder: libx265, always at preset ultrafast (nothing else is offered), at the CRF in QUALITY. `args`
 * gets the keyframe interval (gopSize): exactly one keyframe a second, closed GOP, no scene-cut keyframes.
 */
export const SOFTWARE_QUALITY: Record<"hevc", { encoder: string; preset: "ultrafast"; args: (crf: number, preset: string, gop: number) => string[] }> = {
  hevc: {
    encoder: "libx265",
    preset: "ultrafast",
    args: (crf, preset, gop) => ["-c:v", "libx265", "-preset", preset, "-crf", String(crf), "-g", String(gop),
      "-x265-params", `keyint=${gop}:min-keyint=${gop}:scenecut=0:open-gop=0:log-level=error`],
  },
};

/** The software encoder's FFmpeg name for HEVC (libx265). */
export function softwareEncoder(): string {
  return SOFTWARE_QUALITY.hevc.encoder;
}

/**
 * The encoder whose size figures a file's estimate uses (encoderFor). Before the test HEVC takes the
 * software figures, so the estimate has something to go on.
 */
export function estimateEncoder(codec: Codec, probe: ProbeResult | null, src: PictureFormat = "8bit420", d?: MediaDetails | null, mode: HevcMode = "fast"): string | null {
  if (codec !== "prores" && !probe) return softwareEncoder();
  const e = encoderFor(codec, src, d || null, probe, mode);
  return codec === "prores" ? (e.speed === "hardware" ? e.encoder : null) : e.encoder;
}

/** The three picture formats the hardware path writes (outputFormat), which the size figures are kept for. */
export type HardwareFormat = "8bit420" | "10bit420" | "10bit422";

/**
 * Bits per pixel per frame for the size estimate before the run, beside the quality values they go with, per
 * encoder, class of file (fileClass) and format.
 * ProRes 422 is Apple's 147 Mb/s at 1080p29.97 (matched the measured 409 MB for 7 s of 2160 x 3840 at 24).
 *
 * Mac encoders: from the files of the ten-clip measurement at the QUALITY values (where a row had only a one-decimal
 * MB figure, it was taken 0.05 MB higher): video bytes x 8
 * over width x height x frames at the target rate, the largest clip in each class and format, rounded up to two
 * significant figures, so the estimate is never below a measured file. A format a class had no clip in takes the
 * largest figure measured in that class: 4:2:0 10-bit and 4:2:2 10-bit in "1080p", "2.7K" and "4K 8-bit", and 8-bit
 * and 4:2:2 10-bit in "4K 10-bit". hevc_videotoolbox "4K 10-bit" at q 41 is from an earlier calibration run (IMG_2079
 * 48.1 MB, IMG_7682 18.9 MB), its "50fps" at q 64 from the fixed q 64 rows.
 *
 * libx265 "1080p" is raised to RR 1447 from a Windows test run (0.118 at CRF 22, above RR 1441's 0.035); that
 * run's other six libx265 files are at or below their class figures. RR 1447 made on a Mac gives
 * the same libx265 size, and 0.125 in hevc_videotoolbox at q 60, which sets its "1080p" figure.
 *
 * hevc_nvenc: from the seven files of the Windows test run at the QUALITY values, one to three clips per
 * class, measured and rounded the same way as the Mac figures. Every clip was 8-bit 4:2:0 except IMG_2079 (10-bit
 * 4:2:0, "4K 10-bit"), so the other formats take the largest figure measured in their class.
 * hevc_qsv: the calibration run's figures in every class (the upper quartile of the clips for that format, or the
 * largest when there are fewer than four).
 *
 * Screen recordings use the camera figures.
 */
type SizeFigures = Record<FileClass, Record<HardwareFormat, number>>;
/** One figure for all three formats: the class's only measured one, or an encoder that writes one format. */
function sameFormats(v: number): Record<HardwareFormat, number> {
  return { "8bit420": v, "10bit420": v, "10bit422": v };
}
export const BITS_PER_PIXEL: { prores: number; software: Record<string, SizeFigures>; hardware: Record<string, SizeFigures> } = {
  prores: 147e6 / (1920 * 1080 * 29.97),
  software: {
    // 50fps: RR 1127 8-bit 0.155, IMG_0063 10-bit 4:2:0 0.018, FX6 4:2:2 0.027. 1080p: RR 1447 0.118 (Windows test run).
    // 2.7K: GoPro 0.029. 4K 8-bit: IMG_3113 0.024. 4K 10-bit: IMG_7682 0.092.
    libx265: byClass(
      { "8bit420": 0.16, "10bit420": 0.019, "10bit422": 0.027 }, sameFormats(0.12), sameFormats(0.029), sameFormats(0.024), sameFormats(0.093)),
  },
  hardware: {
    // 50fps: RR 1127 0.091, IMG_0063 0.054, FX6 0.041. 1080p: RR 1447 0.125 at q 60 (RR 1441
    // 0.038). 2.7K: GoPro 0.024. 4K 8-bit: IMG_3113 0.033. 4K 10-bit: IMG_7682 0.083.
    hevc_videotoolbox: byClass(
      { "8bit420": 0.091, "10bit420": 0.055, "10bit422": 0.042 }, sameFormats(0.13), sameFormats(0.024), sameFormats(0.034), sameFormats(0.084)),
    // 50fps: RR 1127 0.064. 1080p: RR 1447 0.067 (RR 1441 0.032, RR 1163 0.016). 2.7K: GoPro 0.024. 4K 8-bit:
    // IMG_3113 0.018. 4K 10-bit: IMG_2079 0.027. 10-bit 4:2:2 is not measured (the encoder writes 4:4:4).
    hevc_nvenc: byClass(sameFormats(0.064), sameFormats(0.067), sameFormats(0.025), sameFormats(0.018), sameFormats(0.028)),
    // 8-bit: largest of 3 clips. 10-bit 4:2:0: 1 clip. 10-bit 4:2:2 is not measured (no 4:2:2 clip in the Windows run): the 10-bit 4:2:0 figure.
    hevc_qsv: everyClass({ "8bit420": 0.048, "10bit420": 0.091, "10bit422": 0.091 }),
  },
};

/** The nearest of the three hardware formats to any picture format (8-bit 4:2:2 takes the 10-bit 4:2:2 figure, which leans high). */
function hardwareFormat(f: PictureFormat): HardwareFormat {
  if (f === "444" || f.indexOf("422") > 0) return "10bit422";
  return f === "8bit420" ? "8bit420" : "10bit420";
}

/**
 * Bits per pixel for one file. `encoder` is the probe's hardware encoder; one with no measured figures (AMF), or
 * none at all, takes the largest figure any measured encoder for that codec has for the format, so it still leans high.
 * `screen` is accepted for screen recordings, which were not measured and use the camera figures.
 */
export function bitsPerPixel(codec: Codec, encoder: string | null | undefined, format: PictureFormat, screen = false, cls: FileClass = "1080p"): number {
  void screen; // not covered by the measurement; same figures as camera files
  if (codec === "prores") return BITS_PER_PIXEL.prores;
  const f = hardwareFormat(format);
  const sw = encoder ? BITS_PER_PIXEL.software[encoder] : undefined;
  if (sw) return format === "8bit422" ? Math.max(sw[cls]["8bit420"], sw[cls]["10bit422"]) : sw[cls][f];
  const own = encoder ? BITS_PER_PIXEL.hardware[encoder] : undefined;
  if (own && encoder!.indexOf(codec) === 0) return own[cls][f];
  let most = 0;
  for (const name of Object.keys(BITS_PER_PIXEL.hardware)) if (name.indexOf(codec) === 0) most = Math.max(most, BITS_PER_PIXEL.hardware[name][cls][f]);
  return most;
}

export const PRORES_PROFILE = "standard";

const FFMPEG_COLOR: Record<string, Record<string, string>> = {
  primaries: { "BT.709": "bt709", "BT.2020": "bt2020", "BT.601 NTSC": "smpte170m", "BT.601 PAL": "bt470bg", "Display P3": "smpte432" },
  transfer: { "BT.709": "bt709", HLG: "arib-std-b67", PQ: "smpte2084", "BT.601": "smpte170m", sRGB: "iec61966-2-1" },
  matrix: { "BT.709": "bt709", "BT.2020 non-constant": "bt2020nc", "BT.2020 constant": "bt2020c", "BT.601": "smpte170m" },
  range: { Limited: "tv", Full: "pc" },
};

/** Color tags copied from the source, so HLG and BT.709 stay tagged. */
export function colorArgs(d: MediaDetails | undefined | null): string[] {
  if (!d) return [];
  const out: string[] = [];
  const p = d.primaries && FFMPEG_COLOR.primaries[d.primaries];
  const t = d.transfer && FFMPEG_COLOR.transfer[d.transfer];
  const m = d.matrix && FFMPEG_COLOR.matrix[d.matrix];
  if (p) out.push("-color_primaries", p);
  if (t) out.push("-color_trc", t);
  if (m) out.push("-colorspace", m);
  return out;
}

/**
 * The conform never converts color: each frame is labelled with what MediaInfo reports for the source, so FFmpeg passes
 * the pixels through. Without it a decoder that labels frames differently from the file's headers gets a conversion to
 * the output tags: the Sony FX6 MXF (H.264 4:2:2 10-bit, limited BT.709 in its headers) hands every frame over as full
 * range with no matrix, and came out with a BT.601-to-BT.709 matrix applied on every encoder, plus a full-to-limited
 * squeeze on ProRes. Only the values MediaInfo gave; none of them, no filter.
 */
export function colorFilter(d: MediaDetails | undefined | null): string[] {
  if (!d) return [];
  const parts: string[] = [];
  const r = d.range && FFMPEG_COLOR.range[d.range];
  const p = d.primaries && FFMPEG_COLOR.primaries[d.primaries];
  const t = d.transfer && FFMPEG_COLOR.transfer[d.transfer];
  const m = d.matrix && FFMPEG_COLOR.matrix[d.matrix];
  if (r) parts.push(`range=${r}`);
  if (p) parts.push(`color_primaries=${p}`);
  if (t) parts.push(`color_trc=${t}`);
  if (m) parts.push(`colorspace=${m}`);
  return parts.length ? ["-vf", `setparams=${parts.join(":")}`] : [];
}

/** The pixel format libx265 is asked for. 4:4:4 never reaches it (outputFormat). */
export const SW_PIXFMT: Record<PictureFormat, string> = {
  "8bit420": "yuv420p", "10bit420": "yuv420p10le", "12bit420": "yuv420p12le", "16bit420": "yuv420p12le", "8bit422": "yuv422p", "10bit422": "yuv422p10le", "12bit422": "yuv422p12le", "16bit422": "yuv422p12le", "444": "yuv422p10le",
};

// The hardware path never gets a 12-bit format (outputFormat), so those entries only fill the table.
export const HW_PIXFMT: Record<PictureFormat, string> = {
  "8bit420": "nv12", "10bit420": "p010le", "12bit420": "p010le", "16bit420": "p010le", "8bit422": "p210le", "10bit422": "p210le", "12bit422": "p210le", "16bit422": "p210le", "444": "p210le",
};

/**
 * The pixel format FFmpeg is asked for. Quick Sync HEVC silently swaps p210le for y210le (seen in calibration),
 * so 4:2:2 on hevc_qsv asks for y210le outright and the command says what it does. VideoToolbox keeps p210le.
 */
export function hardwarePixFmt(encoder: string, f: PictureFormat): string {
  const pix = HW_PIXFMT[f];
  return encoder === "hevc_qsv" && pix === "p210le" ? "y210le" : pix;
}

/**
 * Whether a probe encode came back as the format asked for (the read-back after a 0 exit code). Three encoders take a
 * format and quietly write another, still exit 0 (seen in calibration): h264_videotoolbox turns 10-bit into 8-bit
 * 4:2:0, hevc_nvenc turns p210le into 4:4:4, h264_qsv turns 10-bit into nv12. A 10-bit request needs a 10-bit (or
 * deeper) result; a 4:2:2 request needs 4:2:2 exactly, so 4:4:4 doesn't pass; a 4:2:0 request fails on any other
 * chroma that MediaInfo names. No bit depth means 8-bit, except for ProRes, whose bit depth MediaInfo leaves out.
 */
export function readBackMatches(codec: Codec, f: PictureFormat, got: { bitDepth: number | null; chroma: string | null } | null): boolean {
  if (!got) return false;
  const depth = got.bitDepth ? got.bitDepth : codec === "prores" ? 10 : 8;
  const chroma = (got.chroma || "").trim();
  if (depthOf(f) >= 10 && depth < 10) return false;
  if (chromaOf(f) === 2) return chroma.indexOf("4:2:2") === 0;
  if (chromaOf(f) === 1) return chroma === "" || chroma.indexOf("4:2:0") === 0;
  return chroma.indexOf("4:4:4") === 0;
}

export interface EncodeJob {
  source: string;
  output: string;
  rate: TargetRate;
  codec: Codec;
  format: PictureFormat;
  details?: MediaDetails;
  /**
   * The hardware encoder's FFmpeg name from the probe (VideoToolbox on the Mac), set only when encoderFor chose the
   * hardware for this file. Without one, ProRes uses prores_ks and HEVC libx265.
   */
  hardwareEncoder?: string;
  /**
   * The codec of each audio stream in the source, from the FFmpeg probe. Left
   * out (or null) when the probe didn't say: the audio is then copied.
   */
  audioCodecs?: string[] | null;
  /**
   * The copy's container as FFmpeg's muxer name (outputContainer(source, codec).muxer). Passed with `-f`, so the
   * muxer never depends on the output's name (the private partial name included).
   */
  container: Muxer;
}

/** Keyframes: one a second, a GOP of the target rate rounded. */
export function gopSize(rate: TargetRate): number {
  return Math.max(1, Math.round(rate.rate));
}

/**
 * HEVC's hvc1 sample entry, which Apple's players and Premiere want, for the containers that have sample entries
 * (MOV and MP4). Matroska has none: its HEVC is V_MPEGH/ISO/HEVC whatever the tag, so nothing is asked.
 */
function hvc1Tag(container: Muxer): string[] {
  return container === "matroska" ? [] : ["-tag:v", "hvc1"];
}

/**
 * Closed GOP for the hardware HEVC encoders: every keyframe an IDR, none an open-GOP CRA, so each second can be cut or
 * relinked on its own. VideoToolbox: no B-frames (measured: IDR every 24 frames, no CRA). NVENC and QSV measured on the Dell
 * (IDR every 24); QSV's `-idr_interval 1` makes a CRA at every other keyframe, so it is never used. AMF per its options.
 */
export function closedGop(enc: string): string[] {
  if (enc.indexOf("videotoolbox") >= 0) return ["-bf", "0"];
  if (enc.indexOf("nvenc") >= 0) return ["-forced-idr", "1", "-no-scenecut", "1", "-strict_gop", "1"];
  if (enc.indexOf("qsv") >= 0) return ["-flags", "+cgop", "-idr_interval", "0"];
  if (enc.indexOf("amf") >= 0) return ["-gops_per_idr", "1", "-header_insertion_mode", "idr"];
  return [];
}

/** Video encoder arguments for one job. */
export function videoArgs(j: EncodeJob): string[] {
  const f = j.format;
  if (j.codec === "prores") {
    return j.hardwareEncoder
      ? ["-c:v", j.hardwareEncoder, "-profile:v", PRORES_PROFILE, "-allow_sw", "0", "-pix_fmt", "p210le"]
      : ["-c:v", "prores_ks", "-profile:v", "2", "-vendor", "apl0", "-pix_fmt", "yuv422p10le"];
  }
  if (!j.hardwareEncoder) {
    // No hardware encoder for this file (encoderFor): libx265, which picks the profile from the pixel format. The hvc1 tag is kept (hvc1Tag).
    const q = SOFTWARE_QUALITY.hevc;
    return [...q.args(quality(q.encoder, j.details), q.preset, gopSize(j.rate)), "-pix_fmt", SW_PIXFMT[f], ...hvc1Tag(j.container)];
  }
  const enc = j.hardwareEncoder;
  const args = ["-c:v", enc];
  if (enc.indexOf("videotoolbox") >= 0) args.push("-allow_sw", "0");
  const q = HARDWARE_QUALITY[enc];
  if (q) args.push(...q.args(quality(enc, j.details)));
  args.push("-g", String(gopSize(j.rate)));
  if (j.codec === "hevc") {
    args.push(...closedGop(enc));
    if (f === "10bit420") args.push("-profile:v", "main10");
    if (f === "10bit422" || f === "8bit422") args.push("-profile:v", "rext");
    args.push(...hvc1Tag(j.container));
  }
  args.push("-pix_fmt", hardwarePixFmt(enc, f));
  return args;
}

/**
 * Audio codecs each container's copy keeps as they are; any other sound makes every audio stream 24-bit PCM.
 * MOV: as before, Opus, FLAC, Vorbis, MP3 and the rest are re-encoded (the mov muxer refuses Opus and FLAC outright).
 * MP4 (.mp4 and .m4v): the same list as MOV. The mp4 muxer would take Opus, FLAC, AC-3 and E-AC-3 as they are, but
 * Premiere 2027 shows no sound for Opus or FLAC in an MP4 (walk of 0.71, Wed 12/16), so those are made 24-bit PCM,
 * which it plays. MP3 is left out: the mp4 muxer refuses MP3 under 16 kHz.
 * Matroska: an .mkv copy is only made from an .mkv source, so whatever sound the source holds fits; always copied.
 */
const COPYABLE_AUDIO: Record<Muxer, RegExp | null> = {
  mov: /^(aac|alac|apple_apac|pcm_(s16le|s24le|s32le|f32le|s16be|s24be))$/,
  mp4: /^(aac|alac|apple_apac|pcm_(s16le|s24le|s32le|f32le|s16be|s24be))$/,
  matroska: null,
};

/** True when every audio stream can be copied into the copy's container as it is. No probe result means copy, as before. */
export function canCopyAudio(codecs: string[] | null | undefined, container: Muxer): boolean {
  const list = COPYABLE_AUDIO[container];
  if (!codecs || !list) return true;
  return codecs.every((c) => list.test(c.toLowerCase()));
}

/**
 * The audio codecs this FFmpeg can decode, from the text of `ffmpeg -codecs`. A line reads like " DEAI.S alac  ...":
 * the first flag is D when it can decode, the third is A for audio. Apple's APAC (apple_apac) has no D, so it can
 * only be copied. Returns null when the text lists no codecs at all, meaning the answer is unknown.
 */
export function decodableAudio(codecsText: string): Set<string> | null {
  const out = new Set<string>();
  let seen = 0;
  for (const line of codecsText.split(/\r?\n/)) {
    const m = line.match(/^\s([D.])([E.])([VASDT.])[A-Z.]{3}\s+(\S+)/);
    if (!m) continue;
    seen++;
    if (m[3] === "A" && m[1] === "D") out.add(m[4].toLowerCase());
  }
  return seen === 0 ? null : out;
}

/**
 * Why a file's sound can't be carried into the copy's container, or null when it can. The container takes its
 * copyable codecs as they are (canCopyAudio); every other stream is decoded to PCM, so each one must be a codec this
 * FFmpeg can decode. The line names the copy's own extension (".mp4", ".mkv"). `decodable` null means unknown, which
 * lets the file through as before.
 */
export function audioProblem(codecs: string[] | null | undefined, decodable: ReadonlySet<string> | null | undefined, container: OutputContainer): string | null {
  if (!codecs || !decodable || canCopyAudio(codecs, container.muxer)) return null;
  const bad = codecs.filter((c) => !decodable.has(c.toLowerCase()));
  if (bad.length === 0) return null;
  return `Its sound (${Array.from(new Set(bad)).join(", ")}) can't go into a ${container.ext} as it is, and FFmpeg can't convert it, so it was left alone.`;
}

/**
 * The mov and mp4 muxers' flag that writes every file-level tag (Apple's keys included) instead of only the ones
 * they know. Matroska writes every tag anyway and has no such flag.
 */
function movFlags(container: Muxer): string[] {
  return container === "matroska" ? [] : ["-movflags", "+use_metadata_tags"];
}

/**
 * The whole FFmpeg command after "ffmpeg". Audio tracks are copied as is
 * (iPhone spatial audio included) when the copy's container can hold them all (canCopyAudio); otherwise
 * every audio stream becomes 24-bit PCM, same count and order. Timecode and file-level metadata carried,
 * `-n` so nothing is ever overwritten, progress on stdout. `-noautorotate`
 * keeps a phone clip's stored size and rotation flag as they were, so the
 * relinked clip has the same frame size in Premiere (tested: without
 * it FFmpeg turns the pixels and drops the flag). The frames carry the source's color labels (colorFilter), so the
 * pixels pass through; this is the command's only video filter.
 */
export function ffmpegArgs(j: EncodeJob): string[] {
  return [
    "-hide_banner", "-nostdin", "-n",
    "-noautorotate", "-i", j.source,
    "-map", "0:V:0", "-map", "0:a?",
    ...colorFilter(j.details),
    ...videoArgs(j),
    ...colorArgs(j.details),
    "-fps_mode", "cfr", "-r", j.rate.fraction,
    "-c:a", canCopyAudio(j.audioCodecs, j.container) ? "copy" : "pcm_s24le",
    "-map_metadata", "0", ...movFlags(j.container),
    "-progress", "pipe:1", "-nostats", "-loglevel", "error",
    "-f", j.container,
    j.output,
  ];
}
