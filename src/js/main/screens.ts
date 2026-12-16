/**
 * The 0.70 screens' small logic, kept apart from the drawing so tests can read it: which step shows, the panel width
 * classes, Premiere's panel color, the frame-timing strip, and each clip row's words in the Scan, Fixing and Done
 * lists.
 */
import type { FilePlan } from "../../shared/conform/plan";
import { IN_SEQUENCES_SKIP, needsChoice } from "../../shared/conform/plan";
import type { MediaDetails, ScanResult } from "../../shared/types";
import { targetRate } from "../../shared/conform/rates";
import { parseRange, shortRate, bitsChip } from "./flow";

/** The main path after a scan: the clip list, the Fix choices (and the run), the Done record. */
export type FlowView = "scan" | "fix" | "done";

/** The steps bar's current step: 0 Scan, 1 Fix (also while fixing), 2 Done. */
export function stepIndex(view: FlowView): 0 | 1 | 2 {
  return view === "done" ? 2 : view === "fix" ? 1 : 0;
}

/**
 * The view after something happened. A run that reached the project opens Done; a new scan, a put-back or results
 * that belong to other projects go back to the clips; nothing else moves the view.
 */
export type FlowEvent = "next" | "back" | "finished" | "rescanned" | "fix-more";
export function nextView(v: FlowView, e: FlowEvent): FlowView {
  switch (e) {
    case "next": return v === "scan" ? "fix" : v;
    case "back": return v === "fix" ? "scan" : v;
    case "finished": return "done";
    case "rescanned": return "scan";
    case "fix-more": return v === "done" ? "fix" : v;
  }
  return v;
}

export type WidthClass = "is-narrow" | "is-mid" | "is-wide";
/** Narrow under 480 px, mid under 900, wide from 900. */
export function widthClass(w: number): WidthClass {
  // Wide from 880: a 900 panel measures 890 with its scrollbar, and should be wide.
  return w < 480 ? "is-narrow" : w < 880 ? "is-mid" : "is-wide";
}

/**
 * The width the layout goes by: the panel's outer width, not its padded inner width (a 900 panel's
 * root has 12 px of padding each side, so its content box was 876 and stayed mid). The document element's clientWidth
 * is the panel less any scrollbar; without one, the root's border box; without that, the window.
 */
export function panelWidth(
  doc: { documentElement?: { clientWidth?: number } | null } | null | undefined,
  el: { getBoundingClientRect(): { width: number } } | null | undefined,
  win?: { innerWidth?: number } | null,
): number {
  const d = doc && doc.documentElement ? doc.documentElement.clientWidth || 0 : 0;
  if (d > 0) return d;
  const b = el ? el.getBoundingClientRect().width : 0;
  if (b > 0) return b;
  return win && win.innerWidth ? win.innerWidth : 0;
}

export const FALLBACK_GROUND = "#1D1D1D";
export const FALLBACK_FONTS = `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;

/**
 * The ground color from Premiere's appSkinInfo (panelBackgroundColor.color, 0 to 255 each). A light theme keeps the
 * dark design (#1D1D1D): the panel's colors are made for a dark ground. Null info gives the fallback.
 */
export function groundFromSkin(skin: any): string {
  try {
    const c = skin && skin.panelBackgroundColor && skin.panelBackgroundColor.color;
    if (!c) return FALLBACK_GROUND;
    const ch = [c.red, c.green, c.blue].map((v: any) => Math.round(Number(v)));
    if (ch.some((v) => !isFinite(v) || v < 0 || v > 255)) return FALLBACK_GROUND;
    // Relative luminance, roughly: above a mid grey is a light theme.
    const lum = (0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]) / 255;
    if (lum > 0.3) return FALLBACK_GROUND;
    return "#" + ch.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  } catch {
    return FALLBACK_GROUND;
  }
}

/** Premiere's base font family first, then the design's font stack. */
export function fontsFromSkin(skin: any): string {
  const f = skin && typeof skin.baseFontFamily === "string" ? skin.baseFontFamily.trim() : "";
  if (!f || /[;{}<>]/.test(f)) return `"Adobe Clean", ${FALLBACK_FONTS}`;
  return `"${f.replace(/"/g, "")}", "Adobe Clean", ${FALLBACK_FONTS}`;
}

/** A stable number from a name, for the strip's ticks. */
export function seedOf(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 233280;
  return h || 1;
}

/**
 * The x positions of the strip's ticks: even for steady video, uneven for video whose frame timing wanders. A drawing,
 * not a measurement: the same name always draws the same strip.
 */
