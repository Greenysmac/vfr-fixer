/**
 * The conform plan: one entry per media file, with its target rate, encoder,
 * output path and everything the user has to decide before the run, so the
 * run itself asks nothing. Plain data in, plain data out; the panel shows it.
 *
 *  ask where the media
 * goes (project folder by default, strong push to another drive, more so for
 * ProRes); flat folder or mirrored tree with collisions listed; the size
 * estimate against free space; HEVC in hardware where it keeps the file, else
 * libx265 at ultrafast (encoderFor), with a choice asked only where the codec
 * itself can't keep the file (HEVC above 12-bit): the run's codec with what it
 * loses, or leave it; unused clips conform in place, clips in use only when the
 * user says yes. Nothing is asked about 10-bit, color detail or frame size:
 * software makes what the hardware can't.
 */
import type { MediaDetails, ScanResult } from "../types";
import { targetRate, TargetRate } from "./rates";
import {
  Codec, Speed, ProbeResult, PictureFormat, pictureFormat, outputFormat, lossLine, keepsMore,
  CODEC_NAMES, bitsPerPixel, fileClass, runCodec, codecAvailability, estimateEncoder, encoderFor, HevcMode,
} from "./encode";
import { normalizePath, isWindowsPath } from "./results";
import { basename, stripExt, join, commonDir, relativeDir, dirname, sepOf, uncRoot } from "./paths";
import { outputContainer, withSuffix } from "./container";
import type { OutputContainer } from "./container";

/** How each clip is used in the project's sequences, from ExtendScript. */
export interface ClipUsage {
  nodeId: string;
  /** Track items in sequences that use this clip. */
  trackItems: number;
  speedChanged: boolean;
  inMulticam: boolean;
  inMerged: boolean;
  hasProxy: boolean;
}

/**
 * Where the new media goes:
 * - "mirror", the default: one CFR folder next to the highest folder the
 *   sources share, with their subfolders mirrored inside it.
 *   "VFR files RR/a.mp4" goes to "VFR files RR CFR/a CFR 30.mp4" (HEVC; ProRes makes a .mov). When that
 *   folder is a drive's top, /Users, a home folder or similar, nothing can be
 *   written beside it, so each file goes to the chosen folder if there is one,
 *   else a "CFR conform" folder next to it.
 * - "beside": a "CFR conform" folder inside each source folder, one per
 *   folder, next to the originals.
 * - "flat": one folder the user chooses; shared names get " (2)".
 */
export type Layout = "mirror" | "beside" | "flat";

export const BESIDE_FOLDER = "CFR conform";

export interface ConformSettings {
  /** The run's codec as chosen. Each file is made in hardware or software by encoderFor. */
  codec: Codec;
  /** The chosen folder; only the flat layout uses it. */
  destination: string;
  layout: Layout;
  /** The user's home folder: the mirror never writes next to it, only inside. */
  homeDir?: string;
  /** Conform files with clips already in sequences too. */
  includeInUse: boolean;
  /** How HEVC is made: "fast" (the default) or "smaller", every HEVC file by libx265. */
  hevcMode?: HevcMode;
}

/** The per-file answer: make the file in this codec, or leave it as it is. Kept per file, by choiceKey. */
export type FileChoice = Codec | "skip";

/** One way to make a file that needs a choice. */
export interface DecisionOption {
  codec: Codec;
  /** What this codec loses for this file ("10-bit 4:2:2 becomes 10-bit 4:2:0"), or null when it keeps everything. */
  loss: string | null;
  /** Estimated size of this file in this codec. */
  estimateBytes: number;
  /** The run's own codec ("Use HEVC anyway"). */
  isRunCodec: boolean;
}

export interface Decision {
  /** Why this file needs a choice. */
  reason: string;
  /** The run's codec, which can't keep this file. */
  runCodec: Codec;
  /** What the run's codec loses for this file. */
  runLoss: string | null;
  /**
   * The codecs to offer, in order: each other codec this machine can make that loses nothing for this file (ProRes 422
   * is also offered when it keeps more than the run's codec), then the run's codec with its loss.
   * "Leave this file as it is" is always possible too and is not listed.
   */
  options: DecisionOption[];
  /**
   * Files with the same key need the same question: same run codec, source format, options and losses. One answer
   * can be given to every file in a group; each file still keeps its own answer.
   */
  groupKey: string;
}

