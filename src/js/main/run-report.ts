/**
 * What a finished fix reports, for the Done screen and the saved summary: how many clips were fixed, partly fixed,
 * failed and left; where the new files went; how the project is linked; how long it took; the real size of the new
 * files on disk; and what the finished card already says (files that may stutter, metadata not added, tags removed).
 * It sits beside FinishedCard (guide.ts), which stays as it is.
 *
 * buildRunReport is pure: the panel passes the run's outcome, its plans and fs stat. doneFacts gives the Done screen's
 * facts in order: New media, Project, Took, Quality, Left alone, then anything else.
 */
import type { Codec, HevcMode } from "../../shared/conform/encode";
import type { FilePlan, Layout } from "../../shared/conform/plan";
import { IN_SEQUENCES_SKIP, CHOSE_SKIP, MISSING_LINE } from "../../shared/conform/plan";
import { NO_CLIP_LINE, isFinishedRow } from "../../shared/conform/finished";
import { NO_CHOSEN_CLIP_LINE, STOPPED_BEFORE_LINE } from "./conform-run";
import type { ProjectMode } from "../../shared/conform/project";
import { gb } from "../../shared/conform/warnings";
import { shownPath } from "../../shared/conform/results";
import { normalizePath } from "../../shared/conform/results";
import { clockTime } from "./conform-lines";
import { projectName } from "./guide";
import { mirrorPlaceLine } from "./fix-choices";

export type FileResult = "fixed" | "partly fixed" | "failed" | "left alone" | "made, not relinked";

/** One media file of the run: the summary's block per clip. */
export interface ReportFile {
  /** The clip's name in the project (the first clip on the file). */
  name: string;
  /** Every clip on this file that was ticked (names, as the scan listed them). */
  clips: string[];
  source: string;
  /** The new file's path when one was made and kept, else null. */
  output: string | null;
  /** The frame rate before, as MediaInfo read it ("29.938 (VFR, 18.4 to 30)"), or null. */
  rateBefore: string | null;
  /** The constant rate it was made at ("30"), or null when it wasn't made. */
  rateAfter: string | null;
  /** The format it was made in, or null when it wasn't made. */
  codec: Codec | null;
  result: FileResult;
  /** Why it was left or failed, or what else happened to it, in the run's words; "" when nothing more. */
  why: string;
}

export interface RunReport {
  panelVersion: string;
  /** The project that was scanned and fixed from. */
  projectPath: string;
  /** The project open after the run: the copy (duplicate), or the same project (in place). */
  openProjectPath: string;
  mode: ProjectMode;
  /** In place: the backup saved first. Duplicate: null (the original itself is unchanged). */
  backupPath: string | null;
  startedAt: string;
  endedAt: string;
  codec: Codec;
  hevcMode: HevcMode;
  layout: Layout;
  /** The chosen folder (the flat layout), else "". */
  folder: string;
  /** The top folders the new files went into, to show them. */
  folders: string[];
  /** Counts of media files. */
  fixed: number;
  partly: number;
  failed: number;
  left: number;
  /** Clips that were not ticked, so they were left as they are on purpose. */
  unticked: number;
  /** Clips that already played a fixed copy from an earlier run, which this run didn't touch. */
  fixedBefore?: number;
  /** How many new files are on disk from this run, and their real size from fs stat (null when none could be read). */
  newFiles: number;
  newBytes: number | null;
  /** Clips now playing new files. */
  clipsFixed: number;
  mayStutter: string[];
  noMetadata: string[];
  tagsRemoved: number;
  stopTooLate: boolean;
  files: ReportFile[];
  /** The run never reached the project step, so the project is as it was (every file failed before it). */
  projectUnchanged?: boolean;
}

export interface RunReportInput {
  panelVersion: string;
  projectPath: string;
  mode: ProjectMode;
  /** From runConformJob's outcome. */
  outcome: { statuses: Array<{ source: string; name: string; state: string; detail: string; partial?: boolean; relinkedIds?: string[] }>; relinkedProjectPath: string | null; backup: string | null; stopTooLate?: boolean; tagsRemoved?: number };
  /** The plans the run was given. */
  plans: FilePlan[];
  /** Every scanned row of this project, ticked or not, for clip names and the unticked count. */
  rows: Array<{ id: string; name: string; path: string; selected: boolean; frameRate?: string | null; reason?: string }>;
  startedAt: Date;
  endedAt: Date;
  codec: Codec;
  hevcMode: HevcMode;
  layout: Layout;
  folder: string;
  folders: string[];
  mayStutter: string[];
  noMetadata: string[];
  /** A file's size on disk, or null (quality-choice.ts statSize). */
  sizeOf: (path: string) => number | null;
  /** True only when the outcome proves the project wasn't touched (the run stopped before the project step). */
  projectUnchanged?: boolean;
  /** Clips of this project that already played a fixed copy from an earlier run, and that this run didn't touch (fixedBeforeRun). */
  fixedBefore?: number;
}

