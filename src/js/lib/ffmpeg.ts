/**
 * FFmpeg from the panel's Node (the panel runs with --enable-nodejs): find the
 * binary, probe what this machine's hardware encoders really do, run one
 * conform with progress, and read the free space on a drive.
 *
 * Everything takes a `req` (Node's require) so the tests run it with the real
 * one outside CEP; in the panel it's window.cep_node.require.
 */
import type { Codec, HardwareCaps, PictureFormat, ProbeResult, EncodeJob, Playback } from "../../shared/conform/encode";
import { decodeCheckArgs, readDecodeCheck } from "../../shared/conform/playback";
import { ffmpegArgs, decodableAudio, hardwarePixFmt, readBackMatches } from "../../shared/conform/encode";
import { parseProgress, FfmpegProgress } from "../../shared/conform/progress";
import { parseSourceProbe, SourceProbe } from "../../shared/conform/alpha";
import { parseVersionOutput, FfmpegVersionInfo } from "../../shared/ffmpeg-notice";
import { moveIntoPlace } from "./place";
import { withSuffix } from "../../shared/conform/container";
import { shownPath } from "../../shared/conform/results";

export type NodeRequire = (m: string) => any;

export function nodeRequire(): NodeRequire | null {
  const w = typeof window !== "undefined" ? (window as any) : null;
  if (w && w.cep_node && typeof w.cep_node.require === "function") return w.cep_node.require;
  if (w && typeof w.require === "function") return w.require;
  return null;
}

/** The panel's own folder, where a bundled FFmpeg would sit in bin/. */
export function extensionDir(): string | null {
  const w = typeof window !== "undefined" ? (window as any) : null;
  try {
    if (w && w.__adobe_cep__) return w.__adobe_cep__.getSystemPath("extension");
  } catch (_) {}
  return null;
}

/** The extension dir arrives as a file URL; turn it into a plain path. On Windows /C:/x becomes C:/x. */
export function extDirToPath(extDir: string, win: boolean): string {
  let p = decodeURIComponent(extDir.replace(/^file:\/\//, ""));
  if (win) p = p.replace(/^\/([A-Za-z]:)/, "$1");
  return p;
}

/**
 * Where FFmpeg is: bundled in the panel first, then the usual install places,
 * then PATH. Returns null when there is none (the panel then says how to get it).
 */
export function findFfmpeg(req: NodeRequire, extDir: string | null = extensionDir()): string | null {
  const fs = req("fs");
  const path = req("path");
  const win = req("os").platform() === "win32";
  const proc = req("process");
  const env = proc.env;
  const exe = win ? "ffmpeg.exe" : "ffmpeg";
  const candidates: string[] = [];
  if (extDir) {
    const root = extDirToPath(extDir, win);
    if (win) {
      candidates.push(path.join(root, "bin", "win", exe));
    } else {
      // Mac ships one thin build per architecture (arm64 or x64), so each keeps its notarization.
      // The plain bin/mac/ffmpeg is the fallback for a single-binary layout.
      if (proc.arch === "arm64" || proc.arch === "x64") candidates.push(path.join(root, "bin", "mac", proc.arch, exe));
      candidates.push(path.join(root, "bin", "mac", exe));
    }
  }
  if (!win) candidates.push("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg");
  if (win) {
    // C:\ProgramData\chocolatey\bin and C:\ffmpeg\bin are left out: any user can create them and plant an ffmpeg.exe (Chocolatey is still found through PATH).
    if (env.USERPROFILE) candidates.push(path.join(env.USERPROFILE, "scoop", "shims", "ffmpeg.exe"));
    if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "ffmpeg.exe"));
    candidates.push("C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe");
  }
  for (const dir of String(env.PATH || env.Path || "").split(win ? ";" : ":")) if (dir) candidates.push(path.join(dir, exe));
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch (_) {}
  }
  return null;
}

/** Called with each child process a helper starts, so the panel's Stop can kill it. */
export type TrackChild = (child: { kill(): void }) => void;

