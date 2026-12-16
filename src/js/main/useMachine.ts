/**
 * FFmpeg and what this machine's hardware can encode and play back (the test of
 * this Mac), found once and shared by the welcome, Settings and the Conform
 * step. The probe is stored with a stamp (probe-store.ts) and reused on the next
 * open while the stamp matches; `recheck` runs it on request ("Test this Mac").
 * With nothing stored it waits for that button, unless first-run setup is done.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaInfoEngine } from "../lib/mediainfo-engine";
import type { ProbeResult } from "../../shared/conform/encode";
import { nodeRequire, findFfmpeg, probeHardware, ffmpegVersion, isBundled, extensionDir, audioDecoders } from "../lib/ffmpeg";
import { licenceOf, softwareEncodersOf } from "../../shared/ffmpeg-notice";
import { probeStamp, readStoredProbe, writeStoredProbe, storedStampDiffers, hasStoredProbe } from "../lib/probe-store";
import { version as PANEL_VERSION } from "../../../package.json";

/**
 * Where the test stands: not looked at yet (or no FFmpeg), never tested and waiting for "Test this Mac", running,
 * done, or failed (probeError says why).
 */
export type ProbeState = "idle" | "untested" | "checking" | "ready" | "failed";

/**
 * What the first look at the store does: use the stored result, run the test, or wait for the button. The button
 * (rechecks above zero) always runs it. A stored result for another stamp runs again quietly, and so does a panel
 * whose first-run setup is done but has nothing stored (an older version that never stored one). Otherwise, never
 * tested: nothing runs until the person presses "Test this Mac".
 */
export function firstLook(s: { stored: boolean; anyStored: boolean; setupDone: boolean; rechecks: number }): "use" | "run" | "wait" {
  if (s.rechecks > 0) return "run";
  if (s.stored) return "use";
  if (s.anyStored || s.setupDone) return "run";
  return "wait";
}

/**
 * Runs `fn` with a temp folder only this panel uses (process id plus a random part), then removes the folder. Panels in
 * other Premiere processes probe at the same time, and a shared folder would let them delete each other's test files.
 */
export async function withProbeFolder<T>(req: (m: string) => any, fn: (dir: string) => Promise<T>): Promise<T> {
  const os = req("os");
  const path = req("path");
  const fs = req("fs");
  const random = Math.random().toString(36).slice(2, 10);
  const dir = path.join(os.tmpdir(), `vfr-scanner-probe-${typeof process !== "undefined" ? process.pid : 0}-${random}`);
  try {
    return await fn(dir);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a leftover test file in the temp folder is harmless */ }
  }
}

export interface Machine {
  req: ((m: string) => any) | null;
  ffmpeg: string | null;
  probe: ProbeResult | null;
  probeError: string | null;
  /** Audio codecs this FFmpeg can decode; null until known (files are then let through). */
  audioDecoders?: ReadonlySet<string> | null;
  ffmpegInfo: { version: string; release: string; licence: string; bundled: boolean; encoders?: string[] } | null;
  /** Where the test stands. Missing reads as "ready" when `probe` is set, else "idle". */
  probeState?: ProbeState;
  /** When the probe in use ran (ISO time), stored or new; null until known. */
  probeCheckedAt?: string | null;
  /** True when `probe` came from the stored test rather than a run in this session. */
  probeFromStore?: boolean;
  /** When the running (or last) test started (ISO time); null until one runs. */
  probeStartedAt?: string | null;
  /** True when the test ran because the stored one was for another FFmpeg, system, processor or panel version. */
  probeStampChanged?: boolean;
  /** "Test this Mac" and "Test this Mac again": runs the probe now, whatever is stored. */
  recheck?: () => void;
}