export interface FilePlan {
  source: string;
  name: string;
  projectId: string;
  clipIds: string[];
  details?: MediaDetails;
  /** null: the user must choose a rate before the run. */
  rate: TargetRate | null;
  inUse: boolean;
  usageNotes: string[];
  screenRecording: boolean;
  /** The codec this file is made in: the run's, or the one chosen for it. */
  codec: Codec;
  /** How it is encoded (encoderFor: the codec, the file and the probe). */
  speed: Speed;
  sourceFormat: PictureFormat;
  format: PictureFormat;
  output: string;
  estimateBytes: number;
  /** Set when the run's codec can't keep this file; it stays set after an answer, so the question can be shown again. */
  decision: Decision | null;
  /** The answer given for this file, or null. A file needs a choice when it has a decision and no choice (needsChoice). */
  choice: FileChoice | null;
  /** Set when the file won't be conformed, with the reason. */
  skip: string | null;
  /** The file has an alpha channel; it is never conformed. */
  alpha: boolean;
  /** FFmpeg couldn't check the file for an alpha channel; it is left alone by every path. */
  alphaUnchecked: boolean;
  /** Kinds of streams in the source that the conformed copy won't have (subtitles, captions, data tracks, attachments). */
  droppedStreams: string[];
  /**
   * Node IDs of project items on this file whose rows were not ticked. They stay on the original: the relink moves
   * only the other items (selection.ts). Empty or missing when every row of the file is ticked.
   */
  heldBack?: string[];
}

export const ALPHA_UNCHECKED_LINE = "Couldn't check it for an alpha channel, so it was left alone.";
/** A source that is gone by the time of the fix: FFmpeg's failed look at it is no alpha question. */
export const MISSING_LINE = "The original file wasn't found.";
/** A file the person chose to leave as it is. */
export const CHOSE_SKIP = "You chose to leave it as it is.";

/** The sources that were on disk at the scan (a stamp was read then) and whose stamp can't be read now: they're gone. */
export function missingSources(stamps: Readonly<Record<string, string | null>>, rows: ReadonlyArray<{ path?: string; mediaStamp?: string | null }>): Set<string> {
  const seen = new Set(rows.filter((r) => r.path && typeof r.mediaStamp === "string").map((r) => r.path!));
  return new Set(Object.keys(stamps).filter((k) => stamps[k] === null && seen.has(k)));
}

/** Screen recorders by name and by what wrote the file. */
const SCREEN_NAME = /screen ?recording|screenrecording|screen shot|bildschirmaufnahme|enregistrement de l.écran|grabación de pantalla|^obs[ _-]|loom|cleanshot|capture d.écran/i;
const SCREEN_APP = /obs|screenflow|camtasia|loom|snagit|cleanshot|quicktime player|bandicam|nvidia share|shadowplay|xbox game bar|screencast/i;

export function isScreenRecording(name: string, d?: MediaDetails | null): boolean {
  if (SCREEN_NAME.test(name)) return true;
  const app = `${(d && d.encodedApplication) || ""} ${(d && d.encodedLibrary) || ""}`;
  return SCREEN_APP.test(app) && !/apple quicktime$/i.test(app.trim());
}

/**
 * Estimated size of one file in one codec, from the bits-per-pixel figures in encode.ts for this machine's encoder
 * (`probe`) and the picture format written (`format`; without it, the source's format as the hardware would write
 * it). Screen recordings were not measured and use the same figures. Audio is counted as copied AAC.
 */
export function estimateBytes(codec: Codec, d: MediaDetails | undefined | null, rate: number, screen: boolean, probe: ProbeResult | null = null, format?: PictureFormat, mode: HevcMode = "fast"): number {
  const w = (d && d.width) || 1920;
  const h = (d && d.height) || 1080;
  const sec = (d && d.durationSec) || 0;
  const src = pictureFormat(d);
  const out = format || outputFormat(codec, src, probe, d, mode);
  const bpp = bitsPerPixel(codec, estimateEncoder(codec, probe, src, d, mode), out, screen, fileClass(d));
  const audio = ((d && d.audioTracks) || 0) * 0.32e6; // AAC, copied
  return Math.round(((bpp * w * h * rate + audio) * sec) / 8);
}

/** True when the file still waits for an answer. */
export function needsChoice(p: Pick<FilePlan, "decision" | "choice" | "skip">): boolean {
  return !p.skip && !!p.decision && !p.choice;
}

