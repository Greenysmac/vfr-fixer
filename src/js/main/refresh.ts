/**
 * Looks at every source again when Conform or Send to Media Encoder starts. The panel's answers (what FFmpeg said,
 * what MediaInfo read at the scan) were taken earlier; a file replaced at the same path since then has another
 * stamp (size and modification time), so it is probed and read again before anything is planned from it.
 */
import type { MediaDetails, ScanResult } from "../../shared/types";
import type { SourceProbe } from "../../shared/conform/alpha";
import { withProbe } from "./probe-cache";
import type { ProbeState } from "./probe-cache";

export interface RefreshDeps {
  stampOf(path: string): string | null;
  probeSource(path: string): Promise<SourceProbe>;
  /** MediaInfo's details for a file; undefined when it can't be read. */
  readDetails(path: string): Promise<MediaDetails | undefined>;
  /**
   * MediaInfo's details and its verdict on whether the file is variable frame rate, for a file that changed. Used instead
   * of readDetails when given, so a file replaced by a constant frame rate one can be dropped from the run.
   */
  readScan?(path: string): Promise<{ details: MediaDetails | undefined; isVfr: boolean }>;
  /** Checked before each changed file is probed: true once Stop was clicked. */
  isCancelled?(): boolean;
}

export const CHANGED_LINE = "The original changed after it was scanned, and it couldn't be read again, so it was left alone. Scan again.";

export const NOT_VFR_LINE = "It is no longer variable frame rate, so it was left alone.";

export interface Refreshed {
  probes: ProbeState;
  /** The scan rows, with MediaInfo's details read again for the files that changed. */
  rows: ScanResult[];
  /** Every source's stamp now. */
  stamps: Record<string, string | null>;
  /** Sources that changed since they were probed. */
  changed: string[];
  /** Changed sources whose details couldn't be read again, by path: they are left alone. */
  unreadable: Record<string, string>;
  /** Changed sources that MediaInfo now reads as constant frame rate, by path: they are left alone. */
  notVfr: Record<string, string>;
  /** True when Stop came in during the refresh: the rest of the files were not looked at. */
  cancelled: boolean;
  /** The details read again for each changed source MediaInfo could read. */
  fresh: Record<string, MediaDetails>;
}

export async function refreshSources(rows: ScanResult[], probes: ProbeState, deps: RefreshDeps): Promise<Refreshed> {
  const sources = Array.from(new Set(rows.map((r) => r.path).filter(Boolean) as string[]));
  const stamps: Record<string, string | null> = {};
  for (const p of sources) stamps[p] = deps.stampOf(p);
  // A file with a kept answer whose stamp is not the one it had then (or that can't be looked at now).
  // MediaInfo's details have their own stamp, taken at the scan: a file replaced since then is read again even when its probe still matches.
  const readAt: Record<string, string | null | undefined> = {};
  for (const r of rows) if (r.path && r.mediaStamp !== undefined && !(r.path in readAt)) readAt[r.path] = r.mediaStamp;
  const infoStale = (p: string) => p in readAt && (stamps[p] === null || stamps[p] !== readAt[p]);
  const changed = sources.filter((p) => (p in probes.good && (stamps[p] === null || stamps[p] !== probes.stamps[p])) || infoStale(p));
  let state = probes;
  const fresh: Record<string, MediaDetails> = {};
  const unreadable: Record<string, string> = {};
  const notVfr: Record<string, string> = {};
  let cancelled = false;
  for (const p of changed) {
    if (deps.isCancelled && deps.isCancelled()) { cancelled = true; break; }
    const stamp = stamps[p];
    // Drop the old answer first, so a probe that fails leaves the file unchecked (and so left alone) rather than trusted.
    const good = { ...state.good };
    const kept = { ...state.stamps };
    delete good[p];
    delete kept[p];
    state = { good, stamps: kept, failed: state.failed };
    let found: SourceProbe;
    try { found = await deps.probeSource(p); } catch { found = { alpha: false, audioCodecs: null, failed: true }; }
    state = withProbe(state, p, found, stamp);
    let details: MediaDetails | undefined;
    let vfr = true;
    try {
      if (deps.readScan) { const x = await deps.readScan(p); details = x.details; vfr = x.isVfr; } else details = await deps.readDetails(p);
    } catch { details = undefined; }
    if (details) {
      fresh[p] = details;
      if (!vfr) notVfr[p] = NOT_VFR_LINE;
    } else unreadable[p] = CHANGED_LINE;
  }
  if (!cancelled && deps.isCancelled && deps.isCancelled()) cancelled = true;
  const out = rows.map((r) => (r.path && fresh[r.path] ? { ...r, media: fresh[r.path], ...(r.mediaStamp !== undefined ? { mediaStamp: stamps[r.path] } : {}) } : r));
  return { probes: state, rows: out, stamps, changed, unreadable, notVfr, cancelled, fresh };
}

