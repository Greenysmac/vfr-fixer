/**
 * The running view's progress and time left: from the per-file statuses of the run (conform-run.ts), each file's
 * weight and the start time, the overall progress from 0 to 1 and one line, "Clip 2 of 4. About 3 minutes left, done
 * near 1:32 pm."
 *
 * Weights: each file's planned size (estimateBytes), which grows with frame size, frame rate and length, the things
 * encode time grows with; its length in seconds when there is no size; the average of the known weights when neither
 * is known. The project stage after the encodes gets the last 5 percent.
 *
 * When time is said: only after TIME_AFTER_MS of running and TIME_AFTER_PROGRESS of the encoding done. Before that
 * the first file's start-up (FFmpeg opening, the first frames, hardware warm-up) makes any figure wild. During the
 * project stage nothing is said about time: Premiere's saves and relink have no progress to measure.
 */
import { clockTime } from "./conform-lines";
import type { RunStage } from "./conform-lines";
import type { FilePlan } from "../../shared/conform/plan";

export const TIME_AFTER_MS = 20000;
export const TIME_AFTER_PROGRESS = 0.1;
/** Overall progress when the encodes are done and the project stage starts. */
export const ENCODE_SHARE = 0.95;

export const SWITCHING_LINE = "Switching the project to the new files.";
export const CHECKING_FIRST_LINE = "Checking the files first.";

export interface ProgressStatus {
  source: string;
  state: string;
  fraction: number;
}

/** Each file's weight, by source path: its planned size, else its length in seconds, else null. */
export function weightsFromPlans(plans: Array<Pick<FilePlan, "source" | "estimateBytes" | "details">>): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const p of plans) {
    out[p.source] = p.estimateBytes > 0 ? p.estimateBytes : p.details && p.details.durationSec ? p.details.durationSec : null;
  }
  return out;
}

/** How far one file's encode is, 0 to 1. A file past its encode (checked, made, relinked or failed) counts as done. */
function doneOf(s: ProgressStatus): number {
  if (s.state === "waiting") return 0;
  if (s.state === "converting") return Math.max(0, Math.min(1, s.fraction || 0));
  return 1;
}

/** The encodes' progress, 0 to 1, weighted. Skipped files aren't counted. Null when there is nothing to encode. */
export function encodeProgress(statuses: ProgressStatus[], weights: Record<string, number | null | undefined> = {}): number | null {
  const live = statuses.filter((s) => s.state !== "skipped");
  if (live.length === 0) return null;
  const known = live.map((s) => weights[s.source]).filter((w): w is number => typeof w === "number" && w > 0);
  // Every file whose weight isn't known weighs the average of the known ones (or all weigh the same).
  const fill = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  let total = 0;
  let done = 0;
  for (const s of live) {
    const w = weights[s.source];
    const weight = typeof w === "number" && w > 0 ? w : fill;
    total += weight;
    done += weight * doneOf(s);
  }
  return total > 0 ? done / total : 0;
}

/** "Less than a minute", "About a minute", "About 3 minutes", "About 25 minutes", "About 1 hour 20 minutes". */
export function timeLeftWords(ms: number): string {
  const min = ms / 60000;
  if (min < 1) return "Less than a minute";
  if (min < 1.5) return "About a minute";
  if (min < 10) return `About ${Math.round(min)} minutes`;
  if (min < 60) return `About ${Math.round(min / 5) * 5} minutes`;
  const tens = Math.round(min / 10) * 10;
  const h = Math.floor(tens / 60);
  const m = tens % 60;
  return `About ${h} ${h === 1 ? "hour" : "hours"}${m ? ` ${m} minutes` : ""}`;
}

export interface RunProgress {
  /** 0 to 1, for the bar. */
  progress: number;
  line: string;
  /** The time left in ms when it is said, else null. */
  leftMs: number | null;
}

/**
 * The progress and line for the running view. `statuses` are the run's file statuses (null before the run has
 * listed them), `weights` by source path (weightsFromPlans), `startedAt` when the run started, `now` the time now.
 */
export function runProgress(o: { stage: RunStage; statuses: ProgressStatus[] | null; weights?: Record<string, number | null | undefined>; startedAt: Date; now: Date }): RunProgress {
  if (o.stage === "project") return { progress: ENCODE_SHARE, line: SWITCHING_LINE, leftMs: null };
  const live = (o.statuses || []).filter((s) => s.state !== "skipped");
  const p = encodeProgress(o.statuses || [], o.weights);
  if (live.length === 0 || p === null) return { progress: 0, line: CHECKING_FIRST_LINE, leftMs: null };
  const reached = live.filter((s) => s.state !== "waiting").length;
  const clip = `Clip ${Math.min(live.length, Math.max(1, reached))} of ${live.length}.`;
  const elapsed = o.now.getTime() - o.startedAt.getTime();
  if (elapsed < TIME_AFTER_MS || p < TIME_AFTER_PROGRESS) return { progress: p * ENCODE_SHARE, line: clip, leftMs: null };
  // What is left of the encodes at the pace so far, plus the project stage in the same share.
  const total = elapsed / (p * ENCODE_SHARE);
  const left = Math.max(0, total - elapsed);
  const doneAt = new Date(Math.round((o.now.getTime() + left) / 60000) * 60000);
  return { progress: p * ENCODE_SHARE, line: `${clip} ${timeLeftWords(left)} left, done near ${clockTime(doneAt)}.`, leftMs: left };
}
