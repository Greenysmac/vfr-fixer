/**
 * The words the panel shows at each step, kept apart from the React code so
 * every state's explanation can be tested. Each function returns one plain
 * sentence: what was found, what a button will change, what just changed.
 */

import { ApplyResult, MediaDetails, MetadataField, ScanResult, UndoBatch, UndoResult } from "../../shared/types";

/** Premiere's 16 default label names, in the order of label index 0 to 15. */
export const LABELS: Array<{ index: number; name: string; color: string }> = [
  { index: 0, name: "Violet", color: "#a28bdc" },
  { index: 1, name: "Iris", color: "#6d78d6" },
  { index: 2, name: "Caribbean", color: "#2fbf9b" },
  { index: 3, name: "Lavender", color: "#d58be0" },
  { index: 4, name: "Cerulean", color: "#3a9fd8" },
  { index: 5, name: "Forest", color: "#4a9a3c" },
  { index: 6, name: "Rose", color: "#e35a86" },
  { index: 7, name: "Mango", color: "#f0973a" },
  { index: 8, name: "Purple", color: "#9846c9" },
  { index: 9, name: "Blue", color: "#3a64d8" },
  { index: 10, name: "Teal", color: "#2fb0aa" },
  { index: 11, name: "Magenta", color: "#cc3bae" },
  { index: 12, name: "Tan", color: "#c9a37e" },
  { index: 13, name: "Green", color: "#4fb04f" },
  { index: 14, name: "Brown", color: "#8f5d34" },
  { index: 15, name: "Yellow", color: "#e2cf3a" },
];

export { SEARCH_BIN_NAME } from "../../shared/search-bin-name";
import { SEARCH_BIN_NAME } from "../../shared/search-bin-name";

export const FIELD_NAMES: Record<MetadataField, string> = {
  comment: "Comment",
  logNote: "Log Note",
  description: "Description",
};

export function labelName(index: number): string {
  const l = LABELS.find((x) => x.index === index);
  return l ? l.name : `label ${index}`;
}

export function plural(n: number, one: string, many?: string): string {
  return `${n} ${n === 1 ? one : many || one + "s"}`;
}

// --- Step 1: projects ---

/** Step 1 until Premiere first answers with its open projects. */
export const LOOKING_FOR_PROJECTS_LINE = "Looking for open projects.";

// --- Step 2: scan ---

export interface ScanSummaryInfo {
  totalVfr: number;
  uniquePaths: number;
  candidatesVisited: number;
  alreadyTagged: number;
  errors: number;
}

export interface ScanProgress {
  done: number;
  total: number;
}

/** A VFR row's chip: "10-bit", "12-bit", or "10-bit HDR" when the transfer is HLG or PQ; null on 8-bit or unknown. */
export function bitsChip(m: MediaDetails | null | undefined): string | null {
  if (!m || !m.bitDepth || m.bitDepth < 10) return null;
  const hdr = m.transfer === "HLG" || m.transfer === "PQ";
  return `${m.bitDepth}-bit${hdr ? " HDR" : ""}`;
}

// --- Step 3: tag ---

export interface TagChoice {
  field: MetadataField;
  label: boolean;
  labelIndex: number;
  searchBin: boolean;
}

/** What Mark them in the project will change. */
export function tagPreviewLine(
  selected: ScanResult[],
  choice: TagChoice,
  projectNames: string[],
  all: ScanResult[] = selected
): string {
  const toTag = selected.filter((r) => !r.tagged);
  if (toTag.length === 0) {
    if (all.length > 0 && all.every((r) => r.tagged)) return "Every clip here is already marked.";
    return selected.length > 0 ? "Every chosen clip is already marked." : "Choose at least one clip to mark.";
  }
  const label = choice.label ? ` and labels it ${labelName(choice.labelIndex).toLowerCase()}` : "";
  let line = `Adds [VFR] to each clip's ${FIELD_NAMES[choice.field]}${label}, so you can find them later.`;
  if (choice.searchBin) {
    const where = projectNames.length === 1 ? projectNames[0] : "each project";
    line += ` A search bin, ${SEARCH_BIN_NAME}, at the top of ${where} lists them.`;
  }
  return line;
}

/** Premiere takes about 1.3 s to write one clip's metadata (measured in Premiere 26.5.3), so tagging goes in small batches with a running count. */
export const TAG_BATCH_SIZE = 4;

export function tagProgressLine(done: number, total: number, undoing: boolean): string {
  const verb = undoing ? "Removing the mark from" : "Marking";
  return `${verb} clip ${Math.min(done + 1, total)} of ${total}. Premiere takes a second or two per clip.`;
}

