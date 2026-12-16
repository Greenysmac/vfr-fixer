/**
 * Which files go to Media Encoder, and the names they take. Media Encoder writes its files later,
 * so a queued output name counts as taken: a second send, or a conform right after, picks the next
 * free name instead of writing the same .mov. The names are also saved in each output folder
 * record, because Media Encoder's jobs outlive the panel: a reopened panel treats them as taken too,
 * until the file exists. They are saved in the output folder itself, so every project that uses the folder sees them. A paused job can wait longer than any fixed time, so a name never expires by age.
 */
import type { FilePlan } from "../../shared/conform/plan";
import { uniqueOutputs } from "../../shared/conform/plan";
import { normalizePath, shownPath } from "../../shared/conform/results";
import { dirname, basename } from "../../shared/conform/paths";
import { damagedAsidePath } from "../../shared/conform/record";
import { outputContainer, withExt } from "../../shared/conform/container";

const queued = new Set<string>();

export function reserveOutputs(paths: string[]): void {
  for (const p of paths) queued.add(normalizePath(p));
}

/** Gives names back: the jobs for them were rejected, so nothing will be written there. */
export function releaseOutputs(paths: string[]): void {
  for (const p of paths) queued.delete(normalizePath(p));
}

/**
 * Outputs of the jobs Media Encoder turned down: the answer lists the source in `errors` ("<source>: why") and not in `queued`.
 * A job named in neither stays reserved, because Media Encoder may have taken it.
 */
export function rejectedOutputs(jobs: Array<{ source: string; output: string }>, answer: { queued: string[]; errors: string[] }): string[] {
  const took = new Set(answer.queued);
  return jobs
    .filter((j) => !took.has(j.source) && answer.errors.some((e) => e.startsWith(j.source + ": ")))
    .map((j) => j.output);
}

export function isQueued(path: string): boolean {
  return queued.has(normalizePath(path));
}

/** `exists`, plus every output queued in Media Encoder this session, plus the names saved next to the project. */
export function takenOrQueued(exists: (p: string) => boolean, saved: Iterable<string> = []): (p: string) => boolean {
  const keep = new Set<string>();
  for (const x of saved) keep.add(normalizePath(x));
  return (p) => isQueued(p) || keep.has(normalizePath(p)) || exists(p);
}

export interface Reservation {
  path: string;
  /** ISO time the name was queued. */
  reserved: string;
}

/** The folder a path is in, written the way the path is written. */
export function folderOf(p: string): string {
  return dirname(p);
}

/** The names file's name since 0.70. */
export const NAMES_FILE = "VFR Fixer Media Encoder outputs.json";
/** The name builds before 0.70 (VFR Scanner) gave it. */
export const OLD_NAMES_FILE = "VFR Scanner Media Encoder outputs.json";
/**
 * The lock keeps the earlier build's name on purpose: a panel from before 0.70 and this one can use the same folder at
 * once, and they only keep out of each other's way when both take the same lock file.
 */
export const LOCK_FILE = "VFR Scanner Media Encoder outputs.lock";

/** A name in a folder, joined the way the folder is written (a Windows folder keeps its backslashes). */
function inFolder(folder: string, name: string): string {
  const sep = folder.includes("\\") && !folder.includes("/") ? "\\" : "/";
  return /[\\/]$/.test(folder) ? folder + name : folder + sep + name;
}

/**
 * The names files of an output folder, in that folder so every project writing there reads them. This is the one place
 * that picks between the two names, for every reader, writer and the lock. `read` is both names, the old one first (a
 * missing file reads as no names). `write` is where the list goes: the new name, or the old one when only it is there,
 * so a folder never gets a second file. When both are there (an earlier build made one after this one did), the names of
 * both count and each file gets the same full list, so an earlier build still sees every name and a freed name leaves both.
 * `has` says whether a file is there.
 */
export function namesFiles(folder: string, has: (p: string) => boolean = () => false): { read: string[]; write: string[]; lock: string } {
  const old = inFolder(folder, OLD_NAMES_FILE);
  const now = inFolder(folder, NAMES_FILE);
  const write = has(old) && has(now) ? [old, now] : has(old) ? [old] : [now];
  return { read: [old, now], write, lock: inFolder(folder, LOCK_FILE) };
}