const OPTION_ORDER: Codec[] = ["hevc", "prores"];

/**
 * The question for a file the run's codec can't keep, or null when it keeps it. `run` is the run's codec after
 * runCodec; ProRes never needs one.
 */
export function decisionFor(run: Codec, src: PictureFormat, d: MediaDetails | undefined | null, probe: ProbeResult | null, rate: number, screen: boolean): Decision | null {
  if (run === "prores") return null;
  // Where the hardware can't keep a file, libx265 does, at any frame size, so only the codec's own limit (HEVC above
  // 12-bit) is asked about.
  const runOut = outputFormat(run, src, probe, d);
  const runLoss = lossLine(src, runOut);
  if (!runLoss) return null;
  // A 4:4:4 source loses half its colour detail in every format. The codec choice says so once (H10), so the run's
  // codec asks nothing for it unless ProRes 422 would keep more.
  // An 8-bit 4:4:4 file loses only colour detail, which ProRes 422 loses too.
  if (src === "444" && (!isTenBit(src, d) || !keepsMore(outputFormat("prores", src, probe), runOut))) return null;
  const options: DecisionOption[] = [];
  for (const c of OPTION_ORDER) {
    if (c === run || !codecAvailability(c, probe).available) continue;
    const out = outputFormat(c, src, probe, d);
    const loss = lossLine(src, out);
    const offer = loss === null || (c === "prores" && keepsMore(out, runOut));
    if (offer) options.push({ codec: c, loss, estimateBytes: estimateBytes(c, d, rate, screen, probe, out), isRunCodec: false });
  }
  options.push({ codec: run, loss: runLoss, estimateBytes: estimateBytes(run, d, rate, screen, probe, runOut), isRunCodec: true });
  const reason = `${CODEC_NAMES[run]} can't keep it: ${runLoss}.`;
  const groupKey = JSON.stringify([run, src, "", options.map((o) => [o.codec, o.loss])]);
  return { reason, runCodec: run, runLoss, options, groupKey };
}

/** The copy's file name: the source's name, " CFR" and the rate, in the copy's container (outputContainer: ProRes .mov, HEVC the source's). */
export function outputName(source: string, rate: TargetRate | null, codec: Codec): string {
  return `${stripExt(basename(source))} CFR ${rate ? rate.label : "?"}${outputContainer(source, codec).ext}`;
}

/**
 * The key a per-file choice (rate, encoder, skip) is kept under: the path and the file's stamp (size and
 * modification time). A file replaced at the same path has another stamp, so the old answer no longer applies.
 */
export function choiceKey(path: string, stamp: string | null): string {
  return JSON.stringify([path, stamp]);
}

/** The choices without those made for an earlier version of a file: a key whose path is in `stamps` with another stamp goes. Same object when nothing goes. */
export function pruneChoices<T>(choices: Record<string, T>, stamps: Readonly<Record<string, string | null>>): Record<string, T> {
  const keep: Record<string, T> = {};
  let dropped = false;
  for (const k of Object.keys(choices)) {
    let path: unknown;
    let stamp: unknown;
    try { [path, stamp] = JSON.parse(k); } catch { path = undefined; }
    if (typeof path === "string" && path in stamps && (stamps[path] ?? null) !== (stamp ?? null)) { dropped = true; continue; }
    keep[k] = choices[k];
  }
  return dropped ? keep : choices;
}

/** The source's bit depth: 8, 10, 12 or 16 (a 4:4:4 file by its details). */
export function sourceDepth(src: PictureFormat, d: MediaDetails | undefined | null): number {
  if (src === "444") return d && d.bitDepth ? (d.bitDepth > 12 ? 16 : d.bitDepth > 10 ? 12 : d.bitDepth > 8 ? 10 : 8) : 8;
  return src.indexOf("8bit") === 0 ? 8 : src.indexOf("16bit") === 0 ? 16 : src.indexOf("12bit") === 0 ? 12 : 10;
}

/** 10-bit or deeper. */
export function isTenBit(src: PictureFormat, d: MediaDetails | undefined | null): boolean {
  return sourceDepth(src, d) >= 10;
}