/** Add up the results of several Tag batches into one. */
export function mergeApplyResults(parts: ApplyResult[]): ApplyResult {
  const out: ApplyResult = {
    taggedCount: 0,
    skippedAlreadyTagged: 0,
    skippedNoFrameRate: 0,
    labeledCount: 0,
    restorableCount: 0,
    errors: [],
    taggedItems: [],
    searchBin: { name: SEARCH_BIN_NAME, createdCount: 0, skippedCount: 0 },
  };
  for (const p of parts) {
    out.taggedCount += p.taggedCount;
    out.skippedAlreadyTagged += p.skippedAlreadyTagged;
    out.skippedNoFrameRate += p.skippedNoFrameRate;
    out.labeledCount = (out.labeledCount || 0) + (p.labeledCount || 0);
    out.restorableCount += p.restorableCount;
    out.errors.push(...p.errors);
    out.taggedItems!.push(...(p.taggedItems || []));
    if (p.searchBin) {
      out.searchBin.createdCount += p.searchBin.createdCount;
      out.searchBin.skippedCount += p.searchBin.skippedCount;
      // The host names the bin the project has: an earlier version's "VFR Scanner" bin is kept and used.
      if (p.searchBin.name) out.searchBin.name = p.searchBin.name;
    }
  }
  return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function tagButtonLabel(count: number, busy: boolean): string {
  if (busy) return "Marking";
  // The line beside it says what changes.
  void count;
  return "Mark them in the project";
}

/** What just changed after Tag. */
export function tagResultLine(result: ApplyResult, choice: TagChoice): string {
  const field = FIELD_NAMES[choice.field];
  const bits: string[] = [];
  if (result.taggedCount > 0) {
    const labeled = choice.label && (result.labeledCount ?? 0) > 0;
    const some = labeled && (result.labeledCount ?? 0) !== result.taggedCount ? ` on ${plural(result.labeledCount ?? 0, "clip")}` : "";
    bits.push(`Marked ${plural(result.taggedCount, "clip")}: [VFR] in ${field}${labeled ? `, ${labelName(choice.labelIndex).toLowerCase()} label${some}` : ""}.`);
  } else if (result.errors.length === 0) {
    bits.push("No clips were marked.");
  }
  if (result.searchBin && result.searchBin.createdCount > 0) {
    bits.push(`Added the ${result.searchBin.name || SEARCH_BIN_NAME} search bin at the top of the project.`);
  } else if (result.searchBin && result.searchBin.skippedCount > 0) {
    bits.push(`The ${result.searchBin.name || SEARCH_BIN_NAME} search bin was already there.`);
  }
  if (result.skippedAlreadyTagged > 0) {
    const n = result.skippedAlreadyTagged;
    bits.push(`${plural(n, "clip")} already had the mark and ${n === 1 ? "was" : "were"} left alone.`);
  }
  if (result.errors.length > 0) bits.push(`Couldn't mark ${plural(result.errors.length, "clip")}: ${result.errors[0].replace(/[.\s]+$/, "")}.`);
  return bits.join(" ");
}

export function undoExplainLine(count: number, field: MetadataField, labeled: boolean): string {
  const what = labeled ? `${FIELD_NAMES[field]} text and label` : `${FIELD_NAMES[field]} text`;
  const whose = count === 1 ? "this clip" : `these ${count} clips`;
  return `Undo puts back the ${what} ${whose} had before. It works until you close the panel. The search bin stays; with no marks it lists nothing.`;
}

export function undoResultLine(result: UndoResult, field: MetadataField, labeled = false): string {
  void field; void labeled;
  let line = `Mark removed from ${plural(result.restoredCount, "clip")}.`;
  if (result.skippedCount > 0) line += ` ${plural(result.skippedCount, "clip")} couldn't be found.`;
  if (result.errors.length > 0) line += ` ${result.errors[0]}`;
  return line;
}

/** True when the chosen projects are the same set as the scanned ones (order doesn't matter). */
export function sameProjects(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x)) && new Set(b).size === set.size;
}

// --- Step 4: the file list ---

export function exportExplainLine(pathCount: number, clipCount: number = pathCount): string {
  if (pathCount <= 0) return "Choose at least one clip to list its file.";
  // A file used by several clips is listed once.
  return pathCount < clipCount
    ? `A text file next to the project, with the ${plural(pathCount, "file")} behind these ${plural(clipCount, "clip")}.`
    : "A text file next to the project.";
}

export function savedListLine(pathCount: number, fileName: string, projectName: string): string {
  void pathCount;
  return `Saved ${fileName} next to ${projectName}.`;
}

/**
 * The rows chosen by default after a scan: every VFR clip, tagged or not. The tick says which clips are fixed, so a
 * clip tagged earlier is still chosen for fixing; Tag itself skips clips that already carry the tag.
 */
export function defaultSelection(results: ScanResult[]): ScanResult[] {
  return results.map((r) => ({ ...r, selected: true }));
}

