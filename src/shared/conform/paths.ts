/**
 * Path helpers that work on Mac and Windows paths without Node's path module (shared with tests).
 * A backslash separates folders only in a Windows path (drive letter, network prefix, or the panel running on Windows,
 * as in results.ts). On a Mac it is a legal character in a file name.
 */
import { isWindowsPath } from "./results";

/** The class of separator characters for this path. */
function sepClass(p: string): RegExp {
  return isWindowsPath(p) ? /[\\/]/ : /\//;
}
/** The last separator's index in `p`, or -1. */
function lastSep(p: string): number {
  return isWindowsPath(p) ? Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) : p.lastIndexOf("/");
}
export function sepOf(p: string): "/" | "\\" {
  return isWindowsPath(p) && p.indexOf("\\") >= 0 && p.indexOf("/") < 0 ? "\\" : "/";
}
export function dirname(p: string): string {
  const i = lastSep(p);
  return i <= 0 ? p.substring(0, i + 1) : p.substring(0, i);
}
export function basename(p: string): string {
  return p.substring(lastSep(p) + 1);
}
export function stripExt(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.substring(0, i) : name;
}
export function join(dir: string, ...parts: string[]): string {
  const s = sepOf(dir);
  const win = isWindowsPath(dir);
  const edge = win ? /^[\\/]+|[\\/]+$/g : /^\/+|\/+$/g;
  let out = dir.replace(win ? /[\\/]+$/ : /\/+$/, "");
  for (const p of parts) if (p) out += s + p.replace(edge, "");
  return out;
}
/** A network path's root, "\\\\server\\share" (or with forward slashes), or "" when the path isn't one. */
export function uncRoot(p: string): string {
  const m = p.match(/^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/);
  if (!m) return "";
  const s = sepOf(p);
  return s + s + m[1] + s + m[2];
}
/** The folders of a path, top first. A drive or leading slash is the first piece; a network share is one piece, "\\\\server\\share". */
function parts(p: string): string[] {
  const root = uncRoot(p);
  const sep = sepClass(p);
  if (root) return [root, ...p.substring(root.length).split(sep).filter((x) => x !== "")];
  return p.split(sep).filter((x, i) => x !== "" || i === 0);
}
/** The deepest folder every path sits under, or "" when they share none (two Windows drives, two shares). */
export function commonDir(paths: string[]): string {
  if (paths.length === 0) return "";
  const dirs = paths.map((p) => parts(dirname(p)));
  const first = dirs[0];
  let n = first.length;
  for (const d of dirs) {
    let i = 0;
    while (i < n && i < d.length && d[i].toLowerCase() === first[i].toLowerCase()) i++;
    n = i;
  }
  if (n === 0) return "";
  const s = sepOf(paths[0]);
  const out = first.slice(0, n).join(s);
  return out === "" ? s : out;
}
/** `p`'s folder relative to `root`, using `p`'s separator; drive letters become a folder ("C"), a share becomes "server\\share". */
export function relativeDir(root: string, p: string): string {
  const d = dirname(p);
  const lead = isWindowsPath(p) ? /^[\\/]+/ : /^\/+/;
  const tail = isWindowsPath(p) ? /[\\/]+$/ : /\/+$/;
  if (root && d.toLowerCase().indexOf(root.toLowerCase()) === 0) {
    const rest = d.substring(root.length);
    if (rest === "" || lead.test(rest)) return rest.replace(lead, "");
  }
  const unc = uncRoot(d);
  if (unc) return (unc.replace(lead, "") + d.substring(unc.length)).replace(tail, "");
  return d.replace(/^([A-Za-z]):/, "$1").replace(lead, "");
}
/** Is the path on the start-up drive? Mac: not under /Volumes. Windows: drive C. */
export function onSystemDrive(p: string): boolean {
  if (uncRoot(p)) return false;
  if (/^[A-Za-z]:/.test(p)) return p[0].toUpperCase() === "C";
  return p.indexOf("/Volumes/") !== 0;
}
