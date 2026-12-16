/**
 * The record of every relink, next to the project that got them, so the
 * originals can be put back. Each run adds to it; a later run
 * never drops an earlier one (the first 0.4.0 build overwrote it).
 * Paths are compared with normalizePath, the same key the relink uses.
 */
import { normalizePath } from "./results";

export interface RelinkEntry {
  from: string;
  to: string;
  clips: string[];
  /** True when Premiere never confirmed the relink (it didn't answer). The pair is kept so Put Back can look at the project and restore it. */
  unconfirmed?: boolean;
  /** The original's stamp (size and modification time) when it was conformed. Put Back leaves clips alone if the file at `from` no longer has it. Older records have none. */
  stamp?: string;
  /** True for an entry from a build that kept no clip IDs. Only such an entry may be put back by path (every item on the copy). */
  pathWide?: boolean;
  /** The panel's own tags this run took off the relinked clips, so Put Back can write them back. Older records have none. */
  tags?: RemovedTag[];
}

/**
 * One tag the conform took off a relinked clip: the clip's ID, the field it was in ("comment", "logNote" or
 * "description"), the exact tag text removed, and the clip's label before and after (the same when it was left alone).
 */
export interface RemovedTag {
  clip: string;
  field: string;
  tag: string;
  labelBefore: number;
  labelAfter: number;
}

export interface RelinkRun {
  made: string;
  mode: string;
  relinks: RelinkEntry[];
}

export interface RelinkRecord {
  version: 1;
  project: string;
  original: string;
  runs: RelinkRun[];
  /** `restored` lists the originals this put-back finished; an entry without it (older records) covered everything made before it. */
  putBack: Array<PutBackEntry>;
}

/** One put-back. `copies` lists each original with the copy that was put back (a copy left on its clips is not in it); without it, `restored` covers every copy of those originals, and without both the entry covers everything made before it. */
export interface PutBackEntry { made: string; files: number; restored?: string[]; copies?: Array<{ from: string; to: string }> }

/** The record's name since 0.70, after the project's name. */
export const RECORD_NAME = " VFR Fixer relinks.json";
/** The name builds before 0.70 (VFR Scanner) gave it. */
export const OLD_RECORD_NAME = " VFR Scanner relinks.json";

/**
 * The record files of a project, the one place that picks between the two names. `read` is every name that is there,
 * the old one first. `write` is the one file a record is written to: the new name, except when only an old record is
 * there, which keeps growing in place, so a project never gets a second record. When both are there (an earlier build
 * wrote one after this one did), both are read and the new one is written; the old one is left as it is, and reading
 * them together drops what the new one already holds, so nothing counts twice. `has` says whether a file is there.
 */
export function recordFiles(projectPath: string, has: (p: string) => boolean): { write: string; read: string[]; names: [string, string] } {
  const stem = projectPath.replace(/\.prproj$/i, "");
  const now = stem + RECORD_NAME;
  const old = stem + OLD_RECORD_NAME;
  const hasNow = has(now);
  const hasOld = has(old);
  return { write: hasNow || !hasOld ? now : old, read: [old, now].filter((p) => (p === old ? hasOld : hasNow)), names: [old, now] };
}

/** The file a project's record is written to (recordFiles). */
export function recordPath(projectPath: string, has: (p: string) => boolean): string {
  return recordFiles(projectPath, has).write;
}

/** True when either record file is next to the project. */
export function hasRecord(projectPath: string, has: (p: string) => boolean): boolean {
  return recordFiles(projectPath, has).read.length > 0;
}

/** Two readable records as one: every run and put-back of both, once each, oldest first. The newer file's names win. */
export function mergeRecords(older: RelinkRecord, newer: RelinkRecord): RelinkRecord {
  const once = <T>(xs: T[]): T[] => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const x of xs) { const k = JSON.stringify(x); if (!seen.has(k)) { seen.add(k); out.push(x); } }
    return out;
  };
  // A stable sort by time, so entries made at the same moment keep the older file's first and the newer file's last.
  const byMade = <T extends { made: string }>(xs: T[]): T[] => xs.map((x, i) => ({ x, i })).sort((a, b) => (a.x.made < b.x.made ? -1 : a.x.made > b.x.made ? 1 : a.i - b.i)).map((y) => y.x);
  return {
    version: 1,
    project: newer.project || older.project,
    original: newer.original || older.original,
    runs: byMade(once([...older.runs, ...newer.runs])),
    putBack: byMade(once([...older.putBack, ...newer.putBack])),
  };
}

