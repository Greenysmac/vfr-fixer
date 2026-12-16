/**
 * Move a finished file to its final name without ever replacing a file another writer put there.
 * Used for FFmpeg's output and for the file the Mac metadata step writes.
 *
 * 1. A hard link fails with EEXIST when the name is taken, so it never replaces anything.
 * 2. Drives without hard links (exFAT, some network shares): the name is reserved with an exclusive
 *    create (flag "wx"), which also fails when the name is taken. Only then is the file renamed over
 *    that placeholder, which this call created and owns.
 *
 * Only `from` and a placeholder this call made are ever removed or replaced.
 */
export type PlaceResult = { ok: true } | { ok: false; taken: boolean; error: string };

export function moveIntoPlace(fs: any, from: string, to: string): PlaceResult {
  try {
    fs.linkSync(from, to);
    try { fs.unlinkSync(from); } catch (_) { /* the final name is in place; a leftover private file is harmless */ }
    return { ok: true };
  } catch (e: any) {
    if (e && e.code === "EEXIST") return { ok: false, taken: true, error: `A file is already at ${to}.` };
    // No hard links here: reserve the name instead.
  }
  try {
    fs.closeSync(fs.openSync(to, "wx"));
  } catch (e: any) {
    if (e && e.code === "EEXIST") return { ok: false, taken: true, error: `A file is already at ${to}.` };
    return { ok: false, taken: false, error: e && e.message ? e.message : String(e) };
  }
  try {
    fs.renameSync(from, to);
    return { ok: true };
  } catch (e: any) {
    try { fs.unlinkSync(to); } catch (_) { /* the empty placeholder this call made */ }
    return { ok: false, taken: false, error: e && e.message ? e.message : String(e) };
  }
}
