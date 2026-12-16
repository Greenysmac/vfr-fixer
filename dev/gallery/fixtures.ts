/**
 * Fixture data for the tests and the state gallery: machine checks, scan results, and a pretend Node (fs, os, path, child_process) that
 * answers the Conform step's questions the way a real machine would, without touching the disk or running FFmpeg.
 */
import type { ProbeResult } from "../../src/shared/conform/encode";
import type { MediaDetails, ProjectInfo, ScanResult } from "../../src/shared/types";
import { M1_MAX } from "../../src/shared/conform/fixtures";

// ---- Machine checks ----

/** The M1 Max, with playback found in hardware for every format it made. */
export const MAC: ProbeResult = {
  ...M1_MAX,
  playback: {
    hevc: { "8bit420": "hardware", "10bit420": "hardware", "10bit422": "hardware" },
  },
};

/** A Windows PC with an NVIDIA card: NVENC makes 8-bit and 10-bit 4:2:0 HEVC; ProRes in software. */
export const NVENC_PC: ProbeResult = {
  platform: "win",
  machine: "NVIDIA GeForce RTX 4070",
  hardware: {
    hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 },
  },
  software: { prores: "prores_ks" },
  playback: {
    hevc: { "8bit420": "hardware", "10bit420": "hardware" },
  },
};

/** A PC whose graphics have no encoder the panel can use. */
export const BARE_PC: ProbeResult = {
  platform: "win",
  machine: "Intel(R) UHD Graphics 630",
  hardware: {},
  software: { prores: "prores_ks" },
};

/** Playback rows of all three kinds: 8-bit in hardware, 10-bit 4:2:0 not tested, 10-bit 4:2:2 in software (for the Settings rows). */
export const MAC_MIXED_PLAYBACK: ProbeResult = {
  ...M1_MAX,
  machine: "Apple M1",
  playback: {
    hevc: { "8bit420": "hardware", "10bit422": "software" },
  },
};

/** A Mac whose test played 8-bit HEVC in hardware but 10-bit only in software: 10-bit files may stutter there. */
export const MAC_NO_10BIT: ProbeResult = {
  ...M1_MAX,
  machine: "Apple M1",
  playback: {
    hevc: { "8bit420": "hardware", "10bit420": "software", "10bit422": "software" },
  },
};

/** The NVENC PC with 10-bit HEVC decoded in software. */
export const NVENC_PC_NO_10BIT: ProbeResult = {
  ...NVENC_PC,
  machine: "NVIDIA GeForce GTX 960",
  playback: { hevc: { "8bit420": "hardware", "10bit420": "software" } },
};

/** An older stored check with no playback data at all. */
export const MAC_NO_PLAYBACK: ProbeResult = { ...M1_MAX, machine: "Apple M2 Pro" };

// ---- Scan results ----

export const MAC_PROJECT: ProjectInfo = { id: "/Users/editor/Projects/Lake Trip.prproj", name: "Lake Trip.prproj", path: "/Users/editor/Projects/Lake Trip.prproj" };
export const WIN_PROJECT: ProjectInfo = { id: "D:\\Projects\\Lake Trip.prproj", name: "Lake Trip.prproj", path: "D:\\Projects\\Lake Trip.prproj" };

const BASE: MediaDetails = {
  format: "HEVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", hdrFormat: null,
  frameRate: 29.98, frameRateOriginal: null, frameRateMin: 22.1, frameRateMax: 30.0, frameRateMode: "VFR", frameCount: 1799, durationSec: 60,
  rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null,
};

/** iPhone HEVC, 8-bit SDR. */
export const IPHONE_8: Partial<MediaDetails> = {};
/** iPhone HEVC, 10-bit HDR (HLG), 4K. */
export const IPHONE_HDR: Partial<MediaDetails> = { width: 3840, height: 2160, bitDepth: 10, primaries: "BT.2020", transfer: "HLG", matrix: "BT.2020 non-constant", hdrFormat: "Dolby Vision" };
/** A camera's 10-bit 4:2:2 file (XAVC S-I), 4K. */
export const CAMERA_422: Partial<MediaDetails> = { format: "AVC", width: 3840, height: 2160, bitDepth: 10, chroma: "4:2:2", primaries: "BT.709", transfer: "BT.709", frameRate: 23.99, frameRateMin: 23.5, frameRateMax: 24.0 };
/** A 10-bit 4:2:0 file. */
export const TEN_420: Partial<MediaDetails> = { bitDepth: 10 };
/** A 4:4:4 screen recording. */
export const SCREEN_444: Partial<MediaDetails> = { format: "AVC", width: 2880, height: 1800, chroma: "4:4:4", frameRate: 41.2, frameRateMin: 2, frameRateMax: 60, encodedApplication: "OBS Studio" };
/** A 5.7K 360 camera file. */
export const BIG_360: Partial<MediaDetails> = { format: "HEVC", width: 5760, height: 2880, bitDepth: 8, chroma: "4:2:0" };

let ids = 0;
/** One VFR clip from the scan. `dir` is the folder the file is in. */
export function clip(name: string, dir: string, project: ProjectInfo, media: Partial<MediaDetails> = {}, win = false): ScanResult {
  ids += 1;
  const sep = win ? "\\" : "/";
  const d = { ...BASE, ...media };
  return {
    id: `node-${ids}`, name, binPath: "Footage", mediaKind: "movie", frameRate: String(d.frameRate), reason: "VFR", tagged: true, selected: true,
    projectId: project.id, path: `${dir}${sep}${name}`, media: d, mediaStamp: `${1000 + ids}:1765660000000`,
  };
}