/** `setupDone`: first-run setup was finished, read once when the panel opens (firstLook). */
export function useMachine(engine: MediaInfoEngine | null, opts: { setupDone?: boolean } = {}): Machine {
  const setupDoneAtOpen = useRef(!!opts.setupDone);
  const req = useMemo(() => nodeRequire(), []);
  const [ffmpeg, setFfmpeg] = useState<string | null>(null);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [decoders, setDecoders] = useState<ReadonlySet<string> | null>(null);
  const [ffmpegInfo, setFfmpegInfo] = useState<Machine["ffmpegInfo"]>(null);
  const [probeState, setProbeState] = useState<ProbeState>("idle");
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [fromStore, setFromStore] = useState(false);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [stampChanged, setStampChanged] = useState(false);
  // Bumped by "Test this Mac"; above zero, the stored result is not used.
  const [rechecks, setRechecks] = useState(0);
  const recheck = useCallback(() => setRechecks((n) => n + 1), []);

  useEffect(() => {
    if (!req || !engine) return;
    const bin = findFfmpeg(req);
    setFfmpeg(bin);
    if (!bin) return;
    let alive = true;
    audioDecoders(req, bin).then((d) => { if (alive) setDecoders(d); });
    ffmpegVersion(req, bin).then((v) => {
      if (!alive || !v) return;
      const win = req("os").platform() === "win32";
      setFfmpegInfo({ version: v.version, release: v.release, licence: licenceOf(v.configuration), bundled: isBundled(bin, extensionDir(), win), encoders: softwareEncodersOf(v.configuration) });
    });
    return () => { alive = false; };
  }, [req, engine]);

  useEffect(() => {
    if (!req || !engine || !ffmpeg) return;
    let alive = true;
    const store = (() => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } })();
    const stamp = probeStamp(req, ffmpeg, PANEL_VERSION);
    const stored = rechecks === 0 ? readStoredProbe(store, stamp) : null;
    const look = firstLook({ stored: !!stored, anyStored: hasStoredProbe(store), setupDone: setupDoneAtOpen.current, rechecks });
    if (look === "wait") {
      setProbeState("untested");
      return;
    }
    if (stored) {
      setProbe(stored.probe);
      setCheckedAt(stored.checkedAt);
      setFromStore(true);
      setProbeError(null);
      setProbeState("ready");
      return;
    }
    setStampChanged(rechecks === 0 && storedStampDiffers(store, stamp));
    setStartedAt(new Date().toISOString());
    setProbeState("checking");
    setProbeError(null);
    withProbeFolder(req, (dir) => probeHardware(req, ffmpeg, async (file) => {
      const r = await engine.analyzePath(file);
      return r.details ? { bitDepth: r.details.bitDepth, chroma: r.details.chroma } : null;
    }, dir))
      .then((p) => {
        if (!alive) return;
        const now = new Date();
        writeStoredProbe(store, stamp, p, now);
        setProbe(p);
        setCheckedAt(now.toISOString());
        setFromStore(false);
        setProbeState("ready");
      })
      .catch((e) => {
        if (!alive) return;
        setProbeError(e instanceof Error ? e.message : String(e));
        setProbeState("failed");
      });
    return () => { alive = false; };
  }, [req, engine, ffmpeg, rechecks]);

  return { req, ffmpeg, probe, probeError, audioDecoders: decoders, ffmpegInfo, probeState, probeCheckedAt: checkedAt, probeFromStore: fromStore, probeStartedAt: startedAt, probeStampChanged: stampChanged, recheck };
}

/** Where the folder picker opens: This PC (the list of drives) on Windows, /Volumes on the Mac. */
export function pickerStart(platform: string): string {
  return platform === "win" ? "::{20D04FE0-3AEA-1069-A2D8-08002B30309D}" : "/Volumes";
}

/** The folder picker, opened at the list of drives: This PC on Windows, /Volumes on the Mac. */
export function chooseFolder(platform: string): string | null {
  const w = window as any;
  if (!w.cep || !w.cep.fs || !w.cep.fs.showOpenDialogEx) return null;
  const start = pickerStart(platform);
  const r = w.cep.fs.showOpenDialogEx(false, true, "Where should the new media go?", start);
  if (r && r.err === 0 && r.data && r.data[0]) return String(r.data[0]).replace(/^file:\/\//, "");
  return null;
}