/** The distinct folders of some output paths. */
export function outputFolders(paths: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    const f = folderOf(p);
    const k = normalizePath(f);
    if (f === "" || seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out;
}

/**
 * The names still to hold, from the saved file's text. An entry goes when its file exists. Age never drops one
 * (`_now` is kept only so callers don't change). `changed` says something was dropped, so the file should be written again.
 * An entry that isn't a name and a date is not salvaged: the file is `damaged`, so nothing is reused and nothing is written over it.
 */
export function liveReservations(text: string | null, _now: Date, exists: (p: string) => boolean): { list: Reservation[]; changed: boolean; damaged?: true } {
  if (!text) return { list: [], changed: false };
  let o: any;
  try {
    o = JSON.parse(text);
  } catch {
    // Not the file's text at all. Nothing can be said about the names in it, and it must not be replaced.
    return { list: [], changed: false, damaged: true };
  }
  if (!o || typeof o !== "object" || !Array.isArray(o.outputs)) return { list: [], changed: false, damaged: true };
  const raw: any[] = o.outputs;
  for (const e of raw) {
    if (!e || typeof e.path !== "string" || e.path === "" || typeof e.reserved !== "string" || e.reserved === "") return { list: [], changed: false, damaged: true };
  }
  const list: Reservation[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    if (exists(e.path)) continue;
    const k = normalizePath(e.path);
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({ path: e.path, reserved: e.reserved });
  }
  return { list, changed: list.length !== raw.length };
}

/** What the saved names file gave: the names, whether it should be written again, and why it can't be used (null when it can). */
export interface ReservationRead {
  list: Reservation[];
  /** The file is there. */
  found?: boolean;
  changed: boolean;
  /** Plain line naming the file when it exists but can't be read. Conform and Send to Media Encoder wait while this is set. */
  problem: string | null;
}

// A damaged file's text that has already been copied aside this session, by file, so looking again doesn't make more copies.
const copiedAside = new Map<string, { text: string; to: string }>();

/**
 * Reads the saved names file. Only a missing file means there are no names. A file that exists and can't be read, or
 * isn't a names file, is never written over: the damaged text is copied aside and `problem` says what to do, so the
 * names a previous session reserved for jobs still waiting in Media Encoder aren't reused.
 */
export function readReservationFile(
  fs: { readFileSync(p: string, enc: string): string; copyFileSync(a: string, b: string, flags?: number): void; constants?: { COPYFILE_EXCL: number } },
  file: string,
  now: Date,
  exists: (p: string) => boolean,
): ReservationRead {
  const name = file.split(/[\\/]/).pop() || file;
  const base = `${name}, in ${folderOf(file) ? shownPath(folderOf(file)) : "the current folder"}`;
  let text: string | null;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e: any) {
    if (e && e.code === "ENOENT") return { list: [], changed: false, problem: null };
    const why = e instanceof Error ? e.message : String(e);
    return { list: [], changed: false, problem: `The list of names waiting in Media Encoder, ${base}, can't be opened (${why}). Fixing and Send to Media Encoder are off until it can be. Fix its permissions or move it aside.` };
  }
  const r = liveReservations(text, now, exists);
  if (!r.damaged) return { list: r.list, changed: r.changed, problem: null, found: true };
  let kept = copiedAside.get(file);
  let copyNote = "";
  if (!kept || kept.text !== text) {
    try {
      const to = damagedAsidePath(file, now, exists);
      fs.copyFileSync(file, to, fs.constants ? fs.constants.COPYFILE_EXCL : undefined);
      kept = { text: text || "", to };
      copiedAside.set(file, kept);
    } catch (e) {
      copyNote = ` A copy couldn't be made (${e instanceof Error ? e.message : String(e)}).`;
    }
  }
  if (kept && !copyNote) copyNote = ` A copy is kept as ${kept.to.split(/[\\/]/).pop()}.`;
  return { list: [], changed: false, problem: `The list of names waiting in Media Encoder, ${base}, is damaged and can't be read.${copyNote} Fixing and Send to Media Encoder are off until it is moved aside, so a name that Media Encoder is still waiting to write isn't used twice.` };
}

/** For tests. */
export function clearCopiedAside(): void {
  copiedAside.clear();
}

/** The saved list with new names added. */
export function withReservations(list: Reservation[], paths: string[], now: Date): Reservation[] {
  const have = new Set(list.map((r) => normalizePath(r.path)));
  const added = paths.filter((p) => !have.has(normalizePath(p))).map((path) => ({ path, reserved: now.toISOString() }));
  return [...list, ...added];
}

