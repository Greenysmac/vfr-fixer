/**
 * How to read what Premiere's ExtendScript calls return. Project.saveAs and
 * ProjectItem.changeMediaPath document their results differently across
 * versions (true/false in some, 0 or an error code in others), so only true
 * or 0 counts as success, and the new path is read back to be sure.
 * Kept free of anything modern: the ExtendScript build bundles this file.
 */

/**
 * The call did not report a failure. false, a nonzero number or a non-empty
 * string (an error message) is a failure. true, 0, undefined and null are not.
 */
export function callDidNotFail(returned: any): boolean {
  if (returned === false) return false;
  if (typeof returned === "number") return returned === 0;
  if (typeof returned === "string") return returned === "";
  return true;
}

let windowsHost = false;

/** Tell the path code the panel runs on Windows, where every path is a Windows path. Set once at start. */
export function setWindowsHost(on: boolean): void {
  windowsHost = on;
}

/**
 * A Windows path: it starts with a drive letter (X:) or a network prefix (\\ or //), or the panel runs on Windows.
 * Only these compare without case and with backslashes read as slashes. A backslash alone doesn't make a path
 * Windows: on a Mac it is a legal character in a file name.
 */
export function isWindowsPath(p: string): boolean {
  return windowsHost || /^[A-Za-z]:/.test(p) || /^(\\\\|\/\/)[^\\\/]/.test(p);
}

/**
 * A path made comparable: one slash style, no doubled or trailing slashes (a leading \\ or // network
 * prefix stays), and no case on Windows paths. Every place that matches a path Premiere reports
 * against one the panel asked for (relink, the read-back, the record, put-back) uses this key.
 */
export function normalizePath(p: any): string {
  const raw = String(p === null || p === undefined ? "" : p);
  const win = isWindowsPath(raw);
  let s = win ? raw.replace(/\\/g, "/") : raw;
  const unc = /^\/\/[^\/]/.test(s);
  s = s.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  s = unc ? "/" + s : s;
  return win ? s.toLowerCase() : s;
}

/**
 * A path in the form Premiere takes. On Windows, changeMediaPath (and the other calls that take a path) refuse
 * forward slashes ("The importer reported a generic error"), and the folder picker hands back forward slashes,
 * so a Windows path gets backslashes, one per separator, keeping the two of a network prefix. A Mac path is
 * returned as it is: a backslash there is part of a file name. Every path ppro.ts hands to Premiere goes through this.
 */
export function premierePath(p: any): string {
  const raw = String(p === null || p === undefined ? "" : p);
  if (!isWindowsPath(raw)) return raw;
  const unc = /^[\\\/]{2}[^\\\/]/.test(raw);
  const s = raw.replace(/\//g, "\\").replace(/\\{2,}/g, "\\");
  return unc ? "\\" + s : s;
}

/**
 * A path as the panel shows it to the user: on Windows with backslashes, the way Explorer and Premiere show paths
 * there (the folder picker hands back forward slashes). A Mac path is shown as it is. Display only.
 */
export function shownPath(p: any): string {
  return premierePath(p);
}

export function samePath(a: any, b: any): boolean {
  const x = normalizePath(a);
  return x !== "" && x === normalizePath(b);
}

/** Save As worked: the call did not report a failure, and the project now sits at the path that was asked for. */
export function saveAsWorked(returned: any, requestedPath: string, projectPathNow: any): boolean {
  return callDidNotFail(returned) && samePath(projectPathNow, requestedPath);
}

/** A relink worked: the call did not report a failure, and the clip now reports the new media path. */
export function relinkWorked(returned: any, requestedPath: string, mediaPathNow: any): boolean {
  return callDidNotFail(returned) && samePath(mediaPathNow, requestedPath);
}
