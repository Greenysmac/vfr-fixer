/**
 * Free output names, counting what the project already points at. A name with no file on disk can still be
 * taken: an offline project item may point at it (a copy deleted since an earlier conform). Relinking another file
 * to that name would then look like the relink worked for items it never touched, so such a name is taken too.
 */
import { normalizePath } from "../../shared/conform/results";

/**
 * `assign` gives every file its name, treating names for which `taken` is true as used. This asks the project which of
 * those names have items on them, marks them taken and assigns again, until none are left. If the project can't be
 * asked, or the names are still not settled after 50 rounds, it throws (NAMES_UNCONFIRMED_LINE) rather than return unchecked names.
 */
/** The error claimFreeNames throws when Stop was clicked between two reads of the project. */
export function stoppedError(): Error {
  const e = new Error("Stopped.");
  (e as any).stopped = true;
  return e;
}

/** What Conform or Send to Media Encoder says when the project could not be asked which new names its items already use. */
export const NAMES_UNCONFIRMED_LINE = "Couldn't check the project for file names already in use, so nothing was started. Try again.";

export function isStopped(e: unknown): boolean {
  return !!e && (e as any).stopped === true;
}

export async function claimFreeNames<T extends { output: string }>(
  assign: (taken: (path: string) => boolean) => T[],
  itemsAt: (paths: string[]) => Promise<Record<string, string[]>>,
  isTaken: (path: string) => boolean = () => false,
  /** Checked before each read of the project; when true the call throws a stopped error (isStopped). */
  isCancelled: () => boolean = () => false,
): Promise<T[]> {
  const claimed = new Set<string>();
  const taken = (p: string) => isTaken(p) || claimed.has(normalizePath(p));
  let named = assign(taken);
  // Each round claims at least one more name, so this ends; the cap only guards against a project that answers oddly.
  // A name that was never confirmed free is not used: running out of rounds, or no answer, stops the caller.
  for (let round = 0; ; round++) {
    if (round >= 50) throw new Error(NAMES_UNCONFIRMED_LINE);
    if (isCancelled()) throw stoppedError();
    const outputs = named.map((x) => x.output);
    if (outputs.length === 0) break;
    let found: Record<string, string[]>;
    try { found = await itemsAt(outputs); } catch { throw new Error(NAMES_UNCONFIRMED_LINE); }
    if (isCancelled()) throw stoppedError();
    // An answer that isn't a table of paths can't confirm anything.
    if (!found || typeof found !== "object" || Array.isArray(found)) throw new Error(NAMES_UNCONFIRMED_LINE);
    let added = false;
    for (const o of outputs) {
      const items = found[o];
      if (Array.isArray(items) && items.length > 0 && !claimed.has(normalizePath(o))) { claimed.add(normalizePath(o)); added = true; }
    }
    if (!added) break;
    named = assign(taken);
  }
  return named;
}