/** The saved list without the given names. */
export function withoutReservations(list: Reservation[], paths: string[]): Reservation[] {
  const gone = new Set(paths.map(normalizePath));
  return list.filter((r) => !gone.has(normalizePath(r.path)));
}

export function reservationsText(list: Reservation[]): string {
  return JSON.stringify({ version: 1, outputs: list }, null, 2);
}

/**
 * Writes a names file, or removes it when it would hold no names: an FFmpeg run holds each name
 * while it encodes and gives it back after, which left an empty file beside new files Media Encoder never touched. It
 * runs inside the folder lock like any write, and a missing file reads as no names.
 */
export function writeNamesFile(fs: { unlinkSync(p: string): void; existsSync(p: string): boolean }, write: (file: string, text: string) => void, file: string, text: string): void {
  if (text === reservationsText([])) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return;
  }
  write(file, text);
}

/** The names saved in a set of output folders. */
export interface FolderReservations {
  /** Every name held in those folders. */
  list: Reservation[];
  /**
   * Per folder: its names (from both names files), whether they should be written again (names whose files have appeared,
   * or two files that differ), and `targets`, the files a new list is written to (namesFiles). `file` is the first of them.
   */
  files: Array<{ file: string; targets: string[]; folder: string; list: Reservation[]; changed: boolean }>;
  /** Plain line when any of the files exists but can't be used; Conform and Send to Media Encoder wait while this is set. */
  problem: string | null;
}

/** Writes one folder's list to each of its target files. */
function writeAll(write: (file: string, text: string) => void, targets: string[], text: string): void {
  for (const t of targets) write(t, text);
}

/** Reads the names files of each folder (namesFiles). One file that can't be read blocks all of them. */
export function readFolderReservations(
  fs: Parameters<typeof readReservationFile>[0],
  folders: string[],
  now: Date,
  exists: (p: string) => boolean,
): FolderReservations {
  const out: FolderReservations = { list: [], files: [], problem: null };
  const seen = new Set<string>();
  for (const folder of folders) {
    const k = normalizePath(folder);
    if (seen.has(k)) continue;
    seen.add(k);
    const found: Record<string, boolean> = {};
    const lists: Reservation[][] = [];
    let changed = false;
    let problem: string | null = null;
    for (const file of namesFiles(folder).read) {
      const r = readReservationFile(fs, file, now, exists);
      if (r.problem) { problem = problem || r.problem; continue; }
      found[file] = !!r.found;
      if (r.found) lists.push(r.list);
      if (r.changed) changed = true;
    }
    if (problem) { out.problem = out.problem || problem; continue; }
    // Both files' names, once each, oldest first.
    const have = new Set<string>();
    const list: Reservation[] = [];
    for (const l of lists) for (const x of l) { const n = normalizePath(x.path); if (!have.has(n)) { have.add(n); list.push(x); } }
    list.sort((a, b) => (a.reserved < b.reserved ? -1 : a.reserved > b.reserved ? 1 : 0));
    // Two files that don't hold the same names are written again, so both hold all of them.
    if (lists.length > 1 && lists.some((l) => l.length !== list.length)) changed = true;
    const targets = namesFiles(folder, (p) => !!found[p]).write;
    out.files.push({ file: targets[0], targets, folder, list, changed });
    for (const x of list) out.list.push(x);
  }
  return out;
}

/** Runs `fn` while holding the lock on every given output folder's names file; releases in every case. Throws a plain Error when a lock can't be taken. */
export type FolderLock = <T>(folders: string[], fn: () => T) => T;

export const LOCK_STALE_MS = 2 * 60 * 1000;

export function lockPath(folder: string): string {
  return namesFiles(folder).lock;
}

/**
 * A lock for the names files, shared by every panel process, this build's and earlier ones: a file "VFR Scanner Media
 * Encoder outputs.lock" in the folder (LOCK_FILE), created
 * with "wx" and holding a pid and a time. A held lock is waited for briefly. One older than two minutes is stale (its panel
 * died) and is taken over. The panel's own calls are synchronous, so the wait is a blocking sleep.
 */