export function stripTicks(seed: number, steady: boolean, width: number, n: number): number[] {
  const gaps: number[] = [];
  let r = seed;
  for (let i = 0; i < n - 1; i++) {
    r = (r * 9301 + 49297) % 233280;
    gaps.push(steady ? 1 : 0.35 + (r / 233280) * 1.6);
  }
  const total = gaps.reduce((a, b) => a + b, 0);
  const out: number[] = [];
  let x = 1.5;
  for (let j = 0; j < n; j++) {
    out.push(Math.round(x * 10) / 10);
    if (j < n - 1) x += (gaps[j] / total) * (width - 3);
  }
  return out;
}

/** "30 fps, dips to 18", "30 fps, varies" or "29.94 fps, varies". */
export function rateLine(r: { frameRate: string | null; reason: string; media?: MediaDetails }): string {
  const t = targetRate(r.media);
  const fps = t ? t.label : shortRate(r.frameRate);
  const parsed = parseRange(r.reason);
  // MediaInfo's lowest rate when the scan kept it; otherwise the range in the scan's reason.
  const range = r.media && r.media.frameRateMin && r.media.frameRateMin > 0 ? { min: r.media.frameRateMin } : parsed;
  if (range && range.min > 0 && (!t || range.min < t.rate - 0.5)) return `${fps} fps, dips to ${Math.round(range.min)}`;
  return `${fps} fps, varies`;
}

/** "Now a steady 30 fps", or "Now steady" without a rate. */
export function steadyLine(r: { frameRate: string | null; media?: MediaDetails }): string {
  const t = targetRate(r.media);
  return t ? `Now a steady ${t.label} fps` : "Now steady";
}

export type RowTone = "need" | "skip" | "wait" | "now" | "done" | "fail" | "fine";

export interface RowView {
  id: string;
  name: string;
  /** "30 fps, dips to 18". */
  sub: string;
  /** "10-bit HDR", or null. */
  chip: string | null;
  /** "In a sequence", shown beside the 10-bit chip when the clip is in a sequence and will be fixed. */
  seqChip: boolean;
  state: string;
  tone: RowTone;
  /** A detail under the row (why it failed, or was left), or "". */
  detail: string;
  /** The tick box shows (Scan only), and whether it is ticked. */
  checkable: boolean;
  checked: boolean;
  /** 0 to 1 while this file is being made, else null. */
  fraction: number | null;
  /** The strip is drawn steady (fixed). */
  steady: boolean;
  /** The clip carries VFR Fixer's tag (More with these clips, Tag). */
  tagged: boolean;
}

/** A clip on a later run's list whose file an earlier run fixed. */
export const FIXED_BEFORE_DETAIL = "It already plays a fixed copy.";

export interface RunStatusLite {
  source: string;
  state: string;
  detail: string;
  fraction: number;
  /** Some clips of the file still play the original after the relink. */
  partial?: boolean;
  /** Clips of the file that were not ticked (node IDs). */
  heldBack?: string[];
  /** The clips the relink moved onto the new file (node IDs), when known. */
  relinkedIds?: string[];
}

/**
 * One clip row. `plan` is the row's plan (from the Fix step when it has read the project, else a first guess);
 * `fixed` the row now plays its new file; `status` the run's state for its file while fixing or after.
 */