/** `n` clips named from a pattern, IMG_0401.MOV and on. */
export function clips(n: number, start: number, dir: string, project: ProjectInfo, media: Partial<MediaDetails> = {}, win = false, ext = "MOV", prefix = "IMG_"): ScanResult[] {
  return Array.from({ length: n }, (_, i) => clip(`${prefix}${String(start + i).padStart(4, "0")}.${ext}`, dir, project, media, win));
}

// ---- A pretend Node ----

function pathApi(win: boolean) {
  const sep = win ? "\\" : "/";
  const split = (p: string) => p.split(/[\\/]+/);
  return {
    sep,
    join: (...parts: string[]) => parts.filter(Boolean).join(sep).replace(win ? /[\\/]+/g : /\/+/g, sep),
    dirname: (p: string) => { const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")); return i <= 0 ? (win ? p.slice(0, 3) : "/") : p.slice(0, i); },
    basename: (p: string) => split(p).pop() || p,
    extname: (p: string) => { const b = split(p).pop() || ""; const i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; },
    resolve: (...parts: string[]) => parts.join(sep),
    normalize: (p: string) => p,
    isAbsolute: () => true,
  };
}

type Listener = (...a: any[]) => void;
function emitter() {
  const on: Record<string, Listener[]> = {};
  return {
    on(e: string, f: Listener) { (on[e] = on[e] || []).push(f); return this; },
    emit(e: string, ...a: any[]) { (on[e] || []).forEach((f) => f(...a)); },
  };
}

/** What `ffmpeg -i <file>` prints for an ordinary video file with one AAC track: no alpha, nothing dropped. */
const PROBE_STDERR = [
  "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'clip.mov':",
  "  Duration: 00:01:00.00, start: 0.000000, bitrate: 20000 kb/s",
  "  Stream #0:0[0x1](und): Video: hevc (Main) (hvc1 / 0x31637668), yuv420p(tv, bt709), 1920x1080, 19800 kb/s, 29.98 fps, 30 tbr, 600 tbn (default)",
  "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 160 kb/s (default)",
  "At least one output file must be specified",
].join("\n");

export interface FakeNodeOptions {
  win: boolean;
  /** FFmpeg's per-file look never answers (file details still loading). */
  probeHangs?: boolean;
}

/** A `require` for the Conform step: no file exists, every file has a stamp, the drives have 2 TB free, FFmpeg answers. */
export function fakeNode(o: FakeNodeOptions): (m: string) => any {
  const path = pathApi(o.win);
  const enoent = () => { const e: any = new Error("ENOENT: no such file or directory"); e.code = "ENOENT"; throw e; };
  const mods: Record<string, any> = {
    path,
    os: {
      platform: () => (o.win ? "win32" : "darwin"),
      homedir: () => (o.win ? "C:\\Users\\editor" : "/Users/editor"),
      tmpdir: () => (o.win ? "C:\\Temp" : "/tmp"),
    },
    fs: {
      constants: { COPYFILE_EXCL: 1 },
      // Camera and phone files read as about 150 MB each, so the Quality size tags have something to weigh against.
      statSync: (p: string) => ({ size: /\.(mov|mp4|mxf)$/i.test(p) ? 150e6 + p.length : 1000 + p.length, mtimeMs: 1765660000000, isFile: () => false, isDirectory: () => false }),
      existsSync: () => false,
      statfsSync: () => ({ bavail: 500000000, bsize: 4096 }),
      readFileSync: enoent,
      writeFileSync: () => {},
      mkdirSync: () => {},
      renameSync: () => {},
      unlinkSync: () => {},
      copyFileSync: () => {},
    },
    process: { env: {} },
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000000" },
    child_process: {
      spawn: () => {
        const child: any = emitter();
        child.stdout = emitter();
        child.stderr = emitter();
        child.kill = () => {};
        if (!o.probeHangs) {
          setTimeout(() => {
            child.stderr.emit("data", PROBE_STDERR);
            child.emit("close", 1);
          }, 0);
        }
        return child;
      },
    },
  };
  return (m: string) => {
    if (!(m in mods)) throw new Error(`The gallery has no ${m}`);
    return mods[m];
  };
}

/** The bridge's Conform calls the step makes before a run: every clip unused in sequences, or the first `inUse` in one. */
export function fakeBridge(inUse = 0): any {
  return {
    conform: {
      getClipUsage: async (_projectId: string, clipIds: string[]) => ({
        usage: clipIds.map((id, i) => ({ nodeId: id, trackItems: i < inUse ? 1 : 0, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false })),
        afterEffectsComps: 0,
        mergedClips: 0,
      }),
      getItemsByMediaPath: async () => ({}),
    },
    getOpenProjects: async () => [],
  };
}

/** The FFmpeg line in Settings for the bundled build. */
export const FFMPEG_INFO = { version: "8.0", release: "8.0", licence: "GPL v3", bundled: true, encoders: ["x265"] };

/** Placeholder tip values, in the gallery only (src/js/main/tip.ts stays empty). */
export const GALLERY_TIP = {
  url: "https://example.com/TIP-PLACEHOLDER",
  why: "[PLACEHOLDER: Jeff's one or two sentences on why a tip helps. Gallery only, not shipped.]",
  code: "GALLERY-CODE",
  freeUrl: "https://example.com/FREE-CODE-PLACEHOLDER",
};

/** Today at the given time, as ISO, for "Checked today at 5:20 pm" and "Started at 5:20 pm". */
export function todayAt(h: number, m: number): string {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}