export function makeFolderLock(
  fs: { writeFileSync(p: string, t: string, o: any): void; readFileSync(p: string, e: string): string; unlinkSync(p: string): void; renameSync(a: string, b: string): void; statSync?(p: string): { mtimeMs: number } },
  opts: { now?: () => number; sleep?: (ms: number) => void; pid?: number; waitMs?: number; retryMs?: number; staleMs?: number; token?: () => string } = {},
): FolderLock {
  const now = opts.now || (() => Date.now());
  const sleep = opts.sleep || ((ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); });
  const pid = opts.pid !== undefined ? opts.pid : typeof process !== "undefined" ? process.pid : 0;
  const waitMs = opts.waitMs !== undefined ? opts.waitMs : 5000;
  const retryMs = opts.retryMs !== undefined ? opts.retryMs : 50;
  const staleMs = opts.staleMs !== undefined ? opts.staleMs : LOCK_STALE_MS;
  const newToken = opts.token || (() => `${pid}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`);
  const isStale = (file: string): boolean => {
    let at = NaN;
    try { at = Number(JSON.parse(fs.readFileSync(file, "utf8")).time); } catch { /* being written, or unreadable */ }
    if (!isFinite(at)) { try { at = fs.statSync ? fs.statSync(file).mtimeMs : NaN; } catch { return false; } }
    return isFinite(at) && now() - at > staleMs;
  };
  const textOf = (file: string): string | null => { try { return fs.readFileSync(file, "utf8"); } catch { return null; } };
  const tokenIn = (text: string | null): string | null => { try { const t = JSON.parse(text || "").token; return typeof t === "string" ? t : null; } catch { return null; } };
  /** Takes over a lock that looked stale. Returns when the stale lock is gone or wasn't ours to remove. */
  const takeOver = (file: string): void => {
    const seen = textOf(file);
    // Moving the file to a name no one else uses is atomic: only one panel's rename can succeed, and what it moved is then ours to look at.
    const moved = `${file}.stale-${newToken()}`;
    try { fs.renameSync(file, moved); } catch { return; /* someone else took it over first */ }
    if (textOf(moved) === seen) { try { fs.unlinkSync(moved); } catch { /* left behind, harmless */ } return; }
    // What was moved is not the stale lock that was looked at: a live lock was taken in between. Put it back if the place is still free.
    let free = false;
    if (fs.statSync) { try { fs.statSync(file); } catch { free = true; } }
    if (free) { try { fs.renameSync(moved, file); } catch { /* the other panel's release finds its lock gone and leaves things alone */ } }
    else { try { fs.unlinkSync(moved); } catch { /* left behind, harmless */ } }
  };
  /** Takes the lock on a folder and returns its owner token. */
  const take = (folder: string): string => {
    const file = lockPath(folder);
    const started = now();
    const token = newToken();
    for (;;) {
      try {
        fs.writeFileSync(file, JSON.stringify({ pid, time: now(), token }), { flag: "wx" });
        return token;
      } catch (e: any) {
        if (!e || e.code !== "EEXIST") throw new Error(`the list of file names in ${shownPath(folder)} couldn't be locked (${e instanceof Error ? e.message : String(e)})`);
      }
      if (isStale(file)) { takeOver(file); continue; }
      if (now() - started >= waitMs) throw new Error(`another copy of the panel is using the file names in ${shownPath(folder)}`);
      sleep(retryMs);
    }
  };
  /** Gives the lock back only while it still holds this panel's token. */
  const release = (folder: string, token: string): void => {
    const file = lockPath(folder);
    if (tokenIn(textOf(file)) !== token) return;
    try { fs.unlinkSync(file); } catch { /* already gone */ }
  };
  return (folders, fn) => {
    const held: Array<{ folder: string; token: string }> = [];
    try {
      // Always in the same order, so two panels locking several folders can't wait on each other.
      const sorted = folders.map((f) => f).sort((x, y) => (normalizePath(x) < normalizePath(y) ? -1 : normalizePath(x) > normalizePath(y) ? 1 : 0));
      for (const f of sorted) {
        if (held.some((h) => normalizePath(h.folder) === normalizePath(f))) continue;
        held.push({ folder: f, token: take(f) });
      }
      return fn();
    } finally {
      for (const h of held) release(h.folder, h.token);
    }
  };
}

const noLock: FolderLock = (_folders, fn) => fn();