export function rowView(r: ScanResult, o: { mode: "scan" | "fixing" | "done"; plan?: FilePlan | null; fixed?: boolean; status?: RunStatusLite | null }): RowView {
  const base = { id: r.id, name: r.name, chip: bitsChip(r.media), detail: "", fraction: null as number | null, seqChip: false, tagged: !!r.tagged };
  const inSeqSkip = !!o.plan && o.plan.skip === IN_SEQUENCES_SKIP;
  const inSeq = !!o.plan && o.plan.inUse;
  // A clip that plays a fixed copy: on Scan, and on a later run's Fixing and Done when that run didn't touch its file
  // (its status then says what happened). Without this, the next run's Done said Left as it is.
  if (o.fixed && (o.mode === "scan" || !o.status)) return { ...base, sub: steadyLine(r), state: "Fixed", tone: "done", detail: o.mode === "scan" ? "" : FIXED_BEFORE_DETAIL, checkable: false, checked: false, steady: true };
  if (o.mode === "scan") {
    if (inSeqSkip) return { ...base, sub: "Already used in a sequence", state: "In a sequence", tone: "skip", checkable: false, checked: false, steady: false };
    if (!r.selected) return { ...base, sub: rateLine(r), state: "Skipped", tone: "skip", checkable: true, checked: false, steady: false };
    if (o.plan && needsChoice(o.plan)) return { ...base, seqChip: inSeq, sub: rateLine(r), state: "Needs an answer", tone: "need", checkable: true, checked: true, steady: false };
    if (o.plan && o.plan.skip) return { ...base, seqChip: inSeq, sub: rateLine(r), state: "Left as it is", tone: "skip", detail: o.plan.skip, checkable: true, checked: true, steady: false };
    return { ...base, seqChip: inSeq, sub: rateLine(r), state: "Needs fixing", tone: "need", checkable: true, checked: true, steady: false };
  }
  // Fixing and Done: what the run did with this clip's file.
  const s = o.status;
  const off = { checkable: false, checked: false };
  if (!r.selected) return { ...base, ...off, sub: rateLine(r), state: "Skipped", tone: "skip", steady: false };
  if (!s) return { ...base, ...off, sub: rateLine(r), state: inSeqSkip ? "In a sequence" : "Left as it is", tone: "skip", detail: o.plan && o.plan.skip ? o.plan.skip : "", steady: false };
  switch (s.state) {
    case "waiting": return { ...base, ...off, sub: rateLine(r), state: "Waiting", tone: "wait", steady: false };
    case "converting": return { ...base, ...off, sub: rateLine(r), state: `Fixing, ${Math.round((s.fraction || 0) * 100)}%`, tone: "now", fraction: s.fraction || 0, steady: false };
    case "checking":
    case "adding metadata": return { ...base, ...off, sub: rateLine(r), state: "Fixing", tone: "now", fraction: s.fraction || null, steady: false };
    case "converted": return { ...base, ...off, sub: rateLine(r), state: o.mode === "fixing" ? "Made" : "Made, not linked", tone: o.mode === "fixing" ? "now" : "skip", detail: o.mode === "done" ? s.detail : "", steady: false };
    case "relinked": {
      // A whole relink moved every ticked clip; only a partial one needs the list of the clips that moved.
      const known = !!s.relinkedIds && s.relinkedIds.length > 0;
      const moved = !s.partial || (known && s.relinkedIds!.indexOf(r.id) >= 0);
      // A clip held back (not ticked) stays on the original on purpose.
      if (s.heldBack && s.heldBack.indexOf(r.id) >= 0) return { ...base, ...off, sub: rateLine(r), state: "Skipped", tone: "skip", steady: false };
      if (moved) return { ...base, ...off, sub: steadyLine(r), state: "Fixed", tone: "done", detail: s.partial ? "" : s.detail, steady: true };
      return { ...base, ...off, sub: rateLine(r), state: "Partly fixed", tone: "need", detail: s.detail, steady: false };
    }
    case "failed": return s.detail === "Stopped."
      ? { ...base, ...off, sub: rateLine(r), state: "Stopped", tone: "skip", steady: false }
      : { ...base, ...off, sub: rateLine(r), state: "Failed", tone: "fail", detail: s.detail, steady: false };
    case "skipped": return { ...base, ...off, sub: rateLine(r), state: "Left as it is", tone: "skip", detail: s.detail, steady: false };
  }
  return { ...base, ...off, sub: rateLine(r), state: s.state, tone: "wait", detail: s.detail, steady: false };
}

/** "4 clips", "1 clip". */
export function clipsWord(n: number): string {
  return `${n} ${n === 1 ? "clip" : "clips"}`;
}

/** The Scan card's heading. */
export function scanHeading(o: { found: number; fixedAlready: number; candidates: number }): string {
  if (o.found === 0) return o.candidates > 0 ? `Nothing to fix. All ${clipsWord(o.candidates)} play steady.` : "Nothing to fix.";
  if (o.fixedAlready >= o.found) return `${o.found === 1 ? "1 clip here plays a fixed copy" : `${o.found} clips here play fixed copies`} from VFR Fixer.`;
  const left = o.found - o.fixedAlready;
  return `${clipsWord(left)} may drift out of sync`;
}

/** "Next: fix 4 clips", or "Choose clips to fix" when none would be made. */
/**
 * The clips the Next button fixes, and so the ones Mark, Save a list and the bar count: the ticked ones, less those in a
 * sequence unless they are included. When every clip left is in a sequence (`allInSeq`), Next includes them, so all ticked ones count.
 */
export function actingClips<R>(chosen: R[], inSeq: (r: R) => boolean, includeInUse: boolean, allInSeq: boolean): R[] {
  return allInSeq && !includeInUse ? chosen : chosen.filter((r) => includeInUse || !inSeq(r));
}

export function nextLabel(n: number): string {
  return n > 0 ? `Next: fix ${clipsWord(n)}` : "Choose clips to fix";
}
