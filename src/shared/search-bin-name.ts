/**
 * The name of the search bin the panel adds after tagging. Shared by the page and the ExtendScript host (ES3: plain
 * loops, no Array.indexOf).
 *
 * The panel was "VFR Scanner" before 0.70 and named its bin that. A project tagged by that build already has a
 * "VFR Scanner" bin, so every place that finds, checks or fills the bin takes either name, and a second bin is never
 * added next to the old one.
 */
export const SEARCH_BIN_NAME = "VFR Fixer";

/** Names the bin had in earlier versions. */
export const OLD_SEARCH_BIN_NAMES: string[] = ["VFR Scanner"];

/** True for the bin's name now or an earlier one. */
export function isSearchBinName(name: string): boolean {
  if (name === SEARCH_BIN_NAME) return true;
  for (let i = 0; i < OLD_SEARCH_BIN_NAMES.length; i++) if (name === OLD_SEARCH_BIN_NAMES[i]) return true;
  return false;
}

/**
 * Of a project's top-level bin names, the one that is the panel's search bin: the current name first, else an earlier
 * one. -1 when there is none. `names` are the names of the top-level bins in order.
 */
export function searchBinIndex(names: string[]): number {
  for (let i = 0; i < names.length; i++) if (names[i] === SEARCH_BIN_NAME) return i;
  for (let i = 0; i < names.length; i++) if (isSearchBinName(names[i])) return i;
  return -1;
}