/**
 * Holds the output names, in memory and in each output folder's saved file, before any job is queued. The jobs outlive the panel,
 * so a name that is held only in memory could be handed out again after the panel is reopened. `read` is called here, right before
 * writing, so names another project saved in the meantime are seen. The read, the check and the writes all happen while `lock` is
 * held, so two panels can't both take the same name. When a file can't be read or written, the names are
 * given back and `failed` says why in plain words: the caller must then queue nothing.
 */
export function reserveFirst(
  read: (folders: string[]) => FolderReservations,
  outputs: string[],
  now: Date,
  write: (file: string, text: string) => void,
  lock: FolderLock = noLock,
  /** Looked at inside the lock: a requested output that exists on disk by now is refused, whatever the saved names say. */
  exists?: (p: string) => boolean,
): { saved: Reservation[]; failed: string | null } {
  const folders = outputFolders(outputs);
  try {
    return lock(folders, () => reserveLocked(read, outputs, folders, now, write, exists));
  } catch (e) {
    return { saved: [], failed: `Nothing was sent to Media Encoder, because ${e instanceof Error ? e.message : String(e)}. Try again in a moment.` };
  }
}

function reserveLocked(
  read: (folders: string[]) => FolderReservations,
  outputs: string[],
  folders: string[],
  now: Date,
  write: (file: string, text: string) => void,
  exists?: (p: string) => boolean,
): { saved: Reservation[]; failed: string | null } {
  const before = read(folders);
  if (before.problem) return { saved: before.list, failed: `Nothing was sent to Media Encoder. ${before.problem}` };
  const held = new Set(before.list.map((r) => normalizePath(r.path)));
  if (outputs.some((o) => held.has(normalizePath(o)))) {
    return { saved: before.list, failed: "Another project just took one of these file names for Media Encoder, so nothing was sent. Try again." };
  }
  const onDisk = exists ? outputs.find((o) => exists(o)) : undefined;
  if (onDisk !== undefined) {
    return { saved: before.list, failed: `A file named ${basename(onDisk)} appeared in the output folder just now, so nothing was sent. Try again.` };
  }
  const done: string[] = [];
  reserveOutputs(outputs);
  try {
    for (const folder of folders) {
      const mine = outputs.filter((o) => normalizePath(folderOf(o)) === normalizePath(folder));
      const f = before.files.find((x) => normalizePath(x.folder) === normalizePath(folder));
      writeAll(write, f ? f.targets : namesFiles(folder).write, reservationsText(withReservations(f ? f.list : [], mine, now)));
      done.push(folder);
    }
  } catch (e) {
    releaseOutputs(outputs);
    // Take only my names back out of the files already written, so no name stays held for a job that was never queued
    // and nothing anyone else saved is dropped.
    try {
      const again = read(done);
      for (const f of again.files) {
        const kept = withoutReservations(f.list, outputs);
        // Also written when the read dropped names whose files have appeared (changed), so those leave the file too.
        if (kept.length !== f.list.length || f.changed) writeAll(write, f.targets, reservationsText(kept));
      }
    } catch { /* best effort */ }
    return { saved: before.list, failed: `The new file names couldn't be saved in the output folder (${e instanceof Error ? e.message : String(e)}), so nothing was sent to Media Encoder. Make sure the folder can be written to, then try again.` };
  }
  return { saved: read(folders).list, failed: null };
}

/**
 * Gives names back in the saved files: the jobs for them were rejected. Returns a plain note when a file couldn't be freed
 * (the names stay held, which is safe), or an empty string. Each file is read again under the lock and only these names are
 * taken out, so names added by other panels stay.
 */
export function freeReserved(
  read: (folders: string[]) => FolderReservations,
  names: string[],
  write: (file: string, text: string) => void,
  lock: FolderLock = noLock,
): string {
  try {
    return lock(outputFolders(names), () => {
      const now = read(outputFolders(names));
      if (now.problem) return ` The names of the files that didn't go couldn't be freed in the saved list. ${now.problem}`;
      let note = "";
      for (const f of now.files) {
        const kept = withoutReservations(f.list, names);
        // After an FFmpeg run its file exists, so the read has already dropped its name (changed) and kept is the same
        // length: the file is still written, and an emptied list removes it (writeNamesFile).
        if (kept.length === f.list.length && !f.changed) continue;
        try { writeAll(write, f.targets, reservationsText(kept)); } catch (e) {
          note = ` The names of the files that didn't go couldn't be freed in the saved list (${e instanceof Error ? e.message : String(e)}).`;
        }
      }
      return note;
    });
  } catch (e) {
    return ` The names of the files that didn't go couldn't be freed in the saved list, because ${e instanceof Error ? e.message : String(e)}.`;
  }
}

