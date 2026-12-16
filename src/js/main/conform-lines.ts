/** The Conform step's sentences, kept apart from React so they can be tested. */
import type { FilePlan } from "../../shared/conform/plan";
import { needsChoice } from "../../shared/conform/plan";

/** Which FFmpeg the panel uses, shown under the machine line. */
export function ffmpegLine(info: { release: string; licence: string; bundled: boolean; encoders?: string[] } | null, bin: string | null): string {
  if (!info) return bin ? `FFmpeg from ${bin}.` : "";
  const enc = info.encoders && info.encoders.length ? ` with ${info.encoders.join(" and ")}` : "";
  if (info.bundled) return `FFmpeg ${info.release}${enc}, included with the panel (${info.licence}; license and source notice in the panel's bin folder).`;
  return `FFmpeg ${info.release} from ${bin}.`;
}

export function noFfmpegLine(platform: string): string {
  return platform === "win"
    ? "FFmpeg isn't installed. Put ffmpeg.exe in the panel's bin\\win folder or on the PATH, then reopen the panel."
    : "FFmpeg isn't installed. Install it (Homebrew: brew install ffmpeg) or put it in the panel's bin/mac folder, then reopen the panel.";
}

/**
 * The bytes the Start fixing line counts: files that are made, without the ones left as they are or still waiting
 * for their answer (their format isn't settled).
 */
export function fixBytes(plans: Array<Pick<FilePlan, "skip" | "estimateBytes" | "decision" | "choice">>): number {
  return plans.filter((p) => !p.skip && !needsChoice(p as FilePlan)).reduce((n, p) => n + (p.estimateBytes || 0), 0);
}

/** What must be true before the panel starts anything on the project: a conform, or a send to Media Encoder. */
export interface RunGate {
  isCepMode: boolean;
  /** The project was never saved, so it has no path. */
  unsaved: boolean;
  hasProject: boolean;
  hasFfmpeg: boolean;
  hasProbe: boolean;
  /** The clip usage was read (not pending, not failed). */
  usageLoaded: boolean;
  checkingAlpha: boolean;
  running: boolean;
  otherBusy: boolean;
  /** No warning stops the run (canStart). */
  startable: boolean;
}

export function canRun(g: RunGate): boolean {
  return g.isCepMode && !g.unsaved && g.hasProject && g.hasFfmpeg && g.hasProbe && g.usageLoaded && !g.checkingAlpha && !g.running && !g.otherBusy && g.startable;
}

/** What the panel is doing while it runs. "media-encoder-prep" is the checking before any job is queued; "media-encoder" is the sending. */
export type RunStage = "encoding" | "project" | "media-encoder-prep" | "media-encoder" | null;

/** The Stop button: shown while files convert and while Media Encoder is being prepared, working only then. Hidden once jobs are being queued. */
export function stopButton(running: boolean, stage: RunStage): { show: boolean; enabled: boolean } {
  const canStop = stage === "encoding" || stage === "media-encoder-prep";
  return { show: running && stage !== "media-encoder", enabled: canStop };
}

export const STOPPED_ME_LINE = "Stopped. Nothing was sent to Media Encoder.";

/** "2:14 pm": the clock time a run started, for the running line. */
export function clockTime(d: Date): string {
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/**
 * The Conform step's line while a run goes (UX finding 9): which file of how many is converting, then the relink.
 * Files left alone (skipped) are not counted.
 */
export function runningLine(stage: RunStage, statuses: Array<{ source: string; state: string }> | null, started: Date): string | null {
  const at = ` Started at ${clockTime(started)}.`;
  if (stage === "project") return `Relinking the project.${at}`;
  if (stage !== "encoding") return null;
  const live = (statuses || []).filter((s) => s.state !== "skipped");
  if (live.length === 0) return `Checking the files first.${at}`;
  const reached = live.filter((s) => s.state !== "waiting").length;
  return `Converting file ${Math.min(live.length, Math.max(1, reached))} of ${live.length}.${at}`;
}

/** The outcome line after Stop during a conform: how many new files were kept, and where. */
export function stoppedRunLine(kept: number, folderNames: string[] = []): RunEnd {
  // A stop always lands before the project step (conform-run.ts), so the project is known to be unchanged.
  const text = kept === 0
    ? "No new files were kept."
    : `${kept} new ${kept === 1 ? "file is" : "files are"} kept${folderNames.length ? ` in ${folderNames.join(", ")}` : " on disk"}.`;
  return { headline: "Stopped. Nothing in the project changed.", text, isError: false };
}

/** The top of the card after a run: a headline, a line, what changed, and Report a problem. */
export interface RunEnd {
  headline?: string;
  text: string;
  isError: boolean;
  changed?: string;
  report?: boolean;
  folders?: string[];
}

/**
 * A run that ended with an error. `touched` is true once the project step began (onProjectChange); before that the
 * project is known to be unchanged. `relinked` counts the files the list shows as playing their new file.
 */
export function errorRunEnd(message: string, touched: boolean, relinked: number): RunEnd {
  const changed = !touched
    ? "Nothing in the project changed."
    : relinked > 0
    ? `${relinked} ${relinked === 1 ? "file was" : "files were"} relinked before the error; the list shows ${relinked === 1 ? "it" : "them"}.`
    : "The error came after the project step began, so check the project before you go on.";
  return { headline: "Fixing stopped with an error.", text: message, isError: true, changed, report: true };
}

/** How a file's state reads in the list. A stop the user asked for is not a failure: it reads Stopped, not in the error color. */
export function statusView(s: { state: string; detail: string; fraction: number }): { label: string; className: string; detail: string } {
  if (s.state === "failed" && s.detail === "Stopped.") return { label: "Stopped", className: "is-stopped", detail: "" };
  const label = s.state === "converting" ? `converting ${Math.round(s.fraction * 100)}%` : s.state;
  return { label, className: `is-${s.state.replace(/ /g, "-")}`, detail: s.detail };
}
