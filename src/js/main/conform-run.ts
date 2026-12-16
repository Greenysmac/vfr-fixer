/**
 * One conform run, start to finish, with every outside step passed in so it
 * can be tested without Premiere or FFmpeg:
 *
 * 1. Encode each file (one at a time), read it back with MediaInfo and check
 *    it (verify.ts); on the Mac, add the iPhone metadata tracks when the
 *    source has them. A file that fails stays on its original media.
 * 2. Only when at least one file passed: the project step. In place: save,
 *    then a forced backup copy "<name>_link to original VFR". Duplicate:
 *    save as "<name>_linked to CFR media", which Premiere opens in place of
 *    the original, so the original file stays as it was last saved.
 * 3. Relink every clip of every passed file, subclips included, and save.
 * 4. A record next to the project of every old and new path, so the
 *    originals can be put back.
 */
import type { MediaDetails } from "../../shared/types";
import type { FilePlan } from "../../shared/conform/plan";
import type { ProjectMode } from "../../shared/conform/project";
import { backupPath, duplicatePath } from "../../shared/conform/project";
import { basename, dirname } from "../../shared/conform/paths";
import { nowInUseSources, NOW_USED_LINE } from "../../shared/conform/usage";
import type { ClipUsage } from "../../shared/conform/plan";
import { verifyOutput, startShifts, metadataShifts } from "../../shared/conform/verify";
import { samePath, shownPath } from "../../shared/conform/results";
import { addRun, recordPath, recordFiles, hasRecord, readRecordFiles, readRecord, putBackPairs, outstandingClipIds, outstandingTags, tagLabelsFromRecord, pathWideAllowed, markPutBack, damagedAsidePath, DAMAGED_RECORD_LINE, UNREADABLE_RECORD_LINE } from "../../shared/conform/record";
import type { RemovedTag, RecordRead } from "../../shared/conform/record";
import { NO_CLIP_LINE } from "../../shared/conform/finished";
import { privateName } from "../lib/ffmpeg";
import { withSuffix, keepsIphoneMetadata } from "../../shared/conform/container";
import type { PlaceResult } from "../lib/place";

/**
 * How long the look at the project after a failed relink may take. Premiere runs
 * scripts one at a time, so this call waits for the slow relink to finish first.
 */
export const AFTER_RELINK_TIMEOUT_MS = 30 * 60 * 1000;

/** What the line says when the original file was replaced or edited while its copy was being made. */
export const SOURCE_CHANGED_LINE = "The original changed while it was being fixed, so this file was not relinked.";

/** What the line says when a new file that passed its check was removed or changed before the relink. */
/** A file whose use in a sequence couldn't be looked at right before the relink: it stays on its original. */
export const USAGE_UNCHECKED_LINE = "Couldn't check whether this file went into a sequence just before the relink, so it was left on the original.";
export const OUTPUT_CHANGED_LINE = "The new file was removed or changed after it was checked, so this file was not relinked.";

const STOPPED_LINE = "Stopped before the project was changed. The new file is kept:";

/** How a file's detail starts when its iPhone metadata tracks couldn't be added; the finished card looks for it. */
export const NO_METADATA_LEAD = "The iPhone metadata tracks couldn't be added";

export type FileState = "waiting" | "converting" | "checking" | "adding metadata" | "converted" | "relinked" | "failed" | "skipped";

export interface FileStatus {
  source: string;
  name: string;
  state: FileState;
  fraction: number;
  detail: string;
  /** Relinked, but some clips of the file are still on the original: the file isn't finished. */
  partial?: boolean;
  /** Clips of this file that were not ticked; they stay on the original on purpose (node IDs). See selection.ts. */
  heldBack?: string[];
  /** The clips the relink moved onto the new file (node IDs), when the read-back shows them. */
  relinkedIds?: string[];
}

/** What the line says when every clip of a file that was ticked has left it, while unticked ones still use it. */
export const NO_CHOSEN_CLIP_LINE = "None of the chosen clips uses this file any more.";
export const STOPPED_BEFORE_LINE = "Stopped before this file.";

/** The IDs of the items on a file that may be relinked: all of them but the held-back ones. */
function withoutHeld(ids: string[], plan: Pick<FilePlan, "heldBack">): string[] {
  const held = plan.heldBack || [];
  return held.length === 0 ? ids : ids.filter((id) => held.indexOf(id) < 0);
}

export interface RunDeps {
  encode(plan: FilePlan, output: string, onFraction: (f: number) => void): Promise<string | null>;
  readDetails(path: string): Promise<MediaDetails | undefined>;
  /** null when there's no metadata tool (Windows, or not built). */
  addMetadata: ((encoded: string, source: string, final: string) => Promise<string | null>) | null;
  exists(path: string): boolean;
  /** Moves a finished file to its final name without replacing anything already there (js/lib/place.ts). */
  moveIntoPlace(from: string, to: string): PlaceResult;
  /** How many audio streams a media file has, from `ffmpeg -i`; null when that didn't answer. */
  audioCount?(path: string): Promise<number | null>;
  saveProject(projectId: string): Promise<void>;
  copyFile(from: string, to: string): void;
  /** The project Premiere moved to during a Save As that then reported a failure, if it did move. */
  switchedTo?(): string | null;
  saveProjectAs(projectId: string, path: string): Promise<{ projectId: string; name: string }>;
  /** A pair with `ids` relinks only the project items with those node IDs; other items on the path stay where they are. */
  relink(projectId: string, pairs: Array<{ from: string; to: string; ids?: string[] }>): Promise<Record<string, { relinked: number; failed: number; errors: string[] }>>;
  /** The record file's text; null only when the file does not exist. Any other read error is thrown (record.ts readRecordText). */
  readRecord(path: string): string | null;
  writeRecord(path: string, text: string): void;
  now(): Date;
  /** A file's stamp (size and modification time); null when it can't be looked at. Used to see a source change during the run. */
  stampOf?(path: string): string | null;
  /** Makes the folder if it isn't there and writes a test file in it. Null when it works, else the reason in plain words. */
  checkFolder?(dir: string): string | null;
  /** Reads how the given project items are used right now. Called once, before the first project change. */
  readUsage?(projectId: string, clipIds: string[]): Promise<ClipUsage[]>;
  /**
   * The node IDs of every project item that now points at each path (what relinkMedia would relink). Before the run
   * it is optional; after the relink it is how the result is decided, so a run without it can't confirm any relink.
   */
  readSourceItems?(projectId: string, paths: string[], timeoutMs?: number): Promise<Record<string, string[]>>;
  /** Deletes a file this run made: the intermediate of a file that failed its check, or the private file of a failed metadata step. */
  remove?(path: string): void;
  /** Called once, right before the first project change. Stop can't act after this, so the panel turns it off. */
  onProjectChange?(): void;
  /**
   * Takes the panel's own tag off the given clips and, where a label record is passed, puts the label back.
   * Called once, after the relink is confirmed and before the save. What it returns goes in the record.
   */
  removeTags?(projectId: string, items: Array<{ nodeId: string; label?: { original: number; applied: number } }>): Promise<RemovedTag[]>;
}