/** For tests. */
export function clearQueued(): void {
  queued.clear();
}

export const NOTHING_TO_SEND_LINE = "Nothing to send to Media Encoder. Every file is left as it is.";

export const NO_ALPHA_CHECK_LINE = "Media Encoder needs FFmpeg too. FFmpeg checks each file for an alpha channel first, because the ProRes 422 copy would drop it.";

/**
 * The files to send, with free names. Skipped files (alpha included) stay out, and so do files whose
 * alpha check failed: they are listed in `unchecked`, so the panel can say why they didn't go.
 * Media Encoder always makes ProRes 422, so every name is a .mov, whatever container the run's HEVC copy would keep.
 */
export function mediaEncoderPlans(plans: FilePlan[], exists: (p: string) => boolean, unchecked: ReadonlySet<string>, saved: Iterable<string> = []): { send: FilePlan[]; unchecked: FilePlan[] } {
  const asMov = plans.filter((p) => !unchecked.has(p.source)).map((p) => ({ ...p, output: withExt(p.output, outputContainer(p.source, "prores").ext) }));
  const named = uniqueOutputs(asMov, takenOrQueued(exists, saved));
  return {
    send: named.filter((p) => !p.skip && !!p.rate && !!p.details && !!p.details.width && !!p.details.height),
    unchecked: plans.filter((p) => !p.skip && unchecked.has(p.source)),
  };
}

/**
 * Holds the final name of an FFmpeg conform in its folder's saved names file, before the encode starts, so another panel can't
 * queue a Media Encoder job for the same path while this one encodes. The check and the write happen under the folder lock.
 * Returns null when the name is held, or a plain line saying why the file must not be made (the caller then skips the encode).
 */
export function reserveForEncode(
  read: (folders: string[]) => FolderReservations,
  output: string,
  now: Date,
  write: (file: string, text: string) => void,
  lock: FolderLock = noLock,
): string | null {
  const folder = folderOf(output);
  try {
    return lock([folder], () => {
      const before = read([folder]);
      if (before.problem) return before.problem;
      if (before.list.some((r) => normalizePath(r.path) === normalizePath(output))) {
        return "Another project just took this file name for Media Encoder, so nothing was written. Try again.";
      }
      const f = before.files.find((x) => normalizePath(x.folder) === normalizePath(folder));
      try {
        writeAll(write, f ? f.targets : namesFiles(folder).write, reservationsText(withReservations(f ? f.list : [], [output], now)));
      } catch (e) {
        return `The new file name couldn't be saved in the output folder (${e instanceof Error ? e.message : String(e)}), so nothing was written.`;
      }
      reserveOutputs([output]);
      return null;
    });
  } catch (e) {
    return `Nothing was written, because ${e instanceof Error ? e.message : String(e)}. Try again in a moment.`;
  }
}

/** Gives back names held by reserveForEncode, in memory and in the saved files. A file that can't be freed keeps the name, which is safe. */
export function releaseAfterEncode(
  read: (folders: string[]) => FolderReservations,
  names: string[],
  write: (file: string, text: string) => void,
  lock: FolderLock = noLock,
): string {
  if (names.length === 0) return "";
  releaseOutputs(names);
  return freeReserved(read, names, write, lock);
}

/**
 * Writes the names files again without the names whose files have appeared. Each file is read again under the folder lock and
 * written only from that fresh read, so a name another panel added meanwhile stays. A lock that can't be taken is skipped; the next look tries again.
 */
export function cleanReservationFiles(
  read: (folders: string[]) => FolderReservations,
  seen: FolderReservations,
  write: (file: string, text: string) => void,
  lock: FolderLock = noLock,
): void {
  const stale = seen.files.filter((f) => f.changed);
  if (stale.length === 0) return;
  try {
    lock(stale.map((f) => f.folder), () => {
      const now = read(stale.map((f) => f.folder));
      if (now.problem) return;
      for (const f of now.files) {
        if (!f.changed) continue;
        try { writeAll(write, f.targets, reservationsText(f.list)); } catch { /* the next look tries again */ }
      }
    });
  } catch { /* the next look tries again */ }
}
