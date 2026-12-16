/**
 * Save As for the duplicate conform. Premiere can end up on the new project even when its Save As
 * reports a failure or the call times out, so the project it is on afterwards is passed to
 * `onSwitched` before anything is thrown. The panel then follows Premiere to that project.
 */
import { basename } from "../../shared/conform/paths";
import { samePath } from "../../shared/conform/results";

export interface SaveAsBridge {
  saveProjectAs(projectId: string, path: string): Promise<{ ok: boolean; path: string; name: string }>;
  getOpenProjects(timeoutMs?: number): Promise<Array<{ id: string; name: string; path: string }>>;
}

/**
 * How long the look at the open projects after a Save As that gave no answer may take. Premiere runs scripts one
 * at a time, so this call waits for the Save As itself to end, which can take longer than the Save As call's own limit.
 */
export const AFTER_SAVE_AS_TIMEOUT_MS = 30 * 60 * 1000;

const KEPT = "The new media files are kept.";
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function saveCopyAs(bridge: SaveAsBridge, projectId: string, path: string, onSwitched: (projectId: string) => void): Promise<{ projectId: string; name: string }> {
  const name = basename(path);
  let r: { ok: boolean; path: string; name: string };
  try {
    r = await bridge.saveProjectAs(projectId, path);
  } catch (e) {
    // No answer, or an error. Premiere runs scripts one at a time, so this list waits for the Save As to end.
    let open: Array<{ id: string; name: string; path: string }> | null = null;
    try {
      open = await bridge.getOpenProjects(AFTER_SAVE_AS_TIMEOUT_MS);
    } catch {
      open = null;
    }
    if (!open) {
      throw new Error(`Premiere's Save As didn't finish cleanly (${why(e)}), and the panel couldn't see which project is open, so nothing was relinked. Check which project Premiere has open before you run it again. ${KEPT}`);
    }
    const copy = open.find((p) => samePath(p.path, path));
    const original = open.find((p) => p.id === projectId);
    if (copy && !original) {
      // The copy was saved and Premiere moved to it: carry on there.
      onSwitched(copy.id);
      return { projectId: copy.id, name: copy.name };
    }
    throw new Error(`Premiere couldn't save the copy of the project as ${name} (${why(e)}), so nothing was relinked and the project is as it was. ${KEPT}`);
  }
  const now = String(r.path || "");
  if (!r.ok && !now) {
    // No path in the answer: the project the call was made on no longer reads (seen with a second project open).
    // The open projects say whether Premiere moved to the copy.
    let open: Array<{ id: string; name: string; path: string }> = [];
    try { open = await bridge.getOpenProjects(); } catch { open = []; }
    const copy = open.find((p) => samePath(p.path, path));
    if (copy && !open.some((p) => p.id === projectId)) {
      onSwitched(copy.id);
      return { projectId: copy.id, name: copy.name };
    }
  }
  const onCopy = !!now && samePath(now, path);
  // Follow Premiere only to the copy that was asked for. Any other project is not one the panel scanned.
  if (onCopy && now !== projectId) onSwitched(now);
  if (!onCopy && now && now !== projectId) {
    throw new Error(`Premiere didn't save the copy of the project as ${name}. It has ${basename(now)} open, which is not the project that was scanned, so the panel stayed on the old project and nothing was relinked. ${KEPT}`);
  }
  if (!r.ok) {
    if (onCopy) {
      throw new Error(`Premiere reported a problem saving the copy of the project as ${name}. It now has ${basename(now)} open. Nothing was relinked. ${KEPT}`);
    }
    throw new Error(`Premiere couldn't save the copy of the project as ${name}, so nothing was relinked and the project is as it was. ${KEPT}`);
  }
  return { projectId: now, name: r.name };
}