export interface PlanInput {
  results: ScanResult[];
  usage: ClipUsage[];
  settings: ConformSettings;
  probe: ProbeResult | null;
  /** Rates the user picked for files with no clear rate, by choiceKey (path and file stamp). */
  chosenRates?: Record<string, TargetRate>;
  /** Per-file answers from the decision step (a codec, or leave it), by choiceKey. */
  chosenOutputs?: Record<string, FileChoice>;
  /**
   * Each source's stamp (size and modification time) now. Choices are looked up by path and this stamp, so a file
   * replaced since the choice was made is asked about again. Without it, choices are looked up by path alone.
   */
  stamps?: Readonly<Record<string, string | null>>;
  /** Source paths that have an alpha channel. They are never conformed. */
  alphaSources?: ReadonlySet<string>;
  /** Source paths FFmpeg couldn't check for alpha. They are left alone, whatever the codec or path. */
  alphaUnchecked?: ReadonlySet<string>;
  /** Source paths no longer on disk (no stamp could be read). They are left alone, and said so in plain words. */
  missing?: ReadonlySet<string>;
  /** Kinds of streams the conform drops, by source path (from the FFmpeg probe). */
  droppedStreams?: Readonly<Record<string, string[]>>;
  /**
   * Why a source's sound can't be carried (see audioProblem), by source path. Those files are left alone. The answer
   * depends on the copy's container, which depends on the codec each file is made in, so it can be given as a function
   * of the container (outputContainer(source, codec)); a plain line applies whatever the container.
   */
  audioProblems?: Readonly<Record<string, string | null | ((container: OutputContainer) => string | null)>>;
  /** Each source's video stream r_frame_rate from the FFmpeg probe, by source path; it decides the 50 fps class (fileClass). */
  streamRates?: Readonly<Record<string, number | null | undefined>>;
  /** Unticked rows' node IDs on files that are being fixed, by normalizePath (heldBackByPath). `results` holds only ticked rows. */
  heldBack?: Readonly<Record<string, string[]>>;
}

/** Why a file is left alone when its clips are in sequences and "Also conform the files whose clips are already in sequences" is off. */
export const IN_SEQUENCES_SKIP = "Its clips are already used in a sequence, and fixing those is turned off.";

/** The audioProblems line for a source made in `codec`, in that copy's container; null when there is none. */
function soundProblem(problems: PlanInput["audioProblems"], source: string, codec: Codec): string | null {
  const p = problems ? problems[source] : null;
  return typeof p === "function" ? p(outputContainer(source, codec)) : p || null;
}

