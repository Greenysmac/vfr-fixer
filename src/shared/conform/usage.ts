/**
 * A clip can be put into a sequence while a long encode runs. Right before the
 * first project change, the run reads the usage again and asks this which of
 * the finished files must stay on their originals.
 */
import type { ClipUsage, FilePlan } from "./plan";

export const NOW_USED_LINE = "Now used in a sequence, so it was left on the original. The new file is kept:";

/** The sources of planned files with a clip now in a sequence (any item on that path counts), while "Also conform clips in use" is off. */
export function nowInUseSources(plans: FilePlan[], usage: ClipUsage[], includeInUse: boolean, itemsBySource: Record<string, string[]> = {}): string[] {
  if (includeInUse) return [];
  const byNode = new Map(usage.map((u) => [u.nodeId, u]));
  const out: string[] = [];
  for (const p of plans) {
    const ids = p.clipIds.concat(itemsBySource[p.source] || []);
    const used = ids.some((id) => {
      const u = byNode.get(id);
      return !!u && (u.trackItems > 0 || u.inMulticam || u.inMerged);
    });
    if (used) out.push(p.source);
  }
  return out;
}
