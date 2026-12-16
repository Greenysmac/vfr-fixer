/**
 * Which files are done after a conform run, so the next run's list holds only
 * what is left: files that failed or were skipped. A file that relinked, or
 * that no clip in the project uses any more, is done.
 */
export const NO_CLIP_LINE = "No clip in the project uses this file any more.";

export interface FinishedStatus {
  source: string;
  state: string;
  detail: string;
  /** Some clips moved to the copy and some are still on the original. */
  partial?: boolean;
  /**
   * Clips of this file that were not ticked, so they were left on the original on purpose (node IDs). The file was
   * made for the ticked clips only; it isn't finished while any of these are still on the original.
   */
  heldBack?: string[];
  /** The clips the relink moved onto the new file (node IDs), when known. */
  relinkedIds?: string[];
}

/**
 * Source paths that need no further conform. A file with clips still on the original is not one of them, whether by
 * a relink that didn't take (partial) or because those clips were not ticked (heldBack).
 */
export function finishedSources(statuses: FinishedStatus[]): string[] {
  return statuses
    .filter((s) => (s.state === "relinked" && !s.partial && !(s.heldBack && s.heldBack.length > 0)) || (s.state === "skipped" && s.detail === NO_CLIP_LINE))
    .map((s) => s.source);
}

/**
 * The clips that are done although their file isn't: a file made for its ticked clips only, with other clips of the
 * same file left on the original. Each comes back with the IDs that now play the new file.
 */
export function finishedClips(statuses: FinishedStatus[]): Array<{ source: string; ids: string[] }> {
  return statuses
    .filter((s) => s.state === "relinked" && !s.partial && !!s.heldBack && s.heldBack.length > 0 && !!s.relinkedIds && s.relinkedIds.length > 0)
    .map((s) => ({ source: s.source, ids: s.relinkedIds! }));
}

/** finishedClips after a run: only a run that ended normally, with the project saved, finishes anything. */
export function finishedClipsAfterRun(statuses: FinishedStatus[], runCompleted: boolean): Array<{ source: string; ids: string[] }> {
  return runCompleted ? finishedClips(statuses) : [];
}

/**
 * What leaves the list after a run. Only a run that ended normally, with the project saved, finishes anything: when it
 * threw (a record that couldn't be written, a save that failed), the relinks aren't kept, so the files stay in the list.
 */
export function finishedAfterRun(statuses: FinishedStatus[], runCompleted: boolean): string[] {
  return runCompleted ? finishedSources(statuses) : [];
}

/** What a finished file is remembered by: the project and the source path, since two projects can use the same media path. */
export const finishedKey = (projectId: string, path: string): string => JSON.stringify([projectId, path]);

/** What one finished clip of an unfinished file is remembered by: the project, the source path and the clip's node ID. */
export const finishedClipKey = (projectId: string, path: string, id: string): string => JSON.stringify([projectId, path, id]);

/** Is this row done: its whole file, or the clip itself (finishedClipKey)? */
export function isFinishedRow(keys: ReadonlySet<string> | null | undefined, row: { projectId: string; path?: string | null; id: string }): boolean {
  if (!keys || !row.path) return false;
  return keys.has(finishedKey(row.projectId, row.path)) || keys.has(finishedClipKey(row.projectId, row.path, row.id));
}

/**
 * The finished set with `paths` added for `projectId`. When Premiere moved to a copy of the project, the rows moved with it,
 * so what was finished under `movedFrom` is finished under `projectId` now.
 */
export function addFinished(prev: ReadonlySet<string>, projectId: string, paths: string[], movedFrom: string | null = null, clips: Array<{ source: string; ids: string[] }> = []): Set<string> {
  const out = new Set<string>();
  prev.forEach((k) => {
    let moved = k;
    if (movedFrom && movedFrom !== projectId) {
      try {
        const v = JSON.parse(k);
        if (Array.isArray(v) && v[0] === movedFrom && typeof v[1] === "string") moved = JSON.stringify([projectId].concat(v.slice(1)));
      } catch { /* kept as it is */ }
    }
    out.add(moved);
  });
  for (const p of paths) out.add(finishedKey(projectId, p));
  for (const c of clips) for (const id of c.ids) out.add(finishedClipKey(projectId, c.source, id));
  return out;
}

/** The rows of one project that still need a conform. `finished` holds finishedKey(project, path) and finishedClipKey(project, path, id). */
export function rowsLeft<T extends { projectId: string; path?: string | null; id?: string }>(results: T[], projectId: string, finished: ReadonlySet<string>): T[] {
  return results.filter((r) => r.projectId === projectId && !(r.path && (finished.has(finishedKey(projectId, r.path)) || (r.id !== undefined && finished.has(finishedClipKey(projectId, r.path, r.id))))));
}