/** A project's record as read from its files. */
export interface RecordRead {
  /** The record's text (both files' records as one when both are there); null when there is no record. */
  text: string | null;
  /** The file the record is written to. */
  file: string;
  /** Files that are there but hold parts that couldn't be read. Only the one about to be written over is copied aside. */
  damaged: string[];
  /** Plain line naming a file that is there but can't be opened; nothing should then be changed. Null when both could be read. */
  unopenable: string | null;
}

/**
 * Reads a project's record from its files (recordFiles). `read` returns a file's text, null when the file is not there, and
 * throws for any other error. Used by every reader of the record, so both names are always looked at the same way.
 */
export function readRecordFiles(projectPath: string, read: (file: string) => string | null): RecordRead {
  const texts: Record<string, string | null> = {};
  const [old, now] = recordFiles(projectPath, () => false).names;
  for (const f of [now, old]) {
    try {
      texts[f] = read(f);
    } catch (e) {
      return { text: null, file: f, damaged: [], unopenable: unopenableRecordLine(f, e) };
    }
  }
  const files = recordFiles(projectPath, (p) => texts[p] !== null && texts[p] !== undefined);
  const damaged = files.read.filter((f) => readRecord(texts[f]).damaged);
  if (files.read.length < 2) return { text: files.read.length ? texts[files.read[0]] : null, file: files.write, damaged, unopenable: null };
  const a = readRecord(texts[old]).record;
  const b = readRecord(texts[now]).record;
  // One of the two can't be read as a record at all: the other one is the record, and the damage is noted.
  const text = a && b ? JSON.stringify(mergeRecords(a, b), null, 2) : b ? texts[now] : a ? texts[old] : texts[now];
  return { text, file: files.write, damaged, unopenable: null };
}

export const DAMAGED_RECORD_LINE = "Part of the record couldn't be read.";
export const UNREADABLE_RECORD_LINE = "The record of this project's fixes is damaged and can't be read, so Put the originals back isn't available. The file is kept; the next fix keeps a copy of it and writes a new record.";

/**
 * Where a copy of a damaged record goes before a new one is written over its name: "<name> damaged <time>.json" in the same
 * folder. `taken` says which names are in use, so nothing already there is replaced.
 */
export function damagedAsidePath(recordFile: string, now: Date, taken: (p: string) => boolean): string {
  const stamp = now.toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-");
  const stem = recordFile.replace(/\.json$/i, "");
  let candidate = `${stem} damaged ${stamp}.json`;
  for (let n = 2; taken(candidate); n++) candidate = `${stem} damaged ${stamp} (${n}).json`;
  return candidate;
}

const isText = (x: any): x is string => typeof x === "string" && x !== "";

const TAG_FIELDS = ["comment", "logNote", "description"];

/** A removed tag as read from a record, or null when it isn't one. A label that isn't a number reads as -1 (none known). */
export function cleanRemovedTag(t: any): RemovedTag | null {
  if (!t || typeof t !== "object" || !isText(t.clip) || !isText(t.tag) || TAG_FIELDS.indexOf(t.field) < 0) return null;
  const label = (x: any) => (typeof x === "number" && isFinite(x) ? x : -1);
  return { clip: t.clip, field: t.field, tag: t.tag, labelBefore: label(t.labelBefore), labelAfter: label(t.labelAfter) };
}

function cleanRelink(e: any): { entry: RelinkEntry; dropped: boolean } | null {
  if (!e || typeof e !== "object" || !isText(e.from) || !isText(e.to)) return null;
  const rawClips: any[] = Array.isArray(e.clips) ? e.clips : [];
  const clips = rawClips.filter((c: any) => typeof c === "string");
  // An ID that isn't text is lost, so the record is damaged. A `clips` that isn't a list is damaged too.
  const dropped = clips.length < rawClips.length || (e.clips !== undefined && !Array.isArray(e.clips));
  const out: RelinkEntry = { from: e.from, to: e.to, clips };
  if (e.unconfirmed === true) out.unconfirmed = true;
  if (isText(e.stamp)) out.stamp = e.stamp;
  // Only an entry that never had a clips field (an older build) may be put back by path; one that had IDs and lost them may not.
  if (e.clips === undefined || e.pathWide === true) out.pathWide = true;
  // Tag data only lets Put Back write a tag back: one that can't be read is left out, and the relink itself is unaffected.
  if (Array.isArray(e.tags)) {
    const tags = e.tags.map(cleanRemovedTag).filter((t: RemovedTag | null): t is RemovedTag => t !== null);
    if (tags.length > 0) out.tags = tags;
  }
  return { entry: out, dropped };
}