/**
 * Why a file can be left alone without anything going wrong: the person chose it, clips in sequences are set to be left,
 * no chosen clip uses the file any more, or Stop came first. Any other reason (a file that is gone, say) didn't go as planned.
 */
const LEFT_AS_CHOSEN = [CHOSE_SKIP, IN_SEQUENCES_SKIP, NO_CLIP_LINE, NO_CHOSEN_CLIP_LINE, STOPPED_BEFORE_LINE];

/** A file left alone for a reason the person didn't choose. */
export function leftUnplanned(s: { state: string; detail?: string }): boolean {
  return s.state === "skipped" && LEFT_AS_CHOSEN.indexOf(s.detail || "") < 0;
}

/**
 * What Done lists under Didn't go as planned, and its next step: `retry` holds the sources a second try could fix (files
 * that failed), and `scanAgain` is true when nothing can be tried again but something was left for a reason the person
 * didn't choose (a file that is gone): the next step is a new scan.
 */
export function doneProblems(statuses: Array<{ source: string; name: string; state: string; detail: string; partial?: boolean }>): { problems: Array<{ name: string; line: string }>; retry: string[]; scanAgain: boolean } {
  const problems: Array<{ name: string; line: string }> = [];
  const retry: string[] = [];
  let unplanned = 0;
  for (const s of statuses) {
    if (s.state === "failed" && s.detail !== "Stopped.") {
      problems.push({ name: s.name, line: `Failed: ${s.detail.replace(/[.\s]+$/, "")}.` });
      // A file that is gone can't be made by trying again.
      if (s.detail !== MISSING_LINE) retry.push(s.source); else unplanned++;
    } else if (s.state === "relinked" && s.partial) {
      problems.push({ name: s.name, line: `Partly fixed. ${s.detail || "Some of its clips still play the original."}` });
    } else if (leftUnplanned(s)) {
      unplanned++;
      problems.push({ name: s.name, line: `Left alone. ${s.detail}` });
    }
  }
  return { problems, retry, scanAgain: retry.length === 0 && unplanned > 0 };
}

/**
 * How many clips of the project already play a fixed copy from an earlier run (`keys`, the panel's finished keys, which
 * follow the rows to a copy Premiere opened) and were not part of this run. The run's own statuses replace the list's
 * states, so without this count a second run without a scan between forgot them. A put-back clears the keys.
 */
export function fixedBeforeRun(results: Array<{ projectId: string; path?: string | null; id: string }>, projectId: string, keys: ReadonlySet<string>, statuses: Array<{ source: string }>): number {
  const inRun = new Set(statuses.map((s) => normalizePath(s.source)));
  return results.filter((r) => r.projectId === projectId && !!r.path && !inRun.has(normalizePath(r.path)) && isFinishedRow(keys, r)).length;
}

function resultOf(s: { state: string; partial?: boolean }): FileResult {
  if (s.state === "relinked") return s.partial ? "partly fixed" : "fixed";
  if (s.state === "failed") return "failed";
  if (s.state === "converted") return "made, not relinked";
  return "left alone";
}

function rateBefore(row: { frameRate?: string | null; reason?: string } | undefined, plan: FilePlan | undefined): string | null {
  const d = plan && plan.details;
  const avg = row && row.frameRate ? row.frameRate : d && d.frameRate ? String(d.frameRate) : null;
  if (!avg) return null;
  const lo = d && d.frameRateMin;
  const hi = d && d.frameRateMax;
  return lo && hi && lo !== hi ? `${avg} on average, varying from ${lo} to ${hi}` : `${avg}, varying`;
}

