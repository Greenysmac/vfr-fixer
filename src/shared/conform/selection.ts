/**
 * Which scan rows a fix covers: only the ticked ones.
 *
 * A file is made once for all its project items (buildPlan groups rows by path), but Premiere relinks by item. When
 * one media file is used by several project items and only some are ticked, the file is made for the ticked items,
 * and only those are relinked to it. The unticked items stay on the original file: they are passed to the relink as
 * held back, so relinkMedia gets the node IDs to move and never moves an unticked item without a word. The file then
 * isn't finished (finishedSources), and its unticked rows stay in the list; the ticked rows are done by clip
 * (finishedClipKey). Ticking a held-back row later and fixing again makes the file again, under a free name
 * (" (2)"), and relinks that item to it.
 */
import { normalizePath } from "./results";

export interface Choosable {
  id: string;
  path: string;
  selected: boolean;
}

/** The rows that are ticked. */
export function chosenRows<T extends Choosable>(rows: T[]): T[] {
  return rows.filter((r) => r.selected);
}

/**
 * For each file that has a ticked row, the node IDs of its unticked rows, by normalizePath of the file. Files with no
 * ticked row are not fixed at all, so they aren't listed.
 */
export function heldBackByPath(rows: Choosable[]): Record<string, string[]> {
  const chosen = new Set(rows.filter((r) => r.selected && !!r.path).map((r) => normalizePath(r.path)));
  const out: Record<string, string[]> = {};
  for (const r of rows) {
    if (r.selected || !r.path) continue;
    const k = normalizePath(r.path);
    if (!chosen.has(k)) continue;
    (out[k] = out[k] || []).push(r.id);
  }
  return out;
}
