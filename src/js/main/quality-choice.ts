/**
 * Step 2, Fix: the quality choice in plain words. Each format gets a name, a one-line description and a size verdict
 * that says straight out whether it makes very big files, from the plan's estimate against the size of the original
 * files on disk ("Small files (HEVC)", "Not big"; "Editing files (ProRes 422)", "Very big files"); the tag and the line follow the numbers, never the format's name.
 *
 * Thresholds, by how the estimate compares with the originals (ratio = estimate / originals):
 * - up to 1.25: "Not big". Within a quarter of the originals reads as about the same size; HEVC estimates are rough
 *   by that much (encode.ts figures are the largest files measured for each kind).
 * - above 1.25 and below 3: "Bigger". Plainly bigger, but not the jump ProRes makes; HEVC lands here only when the
 *   originals were very small for their picture, and the line says so.
 * - 3 or more: "Very big files". Phone HEVC to ProRes 422 is typically 10 to 40 times; 3 times already fills a drive
 *   the originals fitted on with room to spare.
 */
import type { Codec } from "../../shared/conform/encode";
import type { FilePlan } from "../../shared/conform/plan";
import { needsChoice } from "../../shared/conform/plan";
import { gb } from "../../shared/conform/warnings";
import { normalizePath } from "../../shared/conform/results";

export const NOT_BIG_MAX = 1.25;
export const VERY_BIG_MIN = 3;

export type SizeVerdict = "not-big" | "bigger" | "very-big" | "unknown";

export interface QualityView {
  codec: Codec;
  /** "Small files (HEVC)", "Editing files (ProRes 422)". */
  name: string;
  /** One plain line on what the format is for. */
  description: string;
  /** "Not big", "Bigger", "Very big files", or null when the sizes aren't known. */
  tag: string | null;
  verdict: SizeVerdict;
  /** The estimate ("About 82 MB.", "About 18 GB, 29 times your originals."). */
  sizeLine: string;
  /** The description and the size in one line, as the panel shows them ("Looks like the original. About 82 MB."). */
  sub: string;
  /** The estimate in bytes, or null when not known. */
  estimateBytes: number | null;
  /** The originals' size on disk in bytes, or null when not known. */
  sourceBytes: number | null;
  chosen: boolean;
}

const NAMES: Record<Codec, string> = { hevc: "Small files (HEVC)", prores: "Editing files (ProRes 422)" };
const DESCRIPTIONS: Record<Codec, string> = { hevc: "Looks like the original.", prores: "For heavy color work." };

/** "40 times", "2.5 times": whole numbers from 10 up, one decimal below. */
function times(r: number): string {
  const n = r >= 10 ? String(Math.round(r)) : String(Math.round(r * 10) / 10);
  return `${n} times`;
}

/** The verdict for an estimate against the originals' size. Unknown when either is missing or zero. */
export function sizeVerdict(estimate: number | null, source: number | null): SizeVerdict {
  if (!estimate || !source || estimate <= 0 || source <= 0) return "unknown";
  const r = estimate / source;
  return r <= NOT_BIG_MAX ? "not-big" : r < VERY_BIG_MIN ? "bigger" : "very-big";
}

/**
 * The size line for one format, kept short: the tag carries the verdict. HEVC says more only
 * when it comes out bigger than the originals; ProRes says how many times the originals when it is bigger.
 */
export function sizeLine(codec: Codec, estimate: number | null, source: number | null): string {
  if (!estimate || estimate <= 0) return "Size not known yet.";
  const about = gb(estimate);
  const v = sizeVerdict(estimate, source);
  if (v === "unknown" || v === "not-big") return `About ${about}.`;
  const r = estimate / source!;
  return codec === "hevc"
    ? `About ${about}. Bigger than your originals, ${times(r)} their size.`
    : `About ${about}, ${times(r)} your originals.`;
}

const TAGS: Record<SizeVerdict, string | null> = { "not-big": "Not big", bigger: "Bigger", "very-big": "Very big files", unknown: null };

/**
 * The files a format's estimate counts: made, not left alone, and not waiting for an answer. The originals counted
 * against it are the same files, each once.
 */
function counted(plans: FilePlan[]): FilePlan[] {
  return plans.filter((p) => !p.skip && !needsChoice(p));
}

/**
 * The originals' total size for these plans, from `sizeOf` (fs stat). Null when any of them can't be read, so a part
 * total is never compared with a whole estimate.
 */
export function sourceTotal(plans: FilePlan[], sizeOf: (path: string) => number | null): number | null {
  const seen = new Set<string>();
  let total = 0;
  for (const p of plans) {
    const k = normalizePath(p.source);
    if (seen.has(k)) continue;
    seen.add(k);
    const n = sizeOf(p.source);
    if (typeof n !== "number" || !(n > 0)) return null;
    total += n;
  }
  return seen.size > 0 ? total : null;
}

/** A file's size from fs stat, or null. `req` is the panel's Node require. */
export function statSize(req: ((m: string) => any) | null | undefined): (path: string) => number | null {
  return (p) => {
    try { const n = req ? Number(req("fs").statSync(p).size) : NaN; return isFinite(n) ? n : null; } catch { return null; }
  };
}

/**
 * The two quality choices, HEVC first. `byCodec` are the same ticked files planned under each format (plansByCodec,
 * with HEVC made the way it is now). `detailsLoading`: the probes are still out, so no size is said yet.
 */
export function qualityChoices(o: { byCodec: Record<Codec, FilePlan[]>; sizeOf: (path: string) => number | null; chosen: Codec; detailsLoading?: boolean }): QualityView[] {
  return (["hevc", "prores"] as Codec[]).map((codec) => {
    const plans = counted(o.byCodec[codec] || []);
    const estimate = o.detailsLoading || plans.length === 0 ? null : plans.reduce((n, p) => n + (p.estimateBytes || 0), 0) || null;
    const source = plans.length === 0 ? null : sourceTotal(plans, o.sizeOf);
    const verdict = estimate === null ? "unknown" : sizeVerdict(estimate, source);
    const line = o.detailsLoading ? "Working out the size." : sizeLine(codec, estimate, source);
    return {
      codec,
      name: NAMES[codec],
      description: DESCRIPTIONS[codec],
      tag: TAGS[verdict],
      verdict,
      sizeLine: line,
      sub: `${DESCRIPTIONS[codec]} ${line}`,
      estimateBytes: estimate,
      sourceBytes: source,
      chosen: o.chosen === codec,
    };
  });
}