export function buildRunReport(i: RunReportInput): RunReport {
  const planOf = new Map(i.plans.map((p) => [p.source, p] as const));
  const rowsByPath = new Map<string, typeof i.rows>();
  for (const r of i.rows) {
    const k = normalizePath(r.path);
    rowsByPath.set(k, [...(rowsByPath.get(k) || []), r]);
  }
  let newFiles = 0;
  let newBytes = 0;
  let sized = 0;
  let clipsFixed = 0;
  const files: ReportFile[] = i.outcome.statuses.map((s) => {
    const plan = planOf.get(s.source);
    const ticked = (rowsByPath.get(normalizePath(s.source)) || []).filter((r) => r.selected);
    const result = resultOf(s);
    // A new file counts when it is on disk now: relinked, made and kept, or kept after a failed relink.
    const made = !!plan && !plan.skip && result !== "left alone" ? plan.output : null;
    const size = made ? i.sizeOf(made) : null;
    const kept = made && size !== null ? made : null;
    if (kept) { newFiles++; newBytes += size!; sized++; }
    if (result === "fixed" || result === "partly fixed") clipsFixed += s.relinkedIds && s.relinkedIds.length ? s.relinkedIds.length : ticked.length || 1;
    return {
      name: s.name,
      clips: ticked.map((r) => r.name),
      source: s.source,
      output: kept,
      rateBefore: rateBefore(ticked[0], plan),
      rateAfter: kept && plan && plan.rate ? plan.rate.label : null,
      codec: kept && plan ? plan.codec : null,
      result,
      why: s.detail || "",
    };
  });
  const count = (r: FileResult) => files.filter((f) => f.result === r).length;
  return {
    panelVersion: i.panelVersion,
    projectPath: i.projectPath,
    openProjectPath: i.outcome.relinkedProjectPath || i.projectPath,
    ...(i.projectUnchanged ? { projectUnchanged: true } : {}),
    mode: i.mode,
    backupPath: i.mode === "in-place" ? i.outcome.backup : null,
    startedAt: i.startedAt.toISOString(),
    endedAt: i.endedAt.toISOString(),
    codec: i.codec,
    hevcMode: i.hevcMode,
    layout: i.layout,
    folder: i.layout === "flat" ? i.folder : "",
    folders: i.folders.filter(Boolean),
    fixed: count("fixed"),
    partly: count("partly fixed"),
    failed: count("failed"),
    left: count("left alone") + count("made, not relinked"),
    unticked: i.rows.filter((r) => !r.selected).length,
    fixedBefore: i.fixedBefore || 0,
    newFiles,
    newBytes: sized > 0 ? newBytes : null,
    clipsFixed,
    mayStutter: i.mayStutter,
    noMetadata: i.noMetadata,
    tagsRemoved: i.outcome.tagsRemoved || 0,
    stopTooLate: !!i.outcome.stopTooLate,
    files,
  };
}

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "2 min 41 s", "41 s", "1 h 5 min". */
export function tookWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/**
 * "2 min 41 s, from 1:29 to 1:32 pm." The am or pm is said once when both times share it. Within one minute on the
 * clock: "10 s, finished at 4:20 pm."
 */
export function tookLine(startedAt: Date, endedAt: Date): string {
  const a = clockTime(startedAt);
  const b = clockTime(endedAt);
  if (a === b) return `${tookWords(endedAt.getTime() - startedAt.getTime())}, finished at ${b}.`;
  const same = a.slice(-2) === b.slice(-2);
  return `${tookWords(endedAt.getTime() - startedAt.getTime())}, from ${same ? a.slice(0, -3) : a} to ${b}.`;
}

/** Where the new files are, said so a person finds them ("next to the original files, in a new folder, Trip CFR, beside the Trip folder"). */
export function whereLine(r: Pick<RunReport, "layout" | "folder" | "folders">): string {
  if (r.layout === "flat") return r.folder ? `in ${shownPath(r.folder)}` : "in the folder you chose";
  if (r.layout === "beside") return "in a folder called CFR conform inside each original folder";
  const line = mirrorPlaceLine(r.folders);
  return line ? `next to the original files, ${line.charAt(0).toLowerCase()}${line.slice(1).replace(/\.$/, "")}` : "next to the original files";
}

export const QUALITY_NAMES: Record<Codec, string> = { hevc: "Small files (HEVC)", prores: "Editing files (ProRes 422)" };

export interface DoneFact {
  label: string;
  text: string;
  /** Folders or files this fact can show in Finder or Explorer. */
  reveal?: string[];
}

export interface DoneView {
  /** "4 clips fixed", "11 of 13 clips fixed.", "No clips fixed.". */
  heading: string;
  isError: boolean;
  /** Every file fixed: the heading gets the green check. */
  clean: boolean;
  facts: DoneFact[];
}

/**
 * The Done screen: a heading and the facts in order. `steadyClips` is how many clips the scan found
 * already steady (not VFR), when the screen knows it.
 */
/**
 * `listed`: the card shows failed and partly fixed files under Didn't go as planned, so Also leaves them out.
 */