/** Parse "FrameRate range: 18.394-30" into numbers for the range bar. */
export function parseRange(reason: string): { min: number; max: number } | null {
  const m = reason.match(/range:\s*([\d.]+)\s*-\s*([\d.]+)/i);
  if (!m) return null;
  const min = parseFloat(m[1]);
  const max = parseFloat(m[2]);
  if (!isFinite(min) || !isFinite(max)) return null;
  return { min, max };
}

/** Short rate text: 29.938 becomes 29.94, 30.000 becomes 30. */
export function shortRate(rate: string | number | null): string {
  if (rate === null || rate === undefined || rate === "") return "?";
  const n = typeof rate === "number" ? rate : parseFloat(rate);
  if (!isFinite(n)) return String(rate);
  return String(Math.round(n * 100) / 100);
}

/** The ids with `oldId` replaced by `newId` (no repeats), for when Premiere moves to a copy of the project. */
export function replaceProjectId(ids: string[], oldId: string, newId: string): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const next = id === oldId ? newId : id;
    if (out.indexOf(next) < 0) out.push(next);
  }
  return out;
}

/** The rows that belonged to `oldId` now belong to `newId`. */
export function moveRowsToProject<T extends { projectId: string }>(rows: T[], oldId: string, newId: string): T[] {
  return rows.map((r) => (r.projectId === oldId ? { ...r, projectId: newId } : r));
}

/**
 * The rows with each clip's Tagged chip set from what Premiere reports. `statuses` answers `asked` in order, so a clip
 * is matched by its project and ID (a copy of a project keeps the original's IDs). A row nobody asked about keeps its chip.
 */
export function withTagStatuses<T extends { id: string; projectId: string; tagged: boolean }>(
  rows: T[],
  asked: Array<{ nodeId: string; projectId: string }>,
  statuses: Array<{ nodeId: string; tagged: boolean }>
): T[] {
  const key = (projectId: string, id: string) => projectId + "\n" + id;
  const now = new Map<string, boolean>();
  asked.forEach((a, i) => {
    const s = statuses[i];
    if (s && s.nodeId === a.nodeId) now.set(key(a.projectId, a.nodeId), !!s.tagged);
  });
  return rows.map((r) => {
    const k = key(r.projectId, r.id);
    return now.has(k) && now.get(k) !== r.tagged ? { ...r, tagged: now.get(k)! } : r;
  });
}

/**
 * The Tag record after Premiere reported the clips' tags again (after a conform took the tags off the clips it
 * relinked). A clip reported untagged leaves the record, so Undo is offered only for tags that are still there. The
 * same record comes back when nothing changed, and null when no clip in it is still tagged.
 */
export function undoBatchWithTagsLeft(
  batch: UndoBatch | null,
  asked: Array<{ nodeId: string; projectId: string }>,
  statuses: Array<{ nodeId: string; tagged: boolean }>
): UndoBatch | null {
  if (!batch) return batch;
  const gone = new Set<string>();
  asked.forEach((a, i) => {
    const s = statuses[i];
    if (s && s.nodeId === a.nodeId && !s.tagged) gone.add(a.projectId + "\n" + a.nodeId);
  });
  const items = batch.items.filter((i) => !gone.has(i.projectId + "\n" + i.nodeId));
  if (items.length === batch.items.length) return batch;
  return items.length > 0 ? { ...batch, items } : null;
}

/** How often the project list is read again while nothing is running (A1). */
export const PROJECT_REFRESH_MS = 4000;

/**
 * The project list and the choice after Premiere lists its open projects again. A list with the same projects gives
 * back the very same arrays, so nothing downstream (the scan, the choices, a run's state) sees a change. Choices that
 * still exist are kept. A lone project is chosen for you only when the list itself changed (it just opened), so a
 * project you unticked stays unticked.
 */
export function nextProjectState<P extends { id: string; name: string; path: string; active?: boolean }>(
  prevProjects: P[],
  prevSelected: string[],
  list: P[],
  /**
   * `handPicked`: the person chose in the picker, and that choice stays until its projects close. `follow`: nothing
   * runs and no scan exists for the current choice, so the choice may follow Premiere's active project.
   */
  o: { handPicked?: boolean; follow?: boolean } = {}
): { projects: P[]; selected: string[] } {
  const sameList =
    prevProjects.length === list.length &&
    prevProjects.every((p, i) => p.id === list[i].id && p.name === list[i].name && p.path === list[i].path && !!p.active === !!list[i].active);
  const projects = sameList ? prevProjects : list;
  let selected = prevSelected.filter((id) => list.some((p) => p.id === id));
  const active = list.filter((p) => p.active)[0];
  if (active && o.follow && !o.handPicked) selected = [active.id];
  else if (active && selected.length === 0 && (!o.handPicked || prevSelected.length > 0)) selected = [active.id];
  else if (!sameList && selected.length === 0 && list.length === 1) selected = [list[0].id];
  if (selected.length === prevSelected.length && selected.every((id, i) => id === prevSelected[i])) selected = prevSelected;
  return { projects, selected };
}