/**
 * What a refresh learned about a changed file, kept with the stamp it was learned at. A later attempt that finds the file
 * at the same stamp doesn't read it again (the probe is kept too), so it has to start from this, not from the scan's row.
 */
export interface Refined {
  stamp: string | null;
  details?: MediaDetails;
  kind?: "unreadable" | "notVfr";
}
export type RefinedMap = Record<string, Refined>;

/** `prev` with what `r` learned about each file that changed. A refresh that Stop cut short adds nothing. */
export function refinedFrom(prev: RefinedMap, r: Refreshed): RefinedMap {
  if (r.cancelled || r.changed.length === 0) return prev;
  const out: RefinedMap = { ...prev };
  for (const p of r.changed) {
    const kind = r.unreadable[p] ? "unreadable" : r.notVfr[p] ? "notVfr" : undefined;
    out[p] = { stamp: r.stamps[p], ...(r.fresh[p] ? { details: r.fresh[p] } : {}), ...(kind ? { kind } : {}) };
  }
  return out;
}

/** The rows with refined details put in, and the verdicts, for the files still at the stamp they were refined at. */
export function applyRefined(rows: ScanResult[], refined: RefinedMap, stamps: Record<string, string | null>): { rows: ScanResult[]; unreadable: Record<string, string>; notVfr: Record<string, string> } {
  const unreadable: Record<string, string> = {};
  const notVfr: Record<string, string> = {};
  const out = rows.map((r) => {
    const e = r.path ? refined[r.path] : undefined;
    if (!r.path || !e || e.stamp === null || stamps[r.path] !== e.stamp) return r;
    if (e.kind === "unreadable") unreadable[r.path] = CHANGED_LINE;
    if (e.kind === "notVfr") notVfr[r.path] = NOT_VFR_LINE;
    return e.details ? { ...r, media: e.details, ...(r.mediaStamp !== undefined ? { mediaStamp: e.stamp } : {}) } : r;
  });
  return { rows: out, unreadable, notVfr };
}

/** The plans, with a file whose details couldn't be read again, or that is no longer VFR, skipped with the reason. */
export function withVerdicts<T extends { source: string; skip: string | null }>(plans: T[], unreadable: Record<string, string>, notVfr: Record<string, string>): T[] {
  return plans.map((p) => { const why = unreadable[p.source] || notVfr[p.source]; return why && !p.skip ? { ...p, skip: why } : p; });
}

/**
 * refreshSources that starts from what earlier attempts learned (`refined`) and returns what is now known. So a second
 * attempt plans from the details and verdicts the first one found, not from the scan's row for a file that was replaced.
 */
export async function refreshWithMemory(rows: ScanResult[], probes: ProbeState, refined: RefinedMap, deps: RefreshDeps): Promise<{ refreshed: Refreshed; refined: RefinedMap }> {
  const stamps: Record<string, string | null> = {};
  for (const r of rows) if (r.path && !(r.path in stamps)) stamps[r.path] = deps.stampOf(r.path);
  const base = applyRefined(rows, refined, stamps);
  const r = await refreshSources(base.rows, probes, deps);
  const changed = new Set(r.changed);
  const keep = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).filter(([k]) => !changed.has(k)));
  const refreshed: Refreshed = { ...r, unreadable: { ...keep(base.unreadable), ...r.unreadable }, notVfr: { ...keep(base.notVfr), ...r.notVfr } };
  return { refreshed, refined: refinedFrom(refined, r) };
}