export function doneFacts(r: RunReport, steadyClips = 0, listed = false): DoneView {
  // A clean run says "4 clips fixed"; one with failures or partly fixed files says how many of how
  // many, with no check mark.
  const tried = r.files.filter((f) => f.result !== "left alone").reduce((t, f) => t + Math.max(1, f.clips.length), 0);
  const clean = r.clipsFixed > 0 && r.failed === 0 && r.partly === 0;
  const heading = clean
    ? `${n(r.clipsFixed, "clip", "clips")} fixed`
    : r.clipsFixed === 0 ? "No clips fixed." : `${r.clipsFixed} of ${Math.max(tried, r.clipsFixed)} clips fixed.`;
  const facts: DoneFact[] = [];
  const size = r.newBytes !== null ? `, ${gb(r.newBytes)},` : "";
  facts.push(r.newFiles > 0
    ? { label: "New media", text: `VFR Fixer put ${n(r.newFiles, "new file", "new files")}${size} ${whereLine(r)}.`, reveal: r.folders.length ? r.folders : undefined }
    : { label: "New media", text: "No new files were made." });
  const name = projectName(r.projectPath);
  const open = projectName(r.openProjectPath);
  const anyLinked = r.fixed + r.partly > 0;
  if (r.projectUnchanged) {
    facts.push({ label: "Project", text: `Nothing in ${name} changed.` });
  } else if (r.mode === "duplicate") {
    facts.push({ label: "Project", text: anyLinked
      ? `Premiere opened ${open}, which plays the new files. ${name} is unchanged.`
      : `Premiere opened ${open}, but none of its clips play new files. ${name} is unchanged.` });
  } else {
    const backup = r.backupPath ? ` A backup, ${projectName(r.backupPath)}, keeps it as it was.` : "";
    facts.push({ label: "Project", text: anyLinked ? `${name} now plays the new files and is saved.${backup}` : `No clip in ${name} plays a new file.${backup}` });
  }
  facts.push({ label: "Took", text: tookLine(new Date(r.startedAt), new Date(r.endedAt)) });
  const other = r.files.filter((f) => f.codec && f.codec !== r.codec);
  let quality = `${QUALITY_NAMES[r.codec]}.`;
  if (other.length) quality += ` ${n(other.length, "file was", "files were")} made as ${QUALITY_NAMES[other[0].codec!]}, as you chose.`;
  if (r.mayStutter.length) quality += ` ${r.mayStutter.join(", ")} may stutter on this computer.`;
  facts.push({ label: "Quality", text: quality });
  const leftBits = ["Your original files"];
  if (r.unticked) leftBits.push(`${n(r.unticked, "clip", "clips")} you unticked`);
  if (r.fixedBefore) leftBits.push(r.fixedBefore === 1 ? "1 clip that already plays a fixed copy" : `${r.fixedBefore} clips that already play fixed copies`);
  const seqFiles = r.files.filter((f) => f.result === "left alone" && f.why === IN_SEQUENCES_SKIP);
  const asSet = seqFiles.length;
  const seqClips = seqFiles.reduce((k, f) => k + Math.max(1, f.clips.length), 0);
  const leftOther = r.left - asSet;
  // Counted in clips, as the rest of the line is.
  if (asSet) leftBits.push(seqClips === 1 ? "1 clip already used in a sequence" : `${seqClips} clips already used in sequences`);
  if (leftOther > 0) leftBits.push(`${n(leftOther, "file", "files")} that couldn't be fixed this time (see the list)`);
  if (steadyClips) leftBits.push(`${n(steadyClips, "clip", "clips")} that ${steadyClips === 1 ? "was" : "were"} already steady`);
  const leftText = leftBits.length === 1 ? leftBits[0] : `${leftBits.slice(0, -1).join(", ")}${leftBits.length > 2 ? "," : ""} and ${leftBits[leftBits.length - 1]}`;
  facts.push({ label: "Left alone", text: `${leftText}.` });
  const notes: string[] = [];
  if (r.failed && !listed) notes.push(`${n(r.failed, "file", "files")} failed; the list says why.`);
  if (r.partly && !listed) notes.push(`${n(r.partly, "file is", "files are")} only partly fixed: some ${r.partly === 1 ? "of its clips still play" : "of their clips still play"} the original.`);
  if (r.noMetadata.length) notes.push(`The iPhone metadata couldn't be added to ${r.noMetadata.join(", ")}.`);
  if (r.tagsRemoved) notes.push(`The [VFR] mark was taken off ${n(r.tagsRemoved, "clip", "clips")}.`);
  if (r.stopTooLate) notes.push("Stop came after the project had started changing, so the fix went on to the end.");
  if (notes.length) facts.push({ label: "Also", text: notes.join(" ") });
  const unplanned = r.files.some((f) => f.result === "left alone" && leftUnplanned({ state: "skipped", detail: f.why }));
  return { heading, isError: r.clipsFixed === 0 && (r.failed > 0 || unplanned), clean, facts };
}