export interface RunInput {
  plans: FilePlan[];
  projectId: string;
  projectPath: string;
  mode: ProjectMode;
  /** "Also conform clips in use". Files whose clips went into a sequence during the run are left alone when this is off. */
  includeInUse?: boolean;
  /**
   * Each source's stamp as the run-start refresh saw it (the stamp the probe, the details and the plan were made from).
   * A file whose stamp is not this one when its encode starts, or before the relink, is not conformed or relinked.
   */
  refreshStamps?: Record<string, string | null>;
  /**
   * The labels Tag recorded, by the scanned project's clip ID: the label before tagging and the one Tag set. Only from
   * the panel's own undo record; a clip without an entry keeps whatever label it has.
   */
  tagLabels?: Record<string, { original: number; applied: number }>;
}

export interface RunOutcome {
  statuses: FileStatus[];
  /** The project that got the relink (the duplicate in duplicate mode). */
  relinkedProjectId: string | null;
  relinkedProjectPath: string | null;
  backup: string | null;
  record: string | null;
  /** True when Stop was clicked: no project change was made, and the new files are kept. */
  stopped: boolean;
  /** True when Stop was clicked after the project had started changing, so the run went on to the end. */
  stopTooLate?: boolean;
  /** How many relinked clips had the panel's tag taken off. */
  tagsRemoved?: number;
}

/** A free name for the intermediate file of the metadata path, numbered like the outputs (" (2)", " (3)"). */
export function intermediateName(output: string, exists: (p: string) => boolean): string {
  // " encoding" goes before the copy's own extension (.mov, .mp4, .m4v or .mkv), so the name never equals the output.
  let name = withSuffix(output, " encoding", ".mov");
  let n = 2;
  while (exists(name)) {
    name = withSuffix(output, ` encoding (${n})`, ".mov");
    n++;
  }
  return name;
}