function cleanRun(r: any): { run: RelinkRun | null; dropped: number } {
  if (!r || typeof r !== "object" || !isText(r.made) || !Array.isArray(r.relinks)) return { run: null, dropped: 1 };
  const relinks: RelinkEntry[] = [];
  let dropped = 0;
  for (const e of r.relinks) {
    const c = cleanRelink(e);
    if (c) { relinks.push(c.entry); if (c.dropped) dropped++; }
    else dropped++;
  }
  return { run: { made: r.made, mode: typeof r.mode === "string" ? r.mode : "", relinks }, dropped };
}

function cleanPutBack(b: any): PutBackEntry | null {
  if (!b || typeof b !== "object" || !isText(b.made)) return null;
  const files = typeof b.files === "number" && isFinite(b.files) ? b.files : 0;
  if (b.restored === undefined) return { made: b.made, files };
  if (!Array.isArray(b.restored)) return null;
  const out: PutBackEntry = { made: b.made, files, restored: b.restored.filter((x: any) => typeof x === "string") };
  if (b.copies !== undefined) {
    if (!Array.isArray(b.copies)) return null;
    out.copies = b.copies.filter((c: any) => c && isText(c.from) && isText(c.to)).map((c: any) => ({ from: c.from, to: c.to }));
  }
  return out;
}

/**
 * Read a record, including the first build's single-run shape. Entries that aren't what they should be
 * are dropped, not trusted; `damaged` says some were. A record whose shape isn't a record at all is null.
 */
export function readRecord(text: string | null): { record: RelinkRecord | null; damaged: boolean } {
  // null is no file. A file that holds nothing, or text that isn't a record, is damaged, not absent.
  if (text === null) return { record: null, damaged: false };
  let o: any;
  try {
    o = JSON.parse(text);
  } catch {
    return { record: null, damaged: true };
  }
  if (!o || typeof o !== "object") return { record: null, damaged: true };
  const rawRuns: any[] | null = Array.isArray(o.runs) ? o.runs : Array.isArray(o.relinks) ? [{ made: o.made, mode: o.mode, relinks: o.relinks }] : null;
  if (!rawRuns) return { record: null, damaged: true };
  let damaged = false;
  const runs: RelinkRun[] = [];
  for (const r of rawRuns) {
    const c = cleanRun(r);
    if (c.run) runs.push(c.run);
    if (c.dropped) damaged = true;
  }
  const putBack: RelinkRecord["putBack"] = [];
  if (o.putBack !== undefined && !Array.isArray(o.putBack)) damaged = true;
  for (const b of Array.isArray(o.putBack) ? o.putBack : []) {
    const c = cleanPutBack(b);
    if (c) putBack.push(c);
    else damaged = true;
  }
  return { record: { version: 1, project: typeof o.project === "string" ? o.project : "", original: typeof o.original === "string" ? o.original : "", runs, putBack }, damaged };
}

export function parseRecord(text: string | null): RelinkRecord | null {
  return readRecord(text).record;
}

export function addRun(existing: string | null, project: string, original: string, run: RelinkRun): RelinkRecord {
  const r = parseRecord(existing) || { version: 1 as const, project, original, runs: [], putBack: [] };
  return { ...r, project, original: r.original || original, runs: [...r.runs, run] };
}

/** When this original was last put back, or "" if never. */
function restoredAt(r: RelinkRecord, original: string, copy?: string): string {
  let at = "";
  for (const b of r.putBack) {
    if (b.copies && copy !== undefined) {
      if (b.copies.some((c) => normalizePath(c.from) === normalizePath(original) && normalizePath(c.to) === normalizePath(copy)) && b.made > at) at = b.made;
      continue;
    }
    if ((!b.restored || b.restored.some((x) => normalizePath(x) === normalizePath(original))) && b.made > at) at = b.made;
  }
  return at;
}

/**
 * Every relink entry still outstanding (made after its last put-back), with one owner per copy path: a copy path can be
 * reused after its file was deleted and made again, so only the latest run's entry for a copy path counts, and an
 * earlier entry that put another original on the same path is dropped. Within one run the later entry wins.
 */
function ownedEntries(r: RelinkRecord): Array<{ run: RelinkRun; e: RelinkRun["relinks"][number] }> {
  const live: Array<{ run: RelinkRun; e: RelinkRun["relinks"][number] }> = [];
  for (const run of r.runs) {
    for (const e of run.relinks) {
      if (run.made <= restoredAt(r, e.from, e.to)) continue;
      live.push({ run, e });
    }
  }
  const owner = new Map<string, { made: string; from: string }>();
  for (const x of live) {
    const k = normalizePath(x.e.to);
    const o = owner.get(k);
    if (!o || x.run.made >= o.made) owner.set(k, { made: x.run.made, from: normalizePath(x.e.from) });
  }
  return live.filter((x) => owner.get(normalizePath(x.e.to))!.from === normalizePath(x.e.from));
}