export function buildPlan(input: PlanInput): FilePlan[] {
  const { results, usage, settings, probe } = input;
  const byNode = new Map(usage.map((u) => [u.nodeId, u]));
  // Grouped by the key relinking and the record use, so two spellings of one file (C:\\Media\\A.mp4 and c:/media/a.mp4)
  // are one encode. The first spelling seen is the source.
  const groups = new Map<string, ScanResult[]>();
  for (const r of results) {
    const k = normalizePath(r.path);
    const g = groups.get(k) || [];
    g.push(r);
    groups.set(k, g);
  }
  const keyOf = (source: string) => (input.stamps ? choiceKey(source, input.stamps[source] ?? null) : source);
  const outDir = outputDirs(Array.from(groups.values()).map((g) => g[0].path), settings);
  const plans: FilePlan[] = [];
  for (const clips of groups.values()) {
    const first = clips[0];
    const source = first.path;
    const sr = input.streamRates ? input.streamRates[source] : undefined;
    const d = first.media && typeof sr === "number" ? { ...first.media, streamFrameRate: sr } : first.media;
    const rate = (input.chosenRates && input.chosenRates[keyOf(source)]) || targetRate(d);
    const uses = clips.map((c) => byNode.get(c.id)).filter(Boolean) as ClipUsage[];
    const inUse = uses.some((u) => u.trackItems > 0 || u.inMulticam || u.inMerged);
    const notes: string[] = [];
    if (uses.some((u) => u.speedChanged)) notes.push("used with a speed change");
    if (uses.some((u) => u.inMulticam)) notes.push("in a multicam source");
    if (uses.some((u) => u.inMerged)) notes.push("in a merged clip");
    if (uses.some((u) => u.hasProxy)) notes.push("has a proxy attached");
    const screen = isScreenRecording(basename(source), d);
    const src = pictureFormat(d);
    const rateNum = rate ? rate.rate : (d && d.frameRateMax) || 30;
    // No hardware encoder on this machine for the chosen codec: the file becomes ProRes 422 (runCodecNote says why, once).
    const run = runCodec(settings.codec, probe);
    const gone = !!(input.missing && input.missing.has(source));
    const alpha = !gone && !!(input.alphaSources && input.alphaSources.has(source));
    const unchecked = !gone && !alpha && !!(input.alphaUnchecked && input.alphaUnchecked.has(source));
    // Screen recordings take the hardware path like any other file. A 10-bit or deeper file is made as HEVC at its
    // depth whatever this machine plays: nothing is asked about it.
    const decision = gone || alpha || unchecked ? null : decisionFor(run, src, d, probe, rateNum, screen);
    const chosen = input.chosenOutputs && input.chosenOutputs[keyOf(source)];
    let choice: FileChoice | null = null;
    let codec: Codec = run;
    if (chosen === "skip") choice = "skip";
    else if (chosen && decision && decision.options.some((o) => o.codec === chosen)) {
      choice = chosen;
      codec = chosen;
    }
    const mode: HevcMode = settings.hevcMode === "smaller" ? "smaller" : "fast";
    const enc = encoderFor(codec, src, d, probe, mode);
    const speed = enc.speed;
    const format = enc.format;
    let skip: string | null = null;
    if (gone) skip = MISSING_LINE;
    else if (alpha) skip = "It has see-through areas (an alpha channel) the new file would lose, so it's left as it is.";
    else if (unchecked) skip = ALPHA_UNCHECKED_LINE;
    else if (soundProblem(input.audioProblems, source, codec)) skip = soundProblem(input.audioProblems, source, codec);
    else if (choice === "skip") skip = CHOSE_SKIP;
    else if (inUse && !settings.includeInUse) skip = IN_SEQUENCES_SKIP;
    const dir = outDir(source);
    plans.push({
      source,
      name: first.name,
      projectId: first.projectId,
      clipIds: clips.map((c) => c.id),
      details: d,
      rate,
      inUse,
      usageNotes: notes,
      screenRecording: screen,
      codec,
      speed,
      sourceFormat: src,
      format,
      output: join(dir, outputName(source, rate, codec)),
      estimateBytes: estimateBytes(codec, d, rateNum, screen, probe, format, mode),
      decision,
      choice,
      skip,
      alpha,
      alphaUnchecked: unchecked,
      droppedStreams: (input.droppedStreams && input.droppedStreams[source]) || [],
      ...(input.heldBack && input.heldBack[normalizePath(source)] && input.heldBack[normalizePath(source)].length > 0 ? { heldBack: input.heldBack[normalizePath(source)].slice() } : {}),
    });
  }
  return plans;
}

/** Output names two or more files share in a flat folder (case-insensitive). */
export function collisions(plans: FilePlan[]): Array<{ output: string; sources: string[] }> {
  const by = new Map<string, FilePlan[]>();
  for (const p of plans) {
    if (p.skip) continue;
    const k = p.output.toLowerCase();
    by.set(k, [...(by.get(k) || []), p]);
  }
  return Array.from(by.values())
    .filter((g) => g.length > 1)
    .map((g) => ({ output: g[0].output, sources: g.map((p) => p.source) }));
}

/** Give every output a free name: collisions and files already on disk get " (2)", " (3)" before the extension. Never overwrites. */
export function uniqueOutputs(plans: FilePlan[], exists: (p: string) => boolean): FilePlan[] {
  const taken = new Set<string>();
  return plans.map((p) => {
    if (p.skip) return p;
    let out = p.output;
    let n = 2;
    while (taken.has(out.toLowerCase()) || exists(out)) {
      out = withSuffix(p.output, ` (${n})`);
      n++;
    }
    taken.add(out.toLowerCase());
    return { ...p, output: out };
  });
}

/** Which drive a path is on: "/Volumes/Name", "C:", or "/" for the start-up drive. */
export function volumeOf(p: string): string {
  const m = p.match(/^\/Volumes\/[^/]+/);
  if (m) return m[0];
  const share = uncRoot(p);
  if (share) return share.toLowerCase();
  const w = p.match(/^([A-Za-z]):/);
  if (w) return w[1].toUpperCase() + ":";
  return "/";
}

