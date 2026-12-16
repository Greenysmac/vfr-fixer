/**
 * Which project gets the new media, and the names of the copies.
 *
 *  by default the conform writes a duplicate project,
 * relinks the duplicate and opens only the duplicate, so the original is never
 * touched. Only a preference relinks the original, and then a backup is still
 * forced. New footage nobody has used yet conforms in
 * the open project, after the forced backup, so someone adding clips to a big
 * project isn't pushed into a separate one.
 *
 * Since 0.5.0 the user picks once, in the
 * first-run questions and Settings, and that answer holds for every run:
 * a new project linked to the new media (the default, and Premiere switches
 * to it), or this project relinked after a backup. New footage in a
 * big project is the case for the second answer.
 */
import { dirname, basename, stripExt, join } from "./paths";
import { hasRecord } from "./record";

export type ProjectMode = "in-place" | "duplicate";

const COPY_SUFFIX = "_linked to CFR media";

/** The project's name ends in "_linked to CFR media" (or that with " 2", " 3" after it). The name alone doesn't make it a conformed copy. */
export function hasCopyName(projectPath: string): boolean {
  const name = stripExt(basename(projectPath));
  // duplicatePath numbers a taken name " 2", " 3" and so on after the suffix.
  const bare = name.replace(/ \d+$/, "");
  return [name, bare].some((n) => n.length >= COPY_SUFFIX.length && n.indexOf(COPY_SUFFIX, n.length - COPY_SUFFIX.length) >= 0);
}

/**
 * The project is already a conformed copy: it has the copy's name and the record of its relinks is beside it (under
 * either name, recordFiles). A copy
 * whose Save As went through but whose relink never ran has no record, so it is treated as any other project.
 * `exists` says whether a file is on disk.
 */
export function isConformedCopy(projectPath: string, exists: (p: string) => boolean): boolean {
  return !!projectPath && hasCopyName(projectPath) && hasRecord(projectPath, exists);
}

/** A conformed copy is always relinked in place (after a backup), so no copy of a copy is made. */
export function projectMode(relinkThisProject: boolean, projectPath = "", exists: (p: string) => boolean = () => false): ProjectMode {
  return relinkThisProject || (projectPath !== "" && isConformedCopy(projectPath, exists)) ? "in-place" : "duplicate";
}

/** Next to the project: "<name>_linked to CFR media.prproj", the copy that gets the relink. */
export function duplicatePath(projectPath: string, exists: (p: string) => boolean = () => false): string {
  return free(projectPath, COPY_SUFFIX, exists);
}

/** Next to the project: "<name>_link to original VFR.prproj", the backup kept on the VFR media. */
export function backupPath(projectPath: string, exists: (p: string) => boolean = () => false): string {
  return free(projectPath, "_link to original VFR", exists);
}

/** The line the panel shows when the open project has never been saved. */
export const SAVE_FIRST_LINE = "Save the project first, then fix.";

function free(projectPath: string, suffix: string, exists: (p: string) => boolean): string {
  // An unsaved project has no path; dirname("") would put the copy at the drive's root.
  if (!projectPath || !projectPath.trim()) throw new Error(SAVE_FIRST_LINE);
  const dir = dirname(projectPath);
  const base = stripExt(basename(projectPath));
  let p = join(dir, `${base}${suffix}.prproj`);
  for (let n = 2; exists(p); n++) p = join(dir, `${base}${suffix} ${n}.prproj`);
  return p;
}
