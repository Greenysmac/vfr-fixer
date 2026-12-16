/**
 * Keeping the panel's search bin ("VFR Fixer", or "VFR Scanner" in a project tagged before 0.70) true to the tags.
 *
 * Premiere 26.5.3 (measured on copies of a test project) updates a search bin only when it hears about a
 * clip's metadata change. Tagging 23 clips in one quick run left the bin at
 * 10, 15 or 20; nothing changed after waiting 100 s. Saving a missing clip's
 * metadata again, one clip per ExtendScript call, brought it in, except the
 * last few saved, which Premiere held until one more save arrived. So after
 * Tag and Undo the panel compares the bin with the tags, re-saves what's off,
 * saves one listed clip to flush, and checks again.
 */

import { SEARCH_BIN_NAME } from "../../shared/search-bin-name";

export interface SearchBinStatus {
  projectId: string;
  hasBin: boolean;
  /** The bin's name in this project: "VFR Fixer", or "VFR Scanner" when an earlier version made it. */
  binName?: string;
  /** Clips outside the bin that carry the tag. */
  taggedCount: number;
  /** Clips the bin lists now. */
  listedCount: number;
  /** Tagged clips the bin doesn't list (nodeIds). */
  missing: string[];
  /** Clips the bin lists that no longer carry the tag (nodeIds). */
  stale: string[];
  /** A clip the bin lists, saved once more to push Premiere's held changes through. */
  flushNodeId: string | null;
}

export interface SettleDeps {
  status(projectIds: string[]): Promise<SearchBinStatus[]>;
  resave(projectId: string, nodeId: string): Promise<void>;
  wait(ms: number): Promise<void>;
}

export async function settleSearchBins(
  projectIds: string[],
  deps: SettleDeps,
  maxRounds = 4
): Promise<SearchBinStatus[]> {
  let statuses = await deps.status(projectIds);
  for (let round = 0; round < maxRounds; round++) {
    const off = statuses.filter((s) => s.hasBin && s.missing.length + s.stale.length > 0);
    if (off.length === 0) break;
    for (const s of off) {
      const todo = [...s.missing, ...s.stale];
      for (const nodeId of todo) await deps.resave(s.projectId, nodeId);
      await deps.resave(s.projectId, s.flushNodeId || todo[todo.length - 1]);
    }
    await deps.wait(300);
    statuses = await deps.status(projectIds);
  }
  return statuses;
}

/** One line for the panel: what the bin lists after the settle. Empty when no project has the bin. */
export function searchBinLine(statuses: SearchBinStatus[]): string {
  const withBin = statuses.filter((s) => s.hasBin);
  if (withBin.length === 0) return "";
  const tagged = withBin.reduce((n, s) => n + s.taggedCount, 0);
  const missing = withBin.reduce((n, s) => n + s.missing.length, 0);
  const names = Array.from(new Set(withBin.map((s) => s.binName || SEARCH_BIN_NAME)));
  const name = names.length === 1 ? names[0] : SEARCH_BIN_NAME;
  if (tagged === 0) return `The ${name} bin is empty; no clips carry the mark.`;
  if (missing === 0) {
    return tagged === 1
      ? `The ${name} bin lists the 1 marked clip.`
      : `The ${name} bin lists all ${tagged} marked clips.`;
  }
  return `The ${name} bin lists ${tagged - missing} of ${tagged} marked clips; Premiere hasn't listed the other ${missing} yet.`;
}