function run(req: NodeRequire, bin: string, args: string[], timeoutMs = 60000, track?: TrackChild): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const cp = req("child_process");
    let stdout = "";
    let stderr = "";
    const child = cp.spawn(bin, args, { windowsHide: true });
    if (track) track(child);
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d: any) => (stdout += d.toString()));
    child.stderr.on("data", (d: any) => (stderr += d.toString()));
    child.on("error", (e: any) => {
      clearTimeout(t);
      resolve({ code: -1, stdout, stderr: stderr + String(e) });
    });
    child.on("close", (code: number) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

/**
 * One `ffmpeg -i` run per source: whether it has an alpha channel and the codec of each audio
 * stream. `ffmpeg -i` with no output exits nonzero even for a good file, so the exit code can't say
 * whether the probe worked; stream lines can. A probe that didn't start, was killed on timeout or
 * printed no stream information comes back with `failed: true` (alpha unknown), and the audio codec
 * is unknown (the audio is then copied).
 */
export async function probeSource(req: NodeRequire, bin: string, file: string, track?: TrackChild): Promise<SourceProbe> {
  try {
    const r = await run(req, bin, ["-hide_banner", "-nostdin", "-i", file], 30000, track);
    if (r.code === -1) return { alpha: false, audioCodecs: null, failed: true };
    return parseSourceProbe(r.stderr);
  } catch (_) {
    return { alpha: false, audioCodecs: null, failed: true };
  }
}

/** True when the file has an alpha channel. A failed probe reads as false here; probeSource says when it failed. */
export async function probeAlpha(req: NodeRequire, bin: string, file: string): Promise<boolean> {
  return (await probeSource(req, bin, file)).alpha;
}

/** The audio codecs this FFmpeg can decode (`ffmpeg -codecs`); null when it didn't answer, which lets files through as before. */
export async function audioDecoders(req: NodeRequire, bin: string): Promise<Set<string> | null> {
  try {
    const r = await run(req, bin, ["-hide_banner", "-codecs"], 15000);
    return r.code === 0 ? decodableAudio(r.stdout) : null;
  } catch (_) {
    return null;
  }
}

/** The version, release and build configuration of the FFmpeg at `bin`; null when it won't run or isn't FFmpeg. */
export async function ffmpegVersion(req: NodeRequire, bin: string): Promise<FfmpegVersionInfo | null> {
  try {
    const r = await run(req, bin, ["-hide_banner", "-version"], 15000);
    return parseVersionOutput(r.stdout);
  } catch (_) {
    return null;
  }
}

/** True when `bin` sits inside the panel's own bin folder (bin/win, bin/mac or bin/mac/<arch>). Slashes are normalised; Windows compares without case. */
export function isBundled(bin: string, extDir: string | null, win: boolean): boolean {
  if (!extDir) return false;
  const norm = (s: string) => {
    const n = s.replace(/\\/g, "/").replace(/\/+$/, "");
    return win ? n.toLowerCase() : n;
  };
  const binDir = norm(extDirToPath(extDir, win) + "/bin");
  return norm(bin).startsWith(binDir + "/");
}

const HW_ENCODERS: Record<Codec, string[]> = {
  prores: ["prores_videotoolbox"],
  hevc: ["hevc_videotoolbox", "hevc_nvenc", "hevc_qsv", "hevc_amf"],
};
const PROBE_SIZES: Array<[number, number]> = [[8192, 4320], [5120, 2880], [4096, 4096], [4096, 2160], [3840, 2160], [1920, 1080]];

export type ReadFormat = (file: string) => Promise<{ bitDepth: number | null; chroma: string | null } | null>;

/**
 * Encode a fraction of a second of test picture through each hardware
 * encoder in each format it might be asked for, with software fallback
 * forbidden, and read each result back: only what comes out unchanged counts
 * (readBackMatches: hevc_nvenc turns 4:2:2 into 4:4:4 with exit 0). The pixel
 * format asked for is the one the conform asks for (hardwarePixFmt: y210le
 * for 4:2:2 on Quick Sync HEVC).
 * Each format that encoded is then decoded through the hardware decoder
 * (playback.ts) to learn whether this machine plays it back in hardware.
 * Only prores_ks is looked for in software here; HEVC falls back to libx265 (encoderFor).
 */
export async function probeHardware(req: NodeRequire, ffmpeg: string, readFormat: ReadFormat, tmpDir: string): Promise<ProbeResult> {
  const os = req("os");
  const path = req("path");
  const fs = req("fs");
  const platform = os.platform() === "darwin" ? "mac" : os.platform() === "win32" ? "win" : "other";
  const cpus = os.cpus();
  const machine = (cpus && cpus[0] && cpus[0].model) || os.platform();
  const list = await run(req, ffmpeg, ["-hide_banner", "-encoders"]);
  const has = (name: string) => new RegExp(`\\s${name}\\s`).test(list.stdout);
  const result: ProbeResult = { platform, machine, hardware: {}, software: {}, playback: {} };
  if (has("prores_ks")) result.software.prores = "prores_ks";
  fs.mkdirSync(tmpDir, { recursive: true });
  const decode1 = async (file: string): Promise<Playback> => {
    const args = decodeCheckArgs(platform, file);
    if (!args) return "unknown";
    const r = await run(req, ffmpeg, args, 30000);
    return readDecodeCheck(r.stderr, r.code, platform);
  };
  const enc1 = async (enc: string, codec: Codec, fmt: PictureFormat, w: number, h: number, onEncoded?: (file: string) => Promise<void>): Promise<boolean> => {
    const out = path.join(tmpDir, `probe-${enc}-${fmt}-${w}x${h}.mov`);
    try { fs.unlinkSync(out); } catch (_) {}
    const args = ["-hide_banner", "-nostdin", "-y", "-f", "lavfi", "-i", `testsrc2=size=${w}x${h}:rate=30:duration=0.2`,
      "-pix_fmt", hardwarePixFmt(enc, fmt), "-c:v", enc];
    if (enc.indexOf("videotoolbox") >= 0) args.push("-allow_sw", "0");
    if (codec === "hevc" && fmt === "10bit420") args.push("-profile:v", "main10");
    if (codec === "hevc" && (fmt === "10bit422" || fmt === "8bit422")) args.push("-profile:v", "rext");
    args.push(out);
    const r = await run(req, ffmpeg, args, 30000);
    if (r.code !== 0) return false;
    const ok = readBackMatches(codec, fmt, await readFormat(out));
    if (ok && onEncoded) await onEncoded(out);
    try { fs.unlinkSync(out); } catch (_) {}
    return ok;
  };
  for (const codec of ["prores", "hevc"] as Codec[]) {
    for (const enc of HW_ENCODERS[codec]) {
      if (!has(enc)) continue;
      const formats: PictureFormat[] = [];
      const playback: Partial<Record<PictureFormat, Playback>> = {};
      const tryFormats: PictureFormat[] = codec === "prores" ? ["10bit422"] : ["8bit420", "10bit420", "10bit422"];
      for (const f of tryFormats) {
        if (await enc1(enc, codec, f, 1920, 1080, async (file) => { playback[f] = await decode1(file); })) formats.push(f);
      }
      if (formats.length === 0) continue;
      result.playback![codec] = playback;
      let maxW = 1920;
      let maxH = 1080;
      for (const [w, h] of PROBE_SIZES) {
        if (await enc1(enc, codec, formats[0], w, h)) {
          maxW = w;
          maxH = h;
          break;
        }
      }
      // A square pass (4096 x 4096) means the limit is that on both sides.
      const caps: HardwareCaps = { encoder: enc, formats, maxWidth: Math.max(maxW, maxH), maxHeight: maxW === maxH ? maxH : Math.min(maxW, maxH) };
      result.hardware[codec] = caps;
      break;
    }
  }
  return result;
}

export interface RunHandle {
  done: Promise<{ ok: boolean; error: string | null }>;
  cancel(): void;
}

/**
 * A name in the output's folder that nothing else uses: FFmpeg writes there, and only that file is
 * ever deleted, so a failed or stopped run can't remove a file another writer (Media Encoder, a second
 * run) put at the output path meanwhile. It keeps the copy's own extension last (.mov, .mp4, .m4v or .mkv; .mov when
 * the output has none of those); the muxer is passed with `-f` anyway (ffmpegArgs), so it never rests on the name.
 */
export function privateName(output: string, tag: string): string {
  return withSuffix(output, ` .vfr-fixer-${tag}.partial`, ".mov");
}

/**
 * Run one conform. Progress comes from `-progress pipe:1`. FFmpeg writes a private file next to the
 * output, which becomes the output only if that path is still free when it finishes (moveIntoPlace
 * never replaces a file). A failed or cancelled run removes only its private file.
 */
export function runConform(req: NodeRequire, ffmpeg: string, job: EncodeJob, onProgress: (p: FfmpegProgress) => void): RunHandle {
  const cp = req("child_process");
  const fs = req("fs");
  const path = req("path");
  fs.mkdirSync(path.dirname(job.output), { recursive: true });
  if (fs.existsSync(job.output)) {
    return { done: Promise.resolve({ ok: false, error: "A file with that name was already there, so nothing was written." }), cancel() {} };
  }
  let n = 0;
  let temp = privateName(job.output, `${req("process").pid}-${Date.now()}`);
  while (fs.existsSync(temp)) temp = privateName(job.output, `${req("process").pid}-${Date.now()}-${++n}`);
  const child = cp.spawn(ffmpeg, ffmpegArgs({ ...job, output: temp }), { windowsHide: true });
  let progress: FfmpegProgress | undefined;
  let stderr = "";
  let cancelled = false;
  child.stdout.on("data", (d: any) => {
    progress = parseProgress(d.toString(), progress);
    onProgress(progress);
  });
  child.stderr.on("data", (d: any) => (stderr += d.toString()));
  const done = new Promise<{ ok: boolean; error: string | null }>((resolve) => {
    let settled = false;
    const finish = (r: { ok: boolean; error: string | null }) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    const fail = (msg: string) => {
      try { fs.unlinkSync(temp); } catch (_) {}
      finish({ ok: false, error: msg });
    };
    const taken = () => finish({ ok: false, error: `Another file appeared at ${shownPath(job.output)} while this one was encoding, so it was left alone. The new file is kept as ${shownPath(temp)}.` });
    child.on("error", (e: any) => fail(`FFmpeg didn't start: ${e && e.message ? e.message : e}`));
    child.on("close", (code: number) => {
      if (cancelled) return fail("Stopped.");
      if (code !== 0) return fail(ffmpegExitLine(code, stderr));
      const placed = moveIntoPlace(fs, temp, job.output);
      if (!placed.ok) {
        if (placed.taken) return taken();
        return fail(`The new file couldn't be moved into place: ${placed.error}`);
      }
      finish({ ok: true, error: null });
    });
  });
  return {
    done,
    cancel() {
      cancelled = true;
      try { child.kill(); } catch (_) {}
    },
  };
}

/**
 * Why an encode ended without a file: FFmpeg's own last line when it said something, else plain words with the exit
 * code after them. A killed FFmpeg ends with code 4294967295 on Windows (-1) or no code and a progress line.
 */
export function ffmpegExitLine(code: number | null, stderr: string): string {
  const last = lastLine(stderr);
  if (last && !/^(frame|size)=/.test(last) && !/^Press \[q\]/.test(last)) return last;
  return code === null ? "FFmpeg stopped before it finished." : `FFmpeg stopped before it finished (code ${code}).`;
}

function lastLine(s: string): string {
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : "";
}

/** Free bytes on the drive that holds `dir` (or its nearest existing parent). */
export async function freeBytes(req: NodeRequire, dir: string): Promise<number | null> {
  const fs = req("fs");
  const path = req("path");
  let d = dir;
  while (d && !fs.existsSync(d)) {
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  if (typeof fs.statfsSync === "function") {
    try {
      const s = fs.statfsSync(d);
      return Number(s.bavail) * Number(s.bsize);
    } catch (_) {}
  }
  const os = req("os");
  if (os.platform() === "win32") {
    const drive = d.substring(0, 1);
    const r = await run(req, "powershell", ["-NoProfile", "-Command", `(Get-PSDrive ${drive}).Free`]);
    const n = parseInt(r.stdout.trim(), 10);
    return isFinite(n) ? n : null;
  }
  const r = await run(req, "df", ["-k", d]);
  const cols = r.stdout.trim().split(/\n/).pop()!.split(/\s+/);
  const n = parseInt(cols[3], 10);
  return isFinite(n) ? n * 1024 : null;
}

/** Mac only: the AVFoundation tool that adds the source's iPhone metadata tracks. */
export function findAddMeta(req: NodeRequire, extDir: string | null = extensionDir()): string | null {
  if (req("os").platform() !== "darwin" || !extDir) return null;
  const p = req("path").join(extDirToPath(extDir, false), "bin", "mac", "vfr-addmeta");
  try {
    return req("fs").statSync(p).isFile() ? p : null;
  } catch (_) {
    return null;
  }
}

/**
 * Put the source's metadata tracks and file tags onto the conformed file. Writes `final` and always leaves `encoded`
 * alone: the caller removes it only after `final` has passed the check.
 */
export async function addMetadataTracks(req: NodeRequire, tool: string, encoded: string, source: string, final: string, track?: TrackChild): Promise<string | null> {
  const r = await run(req, tool, [encoded, source, final], 600000, track);
  if (r.code === 0 && /\bok\b/.test(r.stdout)) return null;
  return lastLine(r.stdout + "\n" + r.stderr) || "the metadata step failed";
}