/**
 * For each original file, each outstanding copy (made after the original's last put-back) with the stamps recorded for it.
 * One original can have clips on more than one copy (a partial relink, then a retry to a second copy), and all of them
 * are outstanding. A copy made by a record that kept no stamp has `unstamped` set.
 */
function outstandingEntries(r: RelinkRecord): Map<string, Array<{ copy: string; stamps: string[]; unstamped: boolean; made: string }>> {
  const out = new Map<string, Array<{ copy: string; stamps: string[]; unstamped: boolean; made: string }>>();
  const originals = new Map<string, string>();
  outstandingCopies(r).forEach((_c, original) => originals.set(normalizePath(original), original));
  for (const { run, e } of ownedEntries(r)) {
    const o = originals.get(normalizePath(e.from));
    if (o === undefined) continue;
    const list = out.get(o) || [];
    let item = list.find((x) => normalizePath(x.copy) === normalizePath(e.to));
    if (!item) { item = { copy: e.to, stamps: [], unstamped: false, made: run.made }; list.push(item); }
    // Only the latest run's stamp says which file the copy on disk was made from.
    if (run.made < item.made) continue;
    if (run.made > item.made) { item.made = run.made; item.stamps = []; item.unstamped = false; }
    if (e.stamp) { if (item.stamps.indexOf(e.stamp) < 0) item.stamps.push(e.stamp); } else item.unstamped = true;
    out.set(o, list);
  }
  return out;
}

function outstandingCopies(r: RelinkRecord): Map<string, string[]> {
  const byKey = new Map<string, { original: string; copies: string[] }>();
  for (const { e } of ownedEntries(r)) {
    const k = normalizePath(e.from);
    const g = byKey.get(k) || { original: e.from, copies: [] };
    if (!g.copies.some((c) => normalizePath(c) === normalizePath(e.to))) g.copies.push(e.to);
    byKey.set(k, g);
  }
  const out = new Map<string, string[]>();
  byKey.forEach((g) => out.set(g.original, g.copies));
  return out;
}

/** The clip IDs recorded for an original's outstanding copy (made after its last put-back), across all runs. */
export function outstandingClipIds(r: RelinkRecord, original: string, copy: string): string[] {
  const ids: string[] = [];
  for (const { e } of ownedEntries(r)) {
    if (normalizePath(e.from) !== normalizePath(original) || normalizePath(e.to) !== normalizePath(copy)) continue;
    for (const c of e.clips) if (ids.indexOf(c) < 0) ids.push(c);
  }
  return ids;
}

/** The tags taken off the clips of an original's outstanding copy (made after its last put-back), across all runs. */
export function outstandingTags(r: RelinkRecord, original: string, copy: string): RemovedTag[] {
  const out: RemovedTag[] = [];
  for (const { e } of ownedEntries(r)) {
    if (normalizePath(e.from) !== normalizePath(original) || normalizePath(e.to) !== normalizePath(copy)) continue;
    for (const t of e.tags || []) out.push(t);
  }
  return out;
}

/**
 * The labels earlier conforms set back, per clip: the label before Tag (`original`, the tag's labelAfter) and the one
 * Tag set (`applied`, its labelBefore), from the latest run that changed the clip's label. A conform after a Put back
 * has no undo record any more (the first conform cleared it), so this is how it knows the label to put back.
 */
export function tagLabelsFromRecord(r: RelinkRecord | null): Record<string, { original: number; applied: number }> {
  const out: Record<string, { original: number; applied: number }> = {};
  if (!r) return out;
  const runs = r.runs.slice().sort((a, b) => (a.made < b.made ? -1 : a.made > b.made ? 1 : 0));
  for (const run of runs) {
    for (const e of run.relinks) {
      for (const t of e.tags || []) {
        if (t.labelBefore < 0 || t.labelAfter < 0 || t.labelBefore === t.labelAfter) continue;
        out[t.clip] = { original: t.labelAfter, applied: t.labelBefore };
      }
    }
  }
  return out;
}

/** True when an outstanding entry for this copy came from a build that kept no clip IDs, so every item on the copy may be relinked. */
export function pathWideAllowed(r: RelinkRecord, original: string, copy: string): boolean {
  for (const { e } of ownedEntries(r)) {
    if (normalizePath(e.from) === normalizePath(original) && normalizePath(e.to) === normalizePath(copy) && e.pathWide) return true;
  }
  return false;
}

