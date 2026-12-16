/**
 * The run-start refresh can change what a plan needs: a source replaced since the list was drawn may now need a choice
 * (another codec, or leave it), or bring a warning that stops the run. The user saw the list before the refresh, so anything
 * new is shown first and nothing is changed until they decide.
 */
import type { FilePlan } from "../../shared/conform/plan";
import { needsChoice as undecided } from "../../shared/conform/plan";
import type { Warning } from "../../shared/conform/warnings";

const needsChoice = (p: FilePlan): boolean => !p.skip && (undecided(p) || !p.rate);
const keyOf = (source: string, stamps: Record<string, string | null>): string => JSON.stringify([source, stamps[source] ?? null]);

/**
 * A plain line when the refreshed plans need a choice, or carry a stopping warning, that the user wasn't shown; null
 * when everything was already on the screen. A choice counts as shown when the same file, at the same stamp, was
 * listed as needing one. `button` is the one the user clicked, named in the line so they click it again.
 */
export function newGateLine(shown: { plans: FilePlan[]; stamps: Record<string, string | null>; warnings: Warning[] }, fresh: { plans: FilePlan[]; stamps: Record<string, string | null>; warnings: Warning[] }, button = "Conform files and project"): string | null {
  const seen = new Set(shown.plans.filter(needsChoice).map((p) => keyOf(p.source, shown.stamps)));
  const choices = fresh.plans.filter((p) => needsChoice(p) && !seen.has(keyOf(p.source, fresh.stamps)));
  if (choices.length > 0) {
    const what = choices.length === 1 ? `${choices[0].name} changed since the list was shown and now needs a choice` : `${choices.length} files changed since the list was shown and now need a choice`;
    return `${what}. Nothing was changed. Choose under "Files that need a choice", then click ${button} again.`;
  }
  const had = new Set(shown.warnings.filter((w) => w.level === "stop").map((w) => w.id));
  const stops = fresh.warnings.filter((w) => w.level === "stop" && !had.has(w.id));
  if (stops.length > 0) return `${stops[0].lead} ${stops[0].text} Nothing was changed.`;
  return null;
}
