/**
 * What FFmpeg said about each source, kept by path with the file's size and modification time (its stamp).
 * A file replaced at the same path has a new stamp, so it is probed again. Only an answer that has stream information is kept.
 * A probe that failed (timeout, unreadable file) is held apart, so the next scan asks again instead of
 * trusting a guess; until then the file is left alone by every path (plan.ts, alphaUnchecked).
 */
import type { SourceProbe } from "../../shared/conform/alpha";

export interface ProbeState {
  good: Record<string, SourceProbe>;
  /** The file's stamp (size and modification time) when each good answer was taken. */
  stamps: Record<string, string | null>;
  failed: ReadonlySet<string>;
}

export const emptyProbes = (): ProbeState => ({ good: {}, stamps: {}, failed: new Set() });

/** Paths with no kept answer. Failed ones are included, so they are asked again. */
export function pathsToProbe(paths: string[], state: ProbeState): string[] {
  return paths.filter((p) => !(p in state.good));
}

/** The state without answers whose file has changed since (a different stamp, or a file that can't be read now). */
export function freshProbes(state: ProbeState, stampOf: (path: string) => string | null): ProbeState {
  const stale = Object.keys(state.good).filter((p) => { const now = stampOf(p); return now === null || now !== state.stamps[p]; });
  if (stale.length === 0) return state;
  const good = { ...state.good };
  const stamps = { ...state.stamps };
  for (const p of stale) { delete good[p]; delete stamps[p]; }
  return { good, stamps, failed: state.failed };
}

/** Records one answer: a failed probe goes in `failed` only, a good one in `good`. */
export function withProbe(state: ProbeState, path: string, found: SourceProbe, stamp: string | null = null): ProbeState {
  if (found.failed) {
    const failed = new Set(state.failed);
    failed.add(path);
    return { good: state.good, stamps: state.stamps, failed };
  }
  const failed = new Set(state.failed);
  failed.delete(path);
  return { good: { ...state.good, [path]: found }, stamps: { ...state.stamps, [path]: stamp }, failed };
}

/** Starts a fresh round of asking: the failed paths are forgotten, the good answers stay. */
export function forgetFailed(state: ProbeState): ProbeState {
  return state.failed.size === 0 ? state : { good: state.good, stamps: state.stamps, failed: new Set() };
}

/** True while some path has neither a good answer nor a failed one. */
export function stillChecking(paths: string[], state: ProbeState): boolean {
  return paths.some((p) => !(p in state.good) && !state.failed.has(p));
}

/**
 * What identifies a scan's rows for the things worked out from them (usage, plans): each clip's id, path and media
 * details. A rescan that finds the same number of clips, but other clips or a changed file, gives a different key.
 */
export function scanKey(rows: ReadonlyArray<{ id: string; path: string; media?: unknown }>): string {
  return JSON.stringify(rows.map((r) => [r.id, r.path, r.media === undefined ? null : r.media]));
}

/** Source paths as one string that can't collide, whatever characters the names hold (a newline is legal in a Mac file name). */
export const encodePaths = (paths: string[]): string => JSON.stringify(paths);
export const decodePaths = (key: string): string[] => { try { const v = JSON.parse(key); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };

/** How many times a file that keeps changing is probed before the check counts as failed (and the file is left alone). */
export const MAX_PROBE_TRIES = 3;

/**
 * Asks about each path in turn and reports every one: a probe that throws, or rejects, is reported as a failed probe,
 * so no path is left without an answer (the panel would wait on it, "checking", for good).
 * Stops quietly when `live()` turns false (a newer round has taken over).
 */
export async function probeAll(
  paths: string[],
  probeOne: (path: string) => Promise<SourceProbe>,
  stampOf: (path: string) => string | null,
  report: (path: string, found: SourceProbe, stamp: string | null) => void,
  live: () => boolean,
): Promise<void> {
  for (const p of paths) {
    let stamp: string | null = null;
    let found: SourceProbe;
    // A file that changed while it was being probed has an answer that belongs to no version of it: ask again, a few times.
    for (let attempt = 1; ; attempt++) {
      stamp = stampOf(p);
      try { found = await probeOne(p); } catch { found = { alpha: false, audioCodecs: null, failed: true }; }
      if (!live()) return;
      if (found.failed || stampOf(p) === stamp) break;
      if (attempt >= MAX_PROBE_TRIES) { found = { alpha: false, audioCodecs: null, failed: true }; break; }
    }
    report(p, found, stamp);
  }
}
