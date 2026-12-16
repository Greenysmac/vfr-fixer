/**
 * The system test is stored: the hardware probe's result is kept in localStorage with a stamp of what it
 * depends on, and reused on the next open while the stamp matches. Anything different (another FFmpeg file, an OS
 * update, another processor, a new panel version) runs the probe again.
 */
import type { ProbeResult } from "../../shared/conform/encode";

export const PROBE_KEY = "premiere-vfr-scanner:conform:probe";

/** Bumped when the stored probe's shape changes, so an older record is never read as the new one. */
export const PROBE_SCHEMA = 2;

/** What a probe result depends on. */
export interface ProbeStamp {
  ffmpegPath: string;
  ffmpegSize: number;
  ffmpegMtimeMs: number;
  osRelease: string;
  cpuModel: string;
  panelVersion: string;
}

export interface StoredProbe {
  schema: number;
  stamp: ProbeStamp;
  probe: ProbeResult;
  /** When the probe ran (ISO time), for the screen. */
  checkedAt: string;
}

type Store = Pick<Storage, "getItem" | "setItem">;

/** The stamp for this machine and FFmpeg now; null when the FFmpeg file can't be read (then nothing is reused). */
export function probeStamp(req: (m: string) => any, ffmpegPath: string, panelVersion: string): ProbeStamp | null {
  try {
    const st = req("fs").statSync(ffmpegPath);
    const os = req("os");
    const cpus = os.cpus();
    return {
      ffmpegPath,
      ffmpegSize: Number(st.size),
      ffmpegMtimeMs: Number(st.mtimeMs),
      osRelease: String(os.release()),
      cpuModel: String((cpus && cpus[0] && cpus[0].model) || ""),
      panelVersion,
    };
  } catch {
    return null;
  }
}

/** True when two stamps name the same FFmpeg file, OS release, processor and panel version. */
export function sameStamp(a: ProbeStamp | null | undefined, b: ProbeStamp | null | undefined): boolean {
  if (!a || !b) return false;
  return a.ffmpegPath === b.ffmpegPath && a.ffmpegSize === b.ffmpegSize && a.ffmpegMtimeMs === b.ffmpegMtimeMs &&
    a.osRelease === b.osRelease && a.cpuModel === b.cpuModel && a.panelVersion === b.panelVersion;
}

/** The stored probe when its stamp matches `stamp` and its shape is current; null otherwise, or when nothing is stored. */
export function readStoredProbe(store: Store | null, stamp: ProbeStamp | null): StoredProbe | null {
  if (!store || !stamp) return null;
  try {
    const raw = store.getItem(PROBE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || v.schema !== PROBE_SCHEMA || !v.probe || !sameStamp(v.stamp, stamp)) return null;
    return v as StoredProbe;
  } catch {
    return null;
  }
}

/**
 * True when a current-shape probe is stored for another stamp (another FFmpeg file, OS release, processor or panel
 * version), so the test that runs now runs again because something changed. False when nothing usable is stored.
 */
export function storedStampDiffers(store: Store | null, stamp: ProbeStamp | null): boolean {
  if (!store || !stamp) return false;
  try {
    const raw = store.getItem(PROBE_KEY);
    if (!raw) return false;
    const v = JSON.parse(raw);
    return !!v && v.schema === PROBE_SCHEMA && !!v.probe && !!v.stamp && !sameStamp(v.stamp, stamp);
  } catch {
    return false;
  }
}

/**
 * True when any probe record is stored, whatever its stamp or shape: this machine was tested before, so a test that
 * no longer matches runs again by itself. False when nothing usable is stored (never tested).
 */
export function hasStoredProbe(store: Store | null): boolean {
  if (!store) return false;
  try {
    const raw = store.getItem(PROBE_KEY);
    if (!raw) return false;
    const v = JSON.parse(raw);
    return !!v && !!v.probe;
  } catch {
    return false;
  }
}

/** Keep a probe result with its stamp. Storage that won't take it only means the probe runs again next time. */
export function writeStoredProbe(store: Store | null, stamp: ProbeStamp | null, probe: ProbeResult, now: Date): void {
  if (!store || !stamp) return;
  const v: StoredProbe = { schema: PROBE_SCHEMA, stamp, probe, checkedAt: now.toISOString() };
  try { store.setItem(PROBE_KEY, JSON.stringify(v)); } catch { /* the probe runs again next open */ }
}