/** A private name for the metadata step's output; only this file is ever removed if the step fails. */
function metaName(output: string, deps: RunDeps): string {
  const stamp = deps.now().getTime();
  let name = privateName(output, `meta-${stamp}`);
  for (let n = 2; deps.exists(name); n++) name = privateName(output, `meta-${stamp}-${n}`);
  return name;
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Put back's sentence when it wrote the panel's tag back on clips. */
export function tagsBackLine(n: number): string {
  return `The [VFR] mark is back on ${n} ${n === 1 ? "clip" : "clips"}.`;
}

function relinkFailureLine(err: unknown, found: number, saveError: unknown): string {
  const why = err instanceof Error ? err.message : String(err);
  let line = `Premiere's relink didn't finish cleanly (${why}). Some or all clips may be relinked. `;
  line += found > 0
    ? `${found} ${found === 1 ? "file was" : "files were"} found relinked and recorded, so Put Back works.`
    : "No relinked file could be found, so nothing was recorded. Check the project before you run it again.";
  if (saveError) line += ` The project also couldn't be saved (${saveError instanceof Error ? saveError.message : String(saveError)}); save it yourself.`;
  return line;
}

export async function runConformJob(input: RunInput, deps: RunDeps, onStatus: (s: FileStatus[]) => void, isCancelled: () => boolean = () => false): Promise<RunOutcome> {
  const statuses: FileStatus[] = input.plans.map((p) => ({
    source: p.source, name: p.name, state: p.skip ? "skipped" : "waiting", fraction: 0, detail: p.skip || "",
    ...(p.heldBack && p.heldBack.length > 0 ? { heldBack: p.heldBack.slice() } : {}),
  }));
  // A project's record, from both its file names (recordFiles). Only a missing file means there is no record; any other
  // read error stops the conform with the file named.
  const readExisting = (project: string): RecordRead => {
    const r = readRecordFiles(project, (f) => deps.readRecord(f));
    if (r.unopenable) throw new Error(`${r.unopenable} Nothing was changed.`);
    return r;
  };
  const set = (i: number, s: Partial<FileStatus>) => {
    statuses[i] = { ...statuses[i], ...s };
    onStatus(statuses.slice());
  };
  onStatus(statuses.slice());
  // Before any encoding: a record that can't be opened would stop the run later, after the slow part. Look now.
  readExisting(input.projectPath);
  let passed: Array<{ plan: FilePlan; output: string; i: number }> = [];
  // What went wrong with a file's metadata step. It is kept and added to the final line, so a relink can't hide it.
  const notes: Record<number, string> = {};
  // Each source's stamp when its encode started, by plan index.
  const startStamps: Record<number, string | null> = {};
  // Each new file's stamp when it passed its check, by plan index. It is looked at again before the relink.
  const outStamps: Record<number, string | null> = {};

  // Before any encoding: a file no project item points at any more (relinked by hand, or removed) isn't worth encoding.
  if (deps.readSourceItems) {
    const live = input.plans.filter((p) => !p.skip);
    if (live.length > 0) {
      let now: Record<string, string[]> | null = null;
      try {
        now = await deps.readSourceItems(input.projectId, live.map((p) => p.source));
      } catch {
        now = null; // can't tell, so encode as planned
      }
      if (now) {
        input.plans.forEach((p, i) => {
          if (p.skip) return;
          const items = now![p.source];
          if (!Array.isArray(items)) return;
          if (items.length === 0) set(i, { state: "skipped", detail: NO_CLIP_LINE });
          // Only unticked clips still use it: nothing to fix for the ticked ones, and the file stays in the list.
          else if (withoutHeld(items, p).length === 0) set(i, { state: "skipped", detail: NO_CHOSEN_CLIP_LINE });
        });
      }
    }
  }

  for (let i = 0; i < input.plans.length; i++) {
    const plan = input.plans[i];
    if (plan.skip || statuses[i].state === "skipped") continue;
    if (isCancelled()) {
      set(i, { state: "skipped", detail: STOPPED_BEFORE_LINE });
      continue;
    }
    if (!plan.rate) {
      set(i, { state: "failed", detail: "No frame rate was chosen for it." });
      continue;
    }
    // The folder for the new file has to be there, and writable, before an encode is started for it.
    if (deps.checkFolder) {
      const dir = dirname(plan.output);
      let bad: string | null;
      try { bad = deps.checkFolder(dir); } catch (e) { bad = why(e); }
      if (bad) {
        set(i, { state: "skipped", detail: `Couldn't make or write to the folder ${shownPath(dir)} (${bad}), so this file was skipped.` });
        continue;
      }
    }
    // The baseline is the stamp the refresh used, so a file replaced after the refresh is caught here as well as before the relink.
    // Without one, the baseline is the file as it is when the encode starts.
    const nowStamp = deps.stampOf ? deps.stampOf(plan.source) : null;
    const refreshed = input.refreshStamps ? input.refreshStamps[plan.source] : undefined;
    if (deps.stampOf && typeof refreshed === "string" && nowStamp !== refreshed) {
      set(i, { state: "skipped", detail: SOURCE_CHANGED_LINE });
      continue;
    }
    startStamps[i] = typeof refreshed === "string" ? refreshed : nowStamp;
    // vfr-addmeta writes a QuickTime file, so the iPhone metadata tracks go back only into a .mov copy (keepsIphoneMetadata).
    const withMeta = !!deps.addMetadata && keepsIphoneMetadata(plan) && !!plan.details && plan.details.timedMetadataTracks > 0;
    const encoded = withMeta ? intermediateName(plan.output, deps.exists) : plan.output;
    set(i, { state: "converting", fraction: 0, detail: "" });
    // A row's percent only goes up.
    let shown = 0;
    const err = await deps.encode(plan, encoded, (f) => {
      if (f <= shown) return;
      shown = f;
      set(i, { fraction: f });
    });
    if (err) {
      set(i, { state: "failed", detail: err });
      continue;
    }
    set(i, { state: "checking", fraction: 1 });
    // Picture, rate, length and sound, read back from the file at `path`. `aborted` is set when Stop came
    // in the middle: what was read is then not a verdict on the file.
    const check = async (path: string): Promise<{ problems: string[]; details: MediaDetails | undefined; aborted: boolean }> => {
      const out = await deps.readDetails(path);
      let srcAudio: number | null = null;
      let outAudio: number | null = null;
      if (isCancelled()) return { problems: [], details: out, aborted: true };
      if (deps.audioCount) {
        try { srcAudio = await deps.audioCount(plan.source); } catch { srcAudio = null; }
        if (isCancelled()) return { problems: [], details: out, aborted: true };
        try { outAudio = await deps.audioCount(path); } catch { outAudio = null; }
        if (isCancelled()) return { problems: [], details: out, aborted: true };
      }
      // FFmpeg and MediaInfo can disagree (a demuxer that shows fewer streams than the file has). The source counts
      // as the larger of the two and the new file as the smaller, so a disagreement can't hide missing sound.
      const srcInfo = plan.details ? plan.details.audioTracks : null;
      const outInfo = out ? out.audioTracks : null;
      const both = (a: number | null, b: number | null, pick: (x: number, y: number) => number): number | null =>
        typeof a === "number" && typeof b === "number" ? pick(a, b) : typeof a === "number" ? a : typeof b === "number" ? b : null;
      srcAudio = both(srcAudio, srcInfo, Math.max);
      outAudio = both(outAudio, outInfo, Math.min);
      return { problems: verifyOutput({ source: plan.details, output: out, rate: plan.rate!, format: plan.format, sourceAudio: srcAudio, outputAudio: outAudio }), details: out, aborted: false };
    };
    // Stop came in while a check or the metadata step was running: the file ends as stopped, the project is untouched.
    const stoppedAt = (what: string, file: string, extra = "") => set(i, { state: "converted", detail: `Stopped while ${what}. ${extra}The project was not changed. The new file is kept: ${shownPath(file)}` });
    const first = await check(encoded);
    if (first.aborted) {
      stoppedAt("the new file was being checked", encoded, "It wasn't checked. ");
      continue;
    }
    let problems = first.problems;
    // Where the new file is now, for the "kept for a look at" line.
    let kept = encoded;
    let placeFailed: string | null = null;
    const place = (from: string): string | null => {
      const r = deps.moveIntoPlace(from, plan.output);
      if (r.ok) return null;
      return r.taken
        ? `Another file appeared at ${shownPath(plan.output)} while this one was being finished, so it was left alone. The new file is kept as ${shownPath(from)}.`
        : `The new file couldn't be moved to ${shownPath(plan.output)} (${r.error}). It is kept as ${shownPath(from)}.`;
    };
    if (problems.length === 0 && withMeta) {
      if (isCancelled()) {
        stoppedAt("the metadata step was about to start", encoded, "The copy without metadata passed its check. ");
        continue;
      }
      set(i, { state: "adding metadata" });
      // The step writes to a private file, never to the output name, so a failure can only touch that file.
      const metaOut = metaName(plan.output, deps);
      const metaErr = await deps.addMetadata!(encoded, plan.source, metaOut);
      // Stop kills the helper. Whatever it left is its own private file; the checked copy stays where it is.
      const dropPartial = () => {
        if (deps.exists(metaOut) && deps.remove) { try { deps.remove(metaOut); } catch { /* the line below names it */ } }
        return deps.exists(metaOut) ? ` A leftover file from that step is at ${metaOut}.` : "";
      };
      if (isCancelled()) {
        const left = dropPartial();
        stoppedAt("the iPhone metadata tracks were being added", encoded, "The copy without metadata passed its check. ");
        if (left) set(i, { detail: `${statuses[i].detail}${left}` });
        continue;
      }
      // The checked conform without the metadata tracks is kept and used, so a failed metadata step loses nothing.
      const keepWithoutMetadata = (why: string) => {
        let detail = `${NO_METADATA_LEAD} (${why}); picture and sound are fine.`;
        if (deps.exists(metaOut) && deps.remove) {
          try { deps.remove(metaOut); } catch { detail += ` A leftover file from that step is at ${metaOut}.`; }
        }
        if (deps.exists(encoded)) {
          placeFailed = place(encoded);
          if (!placeFailed) kept = plan.output;
        } else {
          problems = [`the checked file ${encoded} is gone`];
        }
        notes[i] = detail;
        set(i, { detail });
      };
      if (metaErr) {
        keepWithoutMetadata(metaErr);
      } else {
        kept = metaOut;
        const meta = await check(metaOut);
        if (meta.aborted) {
          const left = dropPartial();
          stoppedAt("the metadata file was being checked", encoded, "The copy without metadata passed its check. ");
          if (left) set(i, { detail: `${statuses[i].detail}${left}` });
          continue;
        }
        const metaProblems = meta.problems;
        if (metaProblems.length === 0) {
          // The helper was run to keep the source's timed metadata tracks, and must not move any track in time.
          const wanted = plan.details!.timedMetadataTracks;
          const got = meta.details ? meta.details.timedMetadataTracks : 0;
          if (got !== wanted) metaProblems.push(`it has ${got} of the ${wanted} iPhone metadata ${wanted === 1 ? "track" : "tracks"}`);
          metaProblems.push(...startShifts(first.details, meta.details, 1 / plan.rate!.rate));
          metaProblems.push(...metadataShifts(plan.details, meta.details, 1 / plan.rate!.rate));
        }
        if (metaProblems.length > 0) {
          keepWithoutMetadata(`the file it made didn't pass the check: ${metaProblems.join("; ")}`);
        } else {
          placeFailed = place(metaOut);
          if (!placeFailed) {
            kept = plan.output;
            // Only now, with the metadata file checked and in place, is the plain conform not needed.
            if (deps.remove) {
              try { deps.remove(encoded); } catch {
                const detail = `A leftover file from the metadata step is at ${encoded}.`;
                notes[i] = detail;
                set(i, { detail });
              }
            }
          }
        }
      }
    }
    if (placeFailed) {
      set(i, { state: "failed", detail: placeFailed });
      continue;
    }
    if (problems.length > 0) {
      set(i, { state: "failed", detail: `The new file didn't pass the check: ${problems.join("; ")}. It stays on the original media; the new file is kept for a look at ${kept}.` });
      continue;
    }
    // Stop was clicked while this file's check or metadata step was running: keep the file, don't relink it.
    if (isCancelled()) {
      set(i, { state: "converted", detail: `${STOPPED_LINE} ${shownPath(plan.output)}` });
      continue;
    }
    set(i, { state: "converted" });
    outStamps[i] = deps.stampOf ? deps.stampOf(plan.output) : null;
    passed.push({ plan, output: plan.output, i });
  }

  const outcome: RunOutcome = { statuses, relinkedProjectId: null, relinkedProjectPath: null, backup: null, record: null, stopped: false };
  // Stop after the last file: no project change at all. The new files stay on disk.
  const stop = (): RunOutcome => {
    for (const p of passed) set(p.i, { state: "converted", detail: `${STOPPED_LINE} ${shownPath(p.output)}` });
    outcome.stopped = true;
    return outcome;
  };
  if (isCancelled()) return stop();
  if (passed.length === 0) return outcome;

  // A clip may have gone into a sequence during a long encode. Look again before the first project change, and once more
  // right before the relink (`late`), because the saves and the backup in between can take a while.
  const dropNowUsed = async (pid: string, late: boolean): Promise<void> => {
    if (!deps.readUsage || input.includeInUse) return;
    try {
      // Every item that points at a planned source now, not just the scanned ones: relinkMedia relinks them all.
      const plansNow = passed.map((p) => p.plan);
      const itemsBySource = deps.readSourceItems ? await deps.readSourceItems(pid, plansNow.map((p) => p.source)) : {};
      const ids = new Set<string>();
      for (const p of plansNow) {
        // The scan's clip ids belong to the project that was scanned; a duplicate is asked by what it holds now.
        if (pid === input.projectId) p.clipIds.forEach((id) => ids.add(id));
        // Unticked clips stay on the original, so their use in a sequence doesn't matter here.
        withoutHeld(itemsBySource[p.source] || [], p).forEach((id) => ids.add(id));
      }
      const usage = await deps.readUsage(pid, Array.from(ids));
      const chosenItems: Record<string, string[]> = {};
      for (const p of plansNow) chosenItems[p.source] = withoutHeld(itemsBySource[p.source] || [], p);
      const used = new Set(nowInUseSources(plansNow, usage, false, chosenItems));
      for (const p of passed) {
        if (used.has(p.plan.source)) set(p.i, { state: "converted", detail: `${NOW_USED_LINE} ${shownPath(p.output)}` });
      }
      passed = passed.filter((p) => !used.has(p.plan.source));
    } catch (e) {
      if (!late) throw e;
      // The project has changed already, so a file that can't be checked is left on its original rather than relinked unchecked.
      for (const p of passed) set(p.i, { state: "converted", detail: `${USAGE_UNCHECKED_LINE} ${shownPath(p.output)}` });
      passed = [];
    }
  };
  await dropNowUsed(input.projectId, false);
  if (isCancelled()) return stop();
  if (passed.length === 0) return outcome;

  // A source replaced or edited while its copy was being made isn't what the copy was made from: don't relink it.
  const dropChangedSources = () => {
    if (!deps.stampOf) return;
    for (const p of passed) {
      const before = startStamps[p.i];
      const now = deps.stampOf(p.plan.source);
      if (before === undefined || before === null || now === before) continue;
      set(p.i, { state: "failed", detail: `${SOURCE_CHANGED_LINE} The new file is kept: ${shownPath(p.output)}${notes[p.i] ? ` ${notes[p.i]}` : ""}` });
    }
    passed = passed.filter((p) => statuses[p.i].state === "converted");
  };
  dropChangedSources();
  if (passed.length === 0) return outcome;

  // A new file that passed its check must still be there, and be the same file, when its clips are relinked.
  const dropChangedOutputs = () => {
    const bad = new Set<number>();
    for (const p of passed) {
      let changed = !deps.exists(p.output);
      if (!changed && deps.stampOf) { const now = deps.stampOf(p.output); changed = now === null || now !== outStamps[p.i]; }
      if (changed) {
        bad.add(p.i);
        set(p.i, { state: "failed", detail: `${OUTPUT_CHANGED_LINE}${notes[p.i] ? ` ${notes[p.i]}` : ""}` });
      }
    }
    passed = passed.filter((p) => !bad.has(p.i));
  };
  dropChangedOutputs();
  if (passed.length === 0) return outcome;

  let projectId = input.projectId;
  let projectPath = input.projectPath;
  // The record the new run is added to, read before anything in the project changes: only a missing file means no
  // record. A file that exists and can't be read stops the conform here, so it can't be replaced.
  let existing: string | null = null;
  // The project `existing` was read for, the file its record is written to, and its files that hold damaged parts: a
  // damaged file is only set aside when it is the file about to be replaced.
  let existingFor = input.projectPath;
  let existingFile = "";
  let existingDamaged: string[] = [];
  const takeExisting = (project: string) => {
    const r = readExisting(project);
    existing = r.text;
    existingFor = project;
    existingFile = r.file;
    existingDamaged = r.damaged;
  };
  /** The file a project's record is written to: the one read for it, else the one recordFiles picks now. */
  const recordFor = (project: string): string => (project === existingFor && existingFile ? existingFile : recordPath(project, deps.exists));
  let dup = "";
  // A duplicate's sidecar doesn't exist yet, but the copy inherited the source project's CFR links, so start from the source's record.
  // A sidecar already at a new duplicate's path is left over from a deleted project: it isn't read, and once the
  // duplicate exists it is copied aside and removed, so it can't be overwritten unseen or offered to Put Back.
  let staleSidecar = false;
  const chooseDup = () => {
    dup = duplicatePath(input.projectPath, deps.exists);
    const dupIsNew = !deps.exists(dup);
    staleSidecar = dupIsNew && hasRecord(dup, deps.exists);
    existing = null;
    if (!dupIsNew) takeExisting(dup);
    if (existing === null) takeExisting(input.projectPath);
  };
  /** Sets a leftover sidecar at the duplicate's path aside. Throws when it can't, with the project already made. */
  const setStaleSidecarAside = () => {
    if (!staleSidecar) return;
    staleSidecar = false;
    // Either name, or both: every leftover record goes, so the new project starts with none.
    for (const file of recordFiles(dup, deps.exists).read) {
      try {
        setDamagedAside(file, deps);
        if (deps.remove) deps.remove(file);
      } catch (e) {
        throw new Error(`An old record of relinks was already next to the new project, and it couldn't be set aside (${why(e)}), so Put the originals back could offer the wrong files. Nothing was relinked. The new project is ${basename(dup)}.`);
      }
    }
  };
  if (input.mode === "in-place") takeExisting(input.projectPath);
  else chooseDup();
  // From here on the project changes, and Stop can't act. A click that lands now is reported, not ignored.
  if (deps.onProjectChange) deps.onProjectChange();
  if (input.mode === "in-place") {
    await deps.saveProject(projectId);
    const b = backupPath(projectPath, deps.exists);
    deps.copyFile(projectPath, b);
    outcome.backup = b;
    // The backup inherited the CFR links of earlier conforms, so it gets their record too, named for the backup project.
    const backupNote = inheritTo(b, true);
    if (backupNote) throw new Error(`The backup ${basename(b)} was made, but the record of earlier fixes couldn't be written next to it (${backupNote}), so Put the originals back wouldn't find them there. Nothing was relinked.`);
  } else {
    // Another project file may have appeared at the chosen path since it was picked: choose the next free name instead.
    if (deps.exists(dup)) chooseDup();
    let r: { projectId: string; name: string };
    try {
      r = await deps.saveProjectAs(projectId, dup);
    } catch (e) {
      // Premiere can end up on the duplicate even when Save As reports a failure, and the panel then follows it there.
      // The duplicate inherited the earlier CFR links, so it needs the earlier record too.
      const followed = deps.switchedTo ? deps.switchedTo() : null;
      if (followed && samePath(followed, dup)) {
        projectPath = dup;
        setStaleSidecarAside();
        const noteError = writeInherited();
        if (noteError) throw new Error(`${why(e)} The record of earlier fixes couldn't be written next to the new project (${noteError}), so Put the originals back may not find them.`);
      }
      throw e;
    }
    // Stop here when Premiere didn't switch to the copy: relinking now would change the original.
    if (!samePath(r.projectId, dup)) {
      throw new Error(`Premiere couldn't save the copy of the project as ${basename(dup)}, so nothing was relinked and the project is as it was. The new media files are kept.`);
    }
    projectId = r.projectId;
    projectPath = dup;
    setStaleSidecarAside();
    outcome.backup = input.projectPath;
  }
  outcome.relinkedProjectId = projectId;
  outcome.relinkedProjectPath = projectPath;

  // Looked at again right before the relink: the project save and the backup can take a while.
  dropChangedOutputs();
  if (passed.length === 0) {
    const noteError = writeInherited();
    if (noteError) throw new Error(`No file was relinked, but the record of earlier fixes couldn't be written next to the new project (${noteError}), so Put the originals back may not find them.`);
    return outcome;
  }
  // Which items already point at each new file (an offline item left from an earlier run, say). Only items that
  // move onto it during this relink count as relinked. If this can't be read, nothing can tell an item that moved from
  // one that was already there, so the relink is treated like one that can't be read back (nothing is confirmed or saved).
  let pointedBefore: Record<string, string[]> | null = null;
  let preReadFailed = false;
  if (deps.readSourceItems) {
    try { pointedBefore = await deps.readSourceItems(projectId, passed.map((p) => p.output)); } catch { pointedBefore = null; }
    preReadFailed = pointedBefore === null;
  }
  // The last wait is over. Sources, usage and new files are looked at once more, right before the relink, so a file
  // replaced or a clip dragged into a sequence during the saves or the read above is left out. The synchronous looks come last.
  await dropNowUsed(projectId, true);
  dropChangedSources();
  dropChangedOutputs();
  if (passed.length === 0) {
    const noteError = writeInherited();
    if (noteError) throw new Error(`No file was relinked, but the record of earlier fixes couldn't be written next to the new project (${noteError}), so Put the originals back may not find them.`);
    return outcome;
  }
  // A file with unticked clips relinks only the others: every item on it now but the held-back ones. Without a way to
  // read that, only the ticked clips the scan listed.
  let heldItems: Record<string, string[]> | null = null;
  if (passed.some((p) => (p.plan.heldBack || []).length > 0) && deps.readSourceItems) {
    try { heldItems = await deps.readSourceItems(projectId, passed.map((p) => p.plan.source)); } catch { heldItems = null; }
  }
  const pairs = passed.map((p) => {
    if ((p.plan.heldBack || []).length === 0) return { from: p.plan.source, to: p.output };
    const now = heldItems && Array.isArray(heldItems[p.plan.source]) ? heldItems[p.plan.source] : p.plan.clipIds;
    return { from: p.plan.source, to: p.output, ids: withoutHeld(now, p.plan) };
  });
  let results: Record<string, { relinked: number; failed: number; errors: string[] }> = {};
  let relinkError: unknown = null;
  try {
    results = await deps.relink(projectId, pairs);
  } catch (e) {
    // The call timed out or was refused, but Premiere may still be relinking (or already did).
    relinkError = e;
  }
  // Whether the call returned or not, what relinked is read from the project. Premiere's return value and an
  // immediate path read can both be wrong. Scripts run one at a time, so this look waits for a slow relink to finish.
  // For each file: which items now use the new copy, and which still use the original.
  let state: Record<string, string[]> | null = null;
  if (deps.readSourceItems) {
    try {
      const paths: string[] = [];
      for (const x of pairs) for (const q of [x.from, x.to]) if (paths.indexOf(q) < 0) paths.push(q);
      state = await deps.readSourceItems(projectId, paths, relinkError ? AFTER_RELINK_TIMEOUT_MS : undefined);
    } catch {
      state = null;
    }
  }
  const readBackFailed = !state || preReadFailed;
  const count = (path: string) => (state && Array.isArray(state[path]) ? state[path].length : 0);
  // Items still on a file's original that should have moved: the held-back ones were meant to stay.
  const countLeft = (plan: FilePlan) => (state && Array.isArray(state[plan.source]) ? withoutHeld(state[plan.source], plan).length : 0);
  const heldStill = (plan: FilePlan) => count(plan.source) - countLeft(plan);
  // Items now at a new file that weren't there before the relink.
  const movedOnto = (path: string): number => {
    if (!state || !Array.isArray(state[path])) return 0;
    const had = new Set(pointedBefore && Array.isArray(pointedBefore[path]) ? pointedBefore[path] : []);
    return state[path].filter((id) => !had.has(id)).length;
  };
  const record = recordFor(projectPath);
  // The original's stamp as it was when its copy was made (checked unchanged just before the relink), so Put Back can tell it is still that file.
  const stampPart = (i: number): { stamp?: string } => (typeof startStamps[i] === "string" ? { stamp: startStamps[i] as string } : {});
  const writeRun = (relinks: Array<{ from: string; to: string; clips: string[]; unconfirmed?: boolean; stamp?: string; tags?: RemovedTag[] }>): string | null => {
    try {
      // A copy of the damaged file is kept; the file itself is replaced only by the atomic write below.
      if (existing !== null && existingFor === projectPath && existingDamaged.indexOf(record) >= 0) setDamagedAside(record, deps);
      const merged = addRun(existing, projectPath, input.projectPath, { made: deps.now().toISOString(), mode: input.mode, relinks });
      deps.writeRecord(record, JSON.stringify(merged, null, 2));
      outcome.record = record;
      return null;
    } catch (e) {
      return why(e);
    }
  };

  // A duplicate inherited the source project's CFR links. When this run adds nothing, the source's record is still
  // written beside the duplicate, so Put Back finds those links. Null when written or not needed, else the reason.
  function writeInherited(): string | null {
    if (input.mode !== "duplicate" || existing === null || existingFor === projectPath) return null;
    const record = recordFor(projectPath);
    const err = inheritTo(projectPath, false, record);
    if (!err) outcome.record = record;
    return err;
  }
  /**
   * Takes the panel's tag off the relinked clips. A label record is passed only for a clip the scan listed under the
   * same ID, so a label is never set back on a clip the panel didn't tag. Never throws: after a failure no tags are recorded.
   */
  async function removeTagsFrom(files: Array<{ ids: string[]; scanned: string[] }>): Promise<RemovedTag[]> {
    if (!deps.removeTags) return [];
    // The undo record of the last Tag wins; a clip it doesn't cover (it is cleared once a conform takes tags off, so a
    // conform after Put back has none) takes the label an earlier conform in the record set back.
    let fromRecord: Record<string, { original: number; applied: number }> = {};
    try { fromRecord = tagLabelsFromRecord(existing === null ? null : readRecord(existing).record); } catch { fromRecord = {}; }
    const labels: Record<string, { original: number; applied: number }> = { ...fromRecord, ...(input.tagLabels || {}) };
    const items: Array<{ nodeId: string; label?: { original: number; applied: number } }> = [];
    const seen = new Set<string>();
    for (const f of files) {
      for (const id of f.ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const label = f.scanned.indexOf(id) >= 0 && Object.prototype.hasOwnProperty.call(labels, id) ? labels[id] : undefined;
        items.push(label ? { nodeId: id, label } : { nodeId: id });
      }
    }
    let removed: RemovedTag[] = [];
    try {
      const got = await deps.removeTags(projectId, items);
      removed = Array.isArray(got) ? got.filter((t) => t && seen.has(t.clip)) : [];
    } catch {
      removed = [];
    }
    outcome.tagsRemoved = new Set(removed.map((t) => t.clip)).size;
    return removed;
  }
  /** Writes the record read at the start beside the project at `target`, named for it (`parsedOnly`: not when its text can't be read as a record). Null when written or when there was none, else the reason. */
  function inheritTo(target: string, parsedOnly = false, file = recordFor(target)): string | null {
    if (existing === null) return null;
    try {
      const parsed = readRecord(existing).record;
      // Text that can't be read as a record at all is not copied to a backup; it stays, and is set aside, beside the project.
      if (!parsed && parsedOnly) return null;
      deps.writeRecord(file, parsed ? JSON.stringify({ ...parsed, project: target }, null, 2) : existing);
      return null;
    } catch (e) {
      return why(e);
    }
  }

  if (readBackFailed) {
    // Premiere never answered, so nobody knows which clips relinked. Saving now could make relinks permanent that
    // nothing records, so the project is not saved. The pairs go in the record, marked unconfirmed, so Put Back can
    // look at the project later and restore whatever did relink.
    for (const p of passed) {
      set(p.i, { state: "failed", detail: `Not known whether any clip relinked: Premiere didn't answer. The new file is at ${shownPath(p.output)}.` });
    }
    const recordError = writeRun(passed.map((p) => ({ from: p.plan.source, to: p.output, clips: p.plan.clipIds, unconfirmed: true, ...stampPart(p.i) })));
    let line = `Premiere didn't answer ${state ? "before" : "after"} the relink${relinkError ? ` (${why(relinkError)})` : ""}, so the panel can't tell which clips relinked. The project was not saved. Check the clips in the project. If they use the new files, save the project; if not, close it without saving. `;
    line += recordError
      ? `The record of the relinks couldn't be written either (${recordError}), so Put the originals back may not find them.`
      : "The relinks are noted next to the project, so Put the originals back can restore them.";
    throw new Error(line);
  }

  const relinked: typeof passed = [];
  for (const p of passed) {
    const r = results[p.plan.source];
    const note = notes[p.i] ? ` ${notes[p.i]}` : "";
    const n = movedOnto(p.output);
    const left = countLeft(p.plan);
    const held = heldStill(p.plan);
    const heldNote = held > 0 ? ` ${held} unchosen ${held === 1 ? "clip stays" : "clips stay"} on the original.` : "";
    if (n === 0) {
      set(p.i, { state: "failed", detail: `Converted, but no clip relinked${r && r.errors.length ? `: ${r.errors[0]}` : ""}. The new file is at ${shownPath(p.output)}.${note}` });
    } else {
      relinked.push(p);
      const cause = r && r.errors.length ? `: ${r.errors[0]}` : "";
      const ids = state && Array.isArray(state[p.output]) ? state[p.output].filter((id) => !(pointedBefore && Array.isArray(pointedBefore[p.output]) && pointedBefore[p.output].indexOf(id) >= 0)) : [];
      set(p.i, { state: "relinked", partial: left > 0, relinkedIds: ids, detail: `${n} ${n === 1 ? "clip" : "clips"} relinked${left ? `, ${left} couldn't be${cause}` : ""}${relinkError ? " (found by checking the project after the relink call failed)" : ""}.${heldNote}${note}` });
    }
  }
  // The record is written before the project is saved: if it can't be written, the relinks are not made permanent.
  // A failed save then leaves a record that is harmless, because Put Back decides from the project's state.
  let recordError: string | null = null;
  if (relinked.length > 0) {
    // The items the read-back shows moved onto the copy, which can include clips the scan didn't list. With no IDs in the read-back, the scanned IDs stand.
    const movedIds = (p: (typeof relinked)[number]): string[] => {
      if (!state || !Array.isArray(state[p.output])) return p.plan.clipIds;
      const had = new Set(pointedBefore && Array.isArray(pointedBefore[p.output]) ? pointedBefore[p.output] : []);
      const ids = state[p.output].filter((id) => !had.has(id));
      return ids.length > 0 ? ids : p.plan.clipIds;
    };
    // The relink is confirmed by the read-back: the panel's own tag comes off the clips that moved, before the save
    // below, so no save is added. What came off goes in the record for Put Back. A failure here changes nothing else.
    const removed = await removeTagsFrom(relinked.map((p) => ({ ids: movedIds(p), scanned: p.plan.clipIds })));
    const tagsPart = (ids: string[]): { tags?: RemovedTag[] } => {
      const tags = removed.filter((t) => ids.indexOf(t.clip) >= 0);
      return tags.length > 0 ? { tags } : {};
    };
    recordError = writeRun(relinked.map((p) => { const ids = movedIds(p); return { from: p.plan.source, to: p.output, clips: ids, ...stampPart(p.i), ...tagsPart(ids) }; }));
  }
  let saveError: unknown = null;
  if (!recordError) {
    try {
      await deps.saveProject(projectId);
    } catch (e) {
      saveError = e;
    }
  }
  // Only files that really relinked go in the record; a copy no clip uses must not replace the one that's in use.
  outcome.stopTooLate = isCancelled();
  if (relinked.length === 0) {
    const inheritedError = writeInherited();
    const inheritedNote = inheritedError ? ` The record of earlier fixes couldn't be written next to the new project (${inheritedError}), so Put the originals back may not find them.` : "";
    if (relinkError) throw new Error(relinkFailureLine(relinkError, 0, saveError) + inheritedNote);
    if (saveError) { if (inheritedNote) throw new Error(`${why(saveError)}${inheritedNote}`); throw saveError; }
    if (inheritedNote) throw new Error(`No file was relinked.${inheritedNote}`);
    return outcome;
  }
  if (recordError) throw new Error(`The clips are relinked in the open project, but the project was not saved, because the record of the relinks couldn't be written (${recordError}). Close the project without saving, or fix that and conform again.`);
  if (relinkError) throw new Error(relinkFailureLine(relinkError, relinked.length, saveError));
  if (saveError) throw new Error(`The clips are relinked, but ${why(saveError)} Save the project yourself.`);
  return outcome;
}


/**
 * Keeps a copy of a damaged record file under another name, so writing a new record can't lose what is in it. The
 * damaged file itself stays where it is until the new record replaces it in one atomic write. Returns the copy's
 * name. Throws when the copy can't be made, so the caller doesn't write a new record.
 */
function setDamagedAside(file: string, deps: { exists(p: string): boolean; copyFile?(a: string, b: string): void; now(): Date }): string {
  if (!deps.copyFile) throw new Error("the damaged record can't be copied aside");
  const aside = damagedAsidePath(file, deps.now(), deps.exists);
  try {
    deps.copyFile(file, aside);
  } catch (e) {
    throw new Error(`the damaged record next to the project couldn't be copied aside (${why(e)})`);
  }
  return aside;
}

export interface PutBackDeps {
  readRecord(path: string): string | null;
  writeRecord(path: string, text: string): void;
  /** Copies a file; used to keep a copy of a damaged record before a new one is written. */
  copyFile?(from: string, to: string): void;
  exists(path: string): boolean;
  /** A file's stamp (size and modification time); null when it can't be looked at. Used to see that an original is still the file that was conformed. */
  stampOf?(path: string): string | null;
  relink: RunDeps["relink"];
  /** The node IDs of every project item that now points at each path. What was put back is read from this. */
  readSourceItems(projectId: string, paths: string[], timeoutMs?: number): Promise<Record<string, string[]>>;
  saveProject(projectId: string): Promise<void>;
  now(): Date;
  /** Writes the tags a conform took off back on the given clips; returns how many clips got theirs back. Called before the save. */
  restoreTags?(projectId: string, tags: RemovedTag[]): Promise<number>;
}

/**
 * Relink each conformed file back to its original, save, and note it in the record. The new files stay on disk.
 *
 * Whether an original is back is read from the project after the relink, not from this call's counts: an
 * original is restored when no item points at any of its outstanding copies and at least one points at it.
 * So a retry after a partial put-back finishes, though the copy already put back relinks nothing the second time.
 */
/** What a put-back says, and the new files it left on disk (for "Show them"). */
export interface PutBackOutcome { line: string; isError: boolean; kept?: string[] }

export async function runPutBack(projectId: string, projectPath: string, deps: PutBackDeps): Promise<PutBackOutcome> {
  // Both names are read (recordFiles), and the record is written back to the one file it picks.
  const read = readRecordFiles(projectPath, (f) => deps.readRecord(f));
  // A file exists but can't be read: that is not "no record", and nothing is changed.
  if (read.unopenable) return { line: read.unopenable, isError: true };
  const path = read.file;
  const parsed = readRecord(read.text);
  const record = parsed.record;
  const damaged = parsed.damaged || read.damaged.length > 0;
  if (!record) {
    if (damaged) return { line: UNREADABLE_RECORD_LINE, isError: true };
    return { line: "There's no record of a fix next to this project, so there's nothing to put back.", isError: true };
  }
  const { pairs, missing, changed } = putBackPairs(record, deps.exists, deps.stampOf);
  const changedNote = changed.length > 0 ? `${changed.length === 1 ? `The original ${basename(changed[0])} was changed or replaced after the conform` : `${changed.length} originals were changed or replaced after the conform`}, so ${changed.length === 1 ? "its clips were" : "their clips were"} left on the copy.` : "";
  if (pairs.length === 0) {
    let line = changed.length > 0 && missing.length === 0
      ? `${changedNote} Nothing was put back.`
      : `None of the original files are where they were${missing.length ? ` (${missing[0]})` : ""}, so nothing was put back.${changedNote ? ` ${changedNote}` : ""}`;
    if (damaged) line += ` ${DAMAGED_RECORD_LINE}`;
    return { line, isError: true };
  }
  let results: Record<string, { relinked: number; failed: number; errors: string[] }> = {};
  let relinkError: unknown = null;
  try {
    // Only the clips the record says the panel relinked go back; any other item on a copy is left alone.
    // A copy with no usable IDs is relinked by path only when its entry came from a build that kept none.
    const asks: Array<{ from: string; to: string; ids?: string[] }> = [];
    for (const p of pairs) {
      const ids = outstandingClipIds(record, p.to, p.from);
      if (ids.length > 0) asks.push({ ...p, ids });
      else if (pathWideAllowed(record, p.to, p.from)) asks.push(p);
    }
    if (asks.length > 0) results = await deps.relink(projectId, asks);
  } catch (e) {
    // Timed out or refused, but Premiere may still be relinking. Scripts run one at a time, so the look below waits for it.
    relinkError = e;
  }
  const paths: string[] = [];
  for (const p of pairs) for (const x of [p.from, p.to]) if (paths.indexOf(x) < 0) paths.push(x);
  let state: Record<string, string[]> | null = null;
  try {
    state = await deps.readSourceItems(projectId, paths, relinkError ? AFTER_RELINK_TIMEOUT_MS : undefined);
  } catch {
    state = null; // can't tell what went back, so nothing is marked
  }
  const count = (p: string) => (state && Array.isArray(state[p]) ? state[p].length : 0);

  let files = 0;
  const errors: string[] = [];
  const copiesByOriginal = new Map<string, string[]>();
  for (const p of pairs) {
    const r = results[p.from];
    if (r && r.relinked > 0) {
      files++;
    }
    if (r) errors.push(...r.errors);
    copiesByOriginal.set(p.to, [...(copiesByOriginal.get(p.to) || []), p.from]);
  }
  const restored: string[] = [];
  const untouched: string[] = [];
  let unfinished = 0;
  copiesByOriginal.forEach((copies, original) => {
    if (!state) { unfinished++; return; }
    // The clips the record says went to these copies. An original is back only when every one of them is on it now.
    const recorded: string[] = [];
    for (const c of copies) for (const id of outstandingClipIds(record, original, c)) if (recorded.indexOf(id) < 0) recorded.push(id);
    // Clips still on a copy that the record doesn't list: the panel never moved them, so they were left alone.
    let onCopies = 0;
    let others = 0;
    for (const c of copies) {
      const here = Array.isArray(state[c]) ? state[c] : [];
      if (recorded.length === 0) onCopies += here.length;
      else for (const id of here) { if (recorded.indexOf(id) >= 0) onCopies++; else others++; }
    }
    if (others > 0) untouched.push(`${others} other ${others === 1 ? "clip" : "clips"} still use${others === 1 ? "s" : ""} ${copies.length === 1 ? basename(copies[0]) : `the copies of ${basename(original)}`}. The panel didn't relink ${others === 1 ? "it" : "them"}, so ${others === 1 ? "it was" : "they were"} left alone.`);
    if (recorded.length === 0 && !copies.some((c) => pathWideAllowed(record, original, c))) {
      // The entry should have clip IDs and has none (part of the record was lost), so no clip is moved by guesswork.
      unfinished++;
      untouched.push(`The record has no usable clip IDs for ${basename(original)}, so it was left alone.`);
      return;
    }
    if (onCopies === 0 && recorded.length === 0) {
      // An older record with no clip IDs: all that can be read is the counts.
      if (count(original) > 0) { restored.push(original); return; }
      unfinished++;
      for (const c of copies) untouched.push(`${basename(c)} has no clips pointing at it any more (moved or relinked by hand), so it was left alone.`);
      return;
    }
    if (onCopies === 0) {
      const home = state[original] || [];
      const back = recorded.filter((id) => home.indexOf(id) >= 0).length;
      if (back === recorded.length) { restored.push(original); return; }
      unfinished++;
      const gone = recorded.length - back;
      if (back === 0 && count(original) === 0 && copies.length === 1 && others === 0) untouched.push(`${basename(copies[0])} has no clips pointing at it any more (moved or relinked by hand), so it was left alone.`);
      else untouched.push(`${gone} ${gone === 1 ? "clip" : "clips"} of ${basename(original)} moved to other media by hand and ${gone === 1 ? "was" : "were"} left alone.`);
      return;
    }
    unfinished++;
  });

  // The project can't be read afterwards, whether or not the relink call answered: nobody knows what is relinked.
  // Saving could make relinks permanent with no record, so the project is not saved and nothing is marked. The record still lists the pairs.
  if (!state) {
    throw new Error(`Premiere${relinkError ? `'s put-back didn't finish (${why(relinkError)}) and` : ""} didn't answer when the panel checked the project afterwards, so the panel can't tell which clips are back on the originals. The project was not saved and nothing was marked as put back. Check the clips in the project. If they use the originals, save the project; if not, close it without saving. Then try Put back again.`);
  }
  // The tags a conform took off go back on the recorded clips that are on their original again, before the save
  // below. An older record has no tags, so nothing is written. A failure here changes nothing else.
  let tagsBack = 0;
  if (deps.restoreTags && restored.length > 0) {
    const tags: RemovedTag[] = [];
    copiesByOriginal.forEach((copies, original) => {
      if (restored.indexOf(original) < 0) return;
      const home = state![original] || [];
      for (const c of copies) for (const t of outstandingTags(record, original, c)) if (home.indexOf(t.clip) >= 0) tags.push(t);
    });
    if (tags.length > 0) {
      try { tagsBack = await deps.restoreTags(projectId, tags); } catch { tagsBack = 0; }
      if (typeof tagsBack !== "number" || !isFinite(tagsBack) || tagsBack < 0) tagsBack = 0;
    }
  }
  let saveError: unknown = null;
  try {
    await deps.saveProject(projectId);
  } catch (e) {
    saveError = e;
  }
  // A failed save leaves the record alone, so the originals stay pending and the Put Back button stays.
  if (saveError) {
    if (relinkError) throw new Error(`Premiere's put-back didn't finish cleanly (${why(relinkError)}), and the project couldn't be saved (${why(saveError)}). Save the project yourself, then try again.`);
    throw new Error(`The clips are relinked to the originals, but ${why(saveError)} Save the project yourself.`);
  }
  let recordNote = "";
  let asideNote = "";
  if (restored.length > 0) {
    try {
      // Writing the record again drops the parts that couldn't be read, so a copy is kept aside first.
      if (read.damaged.indexOf(path) >= 0) asideNote = ` A copy of the damaged record was kept as ${basename(setDamagedAside(path, deps))}.`;
      deps.writeRecord(path, JSON.stringify(markPutBack(record, deps.now().toISOString(), Math.max(files, restored.length), restored, pairs.filter((p) => restored.indexOf(p.to) >= 0).map((p) => ({ from: p.to, to: p.from }))), null, 2));
    } catch (e) {
      recordNote = ` The record next to the project couldn't be updated (${why(e)}), so the button stays; press it again to finish.`;
    }
  }
  const total = copiesByOriginal.size;
  if (relinkError) {
    throw new Error(`Premiere's put-back didn't finish cleanly (${why(relinkError)}). The project was saved. ${restored.length} of ${total} ${total === 1 ? "original is" : "originals are"} back in place and noted, so the button stays only for the rest.${recordNote}${asideNote}`);
  }
  // What counts is what the project shows after the relink, not what Premiere's call said it did.
  let seenFiles = 0;
  let seenClips = 0;
  const kept: string[] = [];
  for (const p of pairs) {
    const r = results[p.from];
    if (r && r.relinked > 0 && restored.indexOf(p.to) >= 0) { seenFiles++; seenClips += r.relinked; kept.push(p.from); }
  }
  let line = restored.length === 0
    ? `Nothing was put back.${files > 0 ? " Premiere said it relinked clips, but the project still shows them on the copy." : ""}`
    : seenFiles > 0
    ? `Put back. ${seenClips} ${seenClips === 1 ? "clip plays" : "clips play"} the original files again. The new ${seenFiles === 1 ? "file is" : "files are"} still on disk.`
    : `The clips of ${restored.length} ${restored.length === 1 ? "file" : "files"} already played the original files, so ${restored.length === 1 ? "it is" : "they are"} now marked as put back.`;
  if (restored.length > 0 && tagsBack > 0) line += ` ${tagsBackLine(tagsBack)}`;
  if (missing.length) line += ` ${missing.length} ${missing.length === 1 ? "original is" : "originals are"} gone and stayed on the copy.`;
  if (changedNote) line += ` ${changedNote}`;
  if (unfinished && state) line += ` ${unfinished} ${unfinished === 1 ? "file is" : "files are"} still on the copy; the button stays so you can try again.`;
  if (untouched.length) line += ` ${untouched.join(" ")}`;
  if (errors.length) line += ` ${errors[0]}`;
  line += recordNote + asideNote;
  if (damaged) line += ` ${DAMAGED_RECORD_LINE}`;
  return { line, isError: restored.length === 0 || unfinished > 0 || !!recordNote, ...(kept.length ? { kept } : {}) };
}
