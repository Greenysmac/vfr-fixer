/**
 * Is the ExtendScript host the page's own version? After the panel's files are updated with Premiere still open, a
 * reloaded page can be talking to the old host (seen with a 0.6.0 page and a 0.5.8 host, which had no
 * removePanelTags, so a conform ran and no tags came off, with no error). The page asks at start and before a
 * conform; on a mismatch it loads its own host file again, as Premiere does when the panel opens, and asks once more.
 */

import { sameVersion } from "../../shared/version.mjs";

/** The one line the panel shows when the host is still another version: scan, tag and conform are off. */
export const HOST_UPDATE_LINE = "Quit and reopen Premiere to finish updating VFR Fixer.";

export interface HostDeps {
  /** The host's version; null when the host answered but has none (one from before 0.6.0, or none loaded). Throws when Premiere doesn't answer. */
  version(): Promise<string | null>;
  /** Load the panel's own host file again. */
  reload(): Promise<void>;
}

/**
 * "same": the host is the page's version. "reloaded": it wasn't, and loading the host file again fixed it.
 * "different": it still isn't. "unknown": Premiere didn't answer, so nothing is said and nothing is blocked.
 */
export type HostCheck = "same" | "reloaded" | "different" | "unknown";

export async function checkHost(expected: string, deps: HostDeps): Promise<HostCheck> {
  let found: string | null;
  try {
    found = await deps.version();
  } catch {
    return "unknown";
  }
  if (sameVersion(found, expected)) return "same";
  try {
    await deps.reload();
  } catch {
    // The second look says whether it took.
  }
  try {
    found = await deps.version();
  } catch {
    return "unknown";
  }
  return sameVersion(found, expected) ? "reloaded" : "different";
}

/** The host file's path for $.evalFile, from the extension folder CEP reports (a file URL). */
export function hostScriptPath(extDir: string): string {
  let p = decodeURIComponent(extDir.replace(/^file:\/\//, ""));
  // Windows: /C:/x becomes C:/x (ExtendScript's File takes forward slashes).
  p = p.replace(/^\/([A-Za-z]:)/, "$1");
  return p.replace(/[\\/]+$/, "") + "/jsx/index.js";
}