/** `p` without trailing separators: both kinds on Windows paths, only "/" elsewhere (a backslash can end a Mac folder name). */
function trimTail(p: string): string {
  return p.replace(isWindowsPath(p) ? /[\\/]+$/ : /\/+$/, "");
}

/**
 * Is `root` a folder an ordinary user can't write beside: a filesystem or drive root, a network share's top, the
 * /Users or /Volumes folder, a folder one level under those (a volume's top, a home folder), or the home folder?
 */
export function isUnwritableRoot(root: string, homeDir?: string): boolean {
  const clean = trimTail(root);
  return clean === "" ||
    /^\/(Users|Volumes)(\/[^/]+)?$/i.test(clean) ||
    /^[A-Za-z]:([\\/]Users([\\/][^\\/]+)?)?$/i.test(clean) ||
    uncRoot(clean) === clean ||
    (!!homeDir && clean.toLowerCase() === trimTail(homeDir).toLowerCase());
}

/**
 * The mirror's top folder for sources that share `root`: "<root> CFR" next to it. Null when nothing can be written
 * beside `root` (see isUnwritableRoot); the files then go to a folder next to each source, or the user's chosen folder.
 */
export function mirrorRoot(root: string, homeDir?: string): string | null {
  if (isUnwritableRoot(root, homeDir)) return null;
  const clean = trimTail(root);
  const parent = trimTail(dirname(clean));
  return parent + sepOf(clean) + basename(clean) + " CFR";
}

/** Where a file goes when the mirror has no folder to write beside: the user's chosen folder if there is one, else next to the source. */
function fallbackDir(source: string, settings: Pick<ConformSettings, "destination">): string {
  return settings.destination ? settings.destination : join(dirname(source), BESIDE_FOLDER);
}

/** For each source, the folder its CFR copy goes in, by the layout. */
export function outputDirs(sources: string[], settings: Pick<ConformSettings, "layout" | "destination" | "homeDir">): (source: string) => string {
  if (settings.layout === "flat") return () => settings.destination;
  if (settings.layout === "beside") return (source) => join(dirname(source), BESIDE_FOLDER);
  // Mirror: per drive, so sources on two drives don't meet at "/".
  const roots = new Map<string, string>();
  const byVolume = new Map<string, string[]>();
  for (const s of sources) byVolume.set(volumeOf(s), [...(byVolume.get(volumeOf(s)) || []), s]);
  for (const [v, list] of byVolume) roots.set(v, commonDir(list));
  return (source) => {
    const root = roots.get(volumeOf(source)) || dirname(source);
    const top = mirrorRoot(root, settings.homeDir);
    return top === null ? fallbackDir(source, settings) : join(top, relativeDir(root, source));
  };
}

/** The top folders the new media goes into, for the panel's line ("" for the flat layout's unchosen folder). */
export function outputRoots(sources: string[], settings: Pick<ConformSettings, "layout" | "destination" | "homeDir">): string[] {
  if (settings.layout === "flat") return [settings.destination];
  if (settings.layout === "beside") return Array.from(new Set(sources.map((s) => join(dirname(s), BESIDE_FOLDER))));
  const byVolume = new Map<string, string[]>();
  for (const s of sources) byVolume.set(volumeOf(s), [...(byVolume.get(volumeOf(s)) || []), s]);
  const out: string[] = [];
  for (const list of byVolume.values()) {
    const top = mirrorRoot(commonDir(list), settings.homeDir);
    if (top !== null) out.push(top);
    else for (const s of list) out.push(fallbackDir(s, settings));
  }
  return Array.from(new Set(out));
}

/** The same files planned under each codec, for the codec choice's sizes and notes. HEVC is made the settings' way. */
export function plansByCodec(input: PlanInput): Record<Codec, FilePlan[]> {
  const under = (codec: Codec) => buildPlan({ ...input, settings: { ...input.settings, codec } });
  return { prores: under("prores"), hevc: under("hevc") };
}

/** The same files planned as HEVC made each way, for the How HEVC is made choice. */
export function hevcWays(input: PlanInput): Record<HevcMode, FilePlan[]> {
  const way = (hevcMode: HevcMode) => buildPlan({ ...input, settings: { ...input.settings, codec: "hevc", hevcMode } });
  return { fast: way("fast"), smaller: way("smaller") };
}

export function totalBytes(plans: FilePlan[]): number {
  return plans.filter((p) => !p.skip).reduce((n, p) => n + p.estimateBytes, 0);
}