/** Originals with at least one copy that hasn't been put back yet. */
function waitingOriginals(r: RelinkRecord): string[] {
  const out: string[] = [];
  outstandingCopies(r).forEach((_copies, original) => out.push(original));
  return out;
}

/**
 * What putting the originals back relinks: one pair per outstanding copy,
 * each back to its original. An original counts as restored only when all
 * its pairs relinked. Originals that are gone are listed apart and left
 * alone, and stay waiting.
 */
export function putBackPairs(
  r: RelinkRecord,
  exists: (p: string) => boolean,
  /** The file's stamp now; null when it can't be looked at. Without it, stamps in the record aren't checked. */
  stampOf?: (p: string) => string | null,
): { pairs: Array<{ from: string; to: string }>; missing: string[]; changed: string[] } {
  const pairs: Array<{ from: string; to: string }> = [];
  const missing: string[] = [];
  const changed: string[] = [];
  const entries = outstandingEntries(r);
  outstandingCopies(r).forEach((copies, original) => {
    if (!exists(original)) { missing.push(original); return; }
    // Each copy is checked on its own: it goes back when the file at the original path is the one it was made from
    // (a copy with no recorded stamp keeps the old check). A copy made from an earlier file is left where it is.
    const now = stampOf ? stampOf(original) : null;
    let skipped = false;
    for (const c of copies) {
      const item = (entries.get(original) || []).find((x) => normalizePath(x.copy) === normalizePath(c));
      const stale = !!stampOf && !!item && !item.unstamped && item.stamps.length > 0 && (now === null || item.stamps.indexOf(now) < 0);
      if (stale) skipped = true; else pairs.push({ from: c, to: original });
    }
    if (skipped) changed.push(original);
  });
  return { pairs, missing, changed };
}

/** A file's stamp: size and modification time. Null when it can't be looked at. */
export function fileStamp(fs: { statSync(path: string): { size: number; mtimeMs: number } }, path: string): string | null {
  try { const st = fs.statSync(path); return `${st.size}:${st.mtimeMs}`; } catch { return null; }
}

/** Note a put-back. Pass the originals it finished; without them the entry covers every file made before it. */
export function markPutBack(r: RelinkRecord, made: string, files: number, restored?: string[], copies?: Array<{ from: string; to: string }>): RelinkRecord {
  return { ...r, putBack: [...r.putBack, restored ? { made, files, restored, ...(copies ? { copies } : {}) } : { made, files }] };
}

/** Files conformed and not yet put back, for the panel's line. */
export function filesSincePutBack(r: RelinkRecord): number {
  return waitingOriginals(r).length;
}

/** What the Put back button needs from the record's text. Never throws, whatever the text holds. */
export function recordSummary(text: string | null): { waiting: number; damaged: boolean } {
  try {
    const r = readRecord(text);
    return { waiting: r.record ? filesSincePutBack(r.record) : 0, damaged: r.damaged };
  } catch {
    return { waiting: 0, damaged: true };
  }
}

/**
 * The record file's text, or null when the file does not exist. Any other read error (no permission, the path is a
 * folder, the disk is gone) is thrown: it does not mean there is no record, and writing a new one over it could lose it.
 */
export function readRecordText(fs: { readFileSync(path: string, encoding: string): string }, file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (e: any) {
    if (e && e.code === "ENOENT") return null;
    throw e;
  }
}

/** Plain line for a record that exists but can't be opened. */
export function unopenableRecordLine(file: string, e: unknown): string {
  const base = file.split(/[\\/]/).pop() || file;
  const why = e instanceof Error ? e.message : String(e);
  return `The record of this project's fixes, ${base}, can't be opened (${why}). Fix the file's permissions or move it aside, then try again.`;
}

/** What the Put Back panel shows for a project: the summary, or the reason the record can't be opened. Never throws. */
export function recordStatus(fs: { readFileSync(path: string, encoding: string): string }, projectPath: string): { waiting: number; damaged: boolean; unopenable: string | null } {
  let r: RecordRead;
  try {
    r = readRecordFiles(projectPath, (f) => readRecordText(fs, f));
  } catch (e) {
    return { waiting: 0, damaged: false, unopenable: unopenableRecordLine(recordFiles(projectPath, () => false).write, e) };
  }
  if (r.unopenable) return { waiting: 0, damaged: false, unopenable: r.unopenable };
  const s = recordSummary(r.text);
  return { ...s, damaged: s.damaged || r.damaged.length > 0, unopenable: null };
}
