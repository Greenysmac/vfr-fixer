/**
 * What each VFR file will be made as, shown at the scan: a mark at the end of each row's rate
 * block and one sentence at the end of the Scan step's line. Both come from the plan the Conform step builds
 * (buildPlan) with the stored format pick, so they always say what Conform will do. Nothing is picked here.
 */
import type { ScanResult } from "../../shared/types";
import type { ProbeResult } from "../../shared/conform/encode";
import { buildPlan, needsChoice } from "../../shared/conform/plan";
import type { FilePlan } from "../../shared/conform/plan";
import { normalizePath } from "../../shared/conform/results";
import type { PanelSettings } from "../lib/settings";
import { preselectedCodec } from "./codec-choice";
import type { ProbeState } from "./useMachine";

/** A row's mark: made as HEVC, made as ProRes 422, the file needs an answer at Fix, or the plan leaves it as it is. */
export type FormatMark = "hevc" | "prores" | "choose" | "left";

/** The plans the Conform step built for one project, as it reports them. */
export interface ReportedPlans {
  projectId: string;
  plans: FilePlan[];
}

/** The mark for a file's plan; null when there is no plan (a row now playing its CFR copy). */
export function markOf(p: FilePlan | null | undefined): FormatMark | null {
  if (!p) return null;
  if (p.skip) return "left";
  if (needsChoice(p)) return "choose";
  return p.codec;
}

/**
 * Each row's plan, by row id. Rows of the project the Conform step reported use its plans (usage, alpha and sound
 * included once it has read them); every other row uses a plan built here the same way, with the stored pick, before
 * Conform knows more. `skipIds` (rows now playing their CFR copies) get no plan.
 */
export function rowPlans(rows: ScanResult[], settings: PanelSettings, probe: ProbeResult | null, reported: ReportedPlans | null, skipIds: ReadonlySet<string> = new Set()): Map<string, FilePlan> {
  const out = new Map<string, FilePlan>();
  const live = rows.filter((r) => !skipIds.has(r.id));
  const byProject = new Map<string, ScanResult[]>();
  for (const r of live) byProject.set(r.projectId, [...(byProject.get(r.projectId) || []), r]);
  const conformSettings = { codec: preselectedCodec(settings, probe), destination: settings.folder, layout: settings.layout, includeInUse: false, hevcMode: settings.hevcMode };
  for (const [projectId, list] of byProject) {
    const base = buildPlan({ results: list, usage: [], settings: conformSettings, probe });
    const theirs = reported && reported.projectId === projectId ? reported.plans : [];
    for (const r of list) {
      const p = theirs.find((x) => x.clipIds.indexOf(r.id) >= 0) || base.find((x) => x.clipIds.indexOf(r.id) >= 0);
      if (p) out.set(r.id, p);
    }
  }
  return out;
}

export interface FormatCounts {
  hevc: number;
  prores: number;
  choose: number;
  /** Files the plan leaves as they are. */
  left: number;
}

/** Files, not clips: each media file once, by its path, with its plan's mark. */
export function countFiles(rows: ScanResult[], plans: Map<string, FilePlan>): FormatCounts {
  const seen = new Set<string>();
  const c: FormatCounts = { hevc: 0, prores: 0, choose: 0, left: 0 };
  for (const r of rows) {
    const p = plans.get(r.id);
    if (!p) continue;
    const k = normalizePath(p.source);
    if (seen.has(k)) continue;
    seen.add(k);
    c[markOf(p) || "left"] += 1;
  }
  return c;
}

/**
 * Where the test stands for the sentence: "tested" (a result is in use), "testing" (running, no result yet) or
 * "untested" (never tested, or the test failed with no result kept). Conform makes ProRes 422 until there is a result.
 */
export type TestStand = "tested" | "testing" | "untested";

export function testStand(probe: ProbeResult | null, state: ProbeState | undefined): TestStand {
  if (probe) return "tested";
  return state === "checking" ? "testing" : "untested";
}

const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);
const newFiles = (n: number) => (n === 1 ? "1 new file" : `${n} new files`);
/** The quality names Fix and Settings use. */
const NAMES = { hevc: "Small files (HEVC)", prores: "Editing files (ProRes 422)" };

/**
 * The sentence under the Scan verdict, with a leading space; "" when no file is counted. `pickedProRes`: ProRes 422 is
 * the stored pick, so the test changes nothing and the untested wording isn't used. Files in a sequence that are left
 * as they are don't belong in `c.left`: the line under the Next button already says so.
 */
export function formatSentence(c: FormatCounts, stand: TestStand, pickedProRes: boolean, placeWord: string): string {
  const total = c.hevc + c.prores + c.choose + c.left;
  if (total === 0) return "";
  // Before a test result, every file is made as ProRes 422 and HEVC waits for the test.
  const waiting = stand !== "tested" && !pickedProRes && c.prores > 0 && c.hevc === 0;
  const until = waiting ? ` until this ${placeWord} is tested` : "";
  const tail = !waiting ? "" : stand === "testing" ? ` ${NAMES.hevc} opens when the test ends.` : ` ${NAMES.hevc} needs the test.`;
  const made = c.hevc + c.prores;
  let lead = "";
  if (c.hevc && c.prores) lead = `${newFiles(made)}: ${c.hevc} as ${NAMES.hevc} and ${c.prores} as ${NAMES.prores}`;
  else if (made) lead = `${newFiles(made)}, ${c.hevc ? NAMES.hevc : NAMES.prores}${until}`;
  const rest: string[] = [];
  if (c.choose) rest.push(c.choose === 1 ? "1 needs an answer at Fix" : `${c.choose} need an answer at Fix`);
  if (c.left) rest.push(c.left === 1 ? "1 is left as it is" : `${c.left} are left as they are`);
  if (lead) return ` ${lead}${rest.length ? "; " + rest.join(" and ") : ""}.${tail}`;
  if (total === 1) return c.choose ? " It needs an answer at Fix." : " It is left as it is.";
  if (c.left === total) return ` All ${total} files are left as they are.`;
  if (c.choose === total) return ` All ${total} files need an answer at Fix.`;
  // Some need a choice and the rest are left alone: the first count names the files.
  return ` ${files(c.choose)} ${c.choose === 1 ? "needs" : "need"} an answer at Fix and ${c.left === 1 ? "1 is left as it is" : `${c.left} are left as they are`}.`;
}
