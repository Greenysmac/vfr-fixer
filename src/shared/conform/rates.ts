/**
 * The constant rate each VFR file is conformed to.
 *
 *  the header rate when it is a traditional rate, ask
 * otherwise. In MediaInfo terms, in order: FrameRate_Original when it is
 * traditional; then FrameRate within 0.1% of a traditional rate, except when
 * FrameRate_Maximum sits on that rate's 1000/1001 neighbor, which wins; then
 * FrameRate_Maximum within 0.1%; else ask the user before the run.
 *
 * The neighbor rule is new in 0.5.0: the RR test files are
 * HandBrake re-encodes labeled 29.970 whose fastest frames run at 30.000
 * (7452, 7479, 7519) or 29.99 (1441); the phone shot them at 30. A peak
 * further off stays a stray frame: IMG_3113.mov averages 24.000 and peaks at
 * 25, and is 24.
 */
import type { MediaDetails } from "../types";

/** Traditional rates, with the exact fraction FFmpeg takes for each. */
export const TRADITIONAL_RATES: Array<{ rate: number; label: string; fraction: string }> = [
  { rate: 24000 / 1001, label: "23.976", fraction: "24000/1001" },
  { rate: 24, label: "24", fraction: "24" },
  { rate: 25, label: "25", fraction: "25" },
  { rate: 30000 / 1001, label: "29.97", fraction: "30000/1001" },
  { rate: 30, label: "30", fraction: "30" },
  { rate: 48000 / 1001, label: "47.952", fraction: "48000/1001" },
  { rate: 48, label: "48", fraction: "48" },
  { rate: 50, label: "50", fraction: "50" },
  { rate: 60000 / 1001, label: "59.94", fraction: "60000/1001" },
  { rate: 60, label: "60", fraction: "60" },
  { rate: 100, label: "100", fraction: "100" },
  { rate: 120000 / 1001, label: "119.88", fraction: "120000/1001" },
  { rate: 120, label: "120", fraction: "120" },
];

export type TraditionalRate = (typeof TRADITIONAL_RATES)[number];

/** The traditional rate within `tolerance` (relative) of `value`, or null. */
export function nearestTraditional(value: number | null, tolerance = 0.001): TraditionalRate | null {
  if (value === null || !isFinite(value) || value <= 0) return null;
  let best: TraditionalRate | null = null;
  let bestErr = Infinity;
  for (const r of TRADITIONAL_RATES) {
    const err = Math.abs(value - r.rate) / r.rate;
    if (err <= tolerance && err < bestErr) {
      best = r;
      bestErr = err;
    }
  }
  return best;
}

export interface TargetRate extends TraditionalRate {
  /** Which MediaInfo field gave it. */
  from: "original" | "average" | "maximum" | "user";
}

/**
 * The target for one file, or null when the user has to choose. "Traditional"
 * for the header and maximum means within 0.02% (MediaInfo prints 3 decimals,
 * so 29.970 and 59.940 still match their 1001 rates).
 */
export function targetRate(d: MediaDetails | undefined | null): TargetRate | null {
  if (!d) return null;
  const strict = 0.0002;
  const orig = nearestTraditional(d.frameRateOriginal, strict);
  if (orig) return { ...orig, from: "original" };
  const avg = nearestTraditional(d.frameRate, 0.001);
  const max = nearestTraditional(d.frameRateMax, 0.001);
  if (avg && max && max !== avg && Math.abs(max.rate - avg.rate) / avg.rate < 0.0011) return { ...max, from: "maximum" };
  if (avg) return { ...avg, from: "average" };
  if (max) return { ...max, from: "maximum" };
  return null;
}

/** Look up a rate by its label, for a rate the user picked. */
export function rateByLabel(label: string): TraditionalRate | null {
  return TRADITIONAL_RATES.find((r) => r.label === label) || null;
}

/** Premiere and Media Encoder count time in ticks: 254016000000 per second. */
export const TICKS_PER_SECOND = 254016000000;

/** Ticks per frame at a rate, as Media Encoder presets store ADBEVideoFPS. */
export function ticksPerFrame(r: TraditionalRate): number {
  return Math.round(TICKS_PER_SECOND / r.rate);
}
