/**
 * The scan step: list the chosen projects' clips through ExtendScript, read
 * each media file once with MediaInfo, keep the VFR clips, and mark the ones
 * already tagged. runScan holds the logic so it can be tested without React;
 * useScan holds the panel state around it.
 */
import { useState, useCallback } from "react";
import { ScanResult, ProjectItemInfo } from "../../shared/types";
import { deduplicatePaths } from "../../shared/utils";
import type { BridgeApi } from "../lib/bridge-api";
import type { MediaInfoEngine } from "../lib/mediainfo-engine";
import { nodeRequire } from "../lib/ffmpeg";
import { fileStamp } from "../../shared/conform/record";
import { defaultSelection, ScanProgress, ScanSummaryInfo } from "./flow";

export type ScanSummaryData = ScanSummaryInfo;

/** Thrown inside a scan when Stop was clicked; the scan ends with nothing kept. */
export class ScanStopped extends Error {
  constructor() {
    super("Stopped.");
    this.name = "ScanStopped";
  }
}

/** The Scan step's line after Stop. A scan only reads, so nothing in the project changed. */
export const SCAN_STOPPED_LINE = "Stopped. Nothing in the project changed.";

/** A clip the scan found steady (not VFR): its name and rate, for the closed "already steady" group. */
export interface SteadyClipInfo {
  id: string;
  name: string;
  frameRate: string | null;
  projectId: string;
}

export interface ScanOutcome {
  results: ScanResult[];
  steady: SteadyClipInfo[];
  summary: ScanSummaryData;
  unreadable: Array<{ path: string; error: string }>;
}

/** Why an offline clip's file is listed under the files that couldn't be read. */
export const OFFLINE_LINE = "Offline in Premiere, so it wasn't read.";

export async function runScan(
  bridgeApi: BridgeApi,
  engine: MediaInfoEngine,
  projectIds: string[],
  onProgress?: (p: ScanProgress) => void,
  stampOf?: (path: string) => string | null,
  isCancelled: () => boolean = () => false
): Promise<ScanOutcome> {
  const stopHere = () => {
    if (isCancelled()) throw new ScanStopped();
  };
  const listed: ProjectItemInfo[] = await bridgeApi.getProjectItems(projectIds, {
    includeOffline: false,
    reportOffline: true,
  });
  stopHere();
  // Offline clips aren't read; each file is listed once under the files that couldn't be read.
  const offlinePaths = Array.from(new Set(listed.filter((i) => i.offline).map((i) => i.mediaPath)));
  const items = listed.filter((i) => !i.offline);
  const uniquePaths = deduplicatePaths(items);
  onProgress?.({ done: 0, total: uniquePaths.length });
  // Each file's stamp is taken before MediaInfo reads it, so a file replaced during or after the read shows as changed when a run starts.
  const stamps = new Map<string, string | null>();
  if (stampOf) for (const p of uniquePaths) stamps.set(p, stampOf(p));
  // Stop is looked at after each file: the file being read finishes, the rest are not read.
  const analysis = await engine.scanPaths(uniquePaths, (done, total) => {
    stopHere();
    onProgress?.({ done, total });
  });
  stopHere();

  const unreadable: Array<{ path: string; error: string }> = [];
  for (const [path, r] of analysis) {
    if (r.error) unreadable.push({ path, error: r.error });
  }
  for (const path of offlinePaths) unreadable.push({ path, error: OFFLINE_LINE });

  let results: ScanResult[] = [];
  const steady: SteadyClipInfo[] = [];
  for (const item of items) {
    const a = analysis.get(item.mediaPath);
    if (a && !a.error && a.isTargetType && !a.isVfr) steady.push({ id: item.id, name: item.name, frameRate: a.frameRate || null, projectId: item.projectId });
    if (!a || a.error || !a.isTargetType || !a.isVfr) continue;
    results.push({
      id: item.id,
      name: item.name,
      binPath: item.binPath,
      mediaKind: a.mediaKind as "video" | "movie",
      frameRate: a.frameRate,
      reason: a.vfrReasons.join("; "),
      tagged: false,
      selected: true,
      projectId: item.projectId,
      path: item.mediaPath,
      media: a.details,
      ...(stampOf ? { mediaStamp: stamps.has(item.mediaPath) ? stamps.get(item.mediaPath)! : stampOf(item.mediaPath) } : {}),
    });
  }

  // Mark clips that already carry the tag, so they aren't chosen again.
  if (results.length > 0) {
    const statuses = await bridgeApi.refreshTagStatuses(
      results.map((r) => ({ nodeId: r.id, projectId: r.projectId }))
    );
    const tagged = new Set(statuses.filter((s) => s.tagged).map((s) => s.nodeId));
    results = results.map((r) => ({ ...r, tagged: tagged.has(r.id) }));
  }
  results = defaultSelection(results);

  return {
    results,
    steady,
    unreadable,
    summary: {
      totalVfr: results.length,
      uniquePaths: new Set(results.map((r) => r.path)).size,
      candidatesVisited: items.length,
      alreadyTagged: results.filter((r) => r.tagged).length,
      errors: unreadable.length,
    },
  };
}

export interface UseScanReturn {
  scanning: boolean;
  progress: ScanProgress | null;
  results: ScanResult[];
  /** The clips the last scan found steady. */
  steady: SteadyClipInfo[];
  summary: ScanSummaryData | null;
  unreadable: Array<{ path: string; error: string }>;
  scanError: string | null;
  /** The last scan was stopped: nothing it read is kept. */
  scanStopped: boolean;
  startScan: (selectedProjectIds: string[]) => Promise<void>;
  stopScan: () => void;
  toggleSelect: (id: string) => void;
  setAllSelected: (selected: boolean) => void;
  setResults: React.Dispatch<React.SetStateAction<ScanResult[]>>;
}

export function useScan(
  bridgeApi: BridgeApi,
  engine: MediaInfoEngine | null,
  engineReady: boolean
): UseScanReturn {
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [results, setResults] = useState<ScanResult[]>([]);
  const [steady, setSteady] = useState<SteadyClipInfo[]>([]);
  const [summary, setSummary] = useState<ScanSummaryData | null>(null);
  const [unreadable, setUnreadable] = useState<Array<{ path: string; error: string }>>([]);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanStopped, setScanStopped] = useState(false);
  const [cancel] = useState<{ stop: boolean }>({ stop: false });

  const startScan = useCallback(
    async (selectedProjectIds: string[]) => {
      if (selectedProjectIds.length === 0) {
        setScanError("Choose at least one project, then scan.");
        return;
      }
      if (!engine || !engineReady) {
        setScanError("MediaInfo didn't start, so the panel can't read media files. Close and reopen the panel.");
        return;
      }
      setScanError(null);
      setScanStopped(false);
      cancel.stop = false;
      setScanning(true);
      setProgress(null);
      setResults([]);
      setSteady([]);
      setSummary(null);
      setUnreadable([]);
      try {
        const req = nodeRequire();
        const stampOf = req ? (p: string) => fileStamp(req("fs"), p) : undefined;
        const outcome = await runScan(bridgeApi, engine, selectedProjectIds, setProgress, stampOf, () => cancel.stop);
        setResults(outcome.results);
        setSteady(outcome.steady);
        setSummary(outcome.summary);
        setUnreadable(outcome.unreadable);
      } catch (e: unknown) {
        if (e instanceof ScanStopped) {
          setScanStopped(true);
          return;
        }
        const message = e instanceof Error ? e.message : "Scan failed unexpectedly.";
        setScanError(`Scan stopped. ${message}`);
        // Count the failure so a failed scan never reads as "none found".
        setSummary({ totalVfr: 0, uniquePaths: 0, candidatesVisited: 0, alreadyTagged: 0, errors: 1 });
      } finally {
        setScanning(false);
        setProgress(null);
      }
    },
    [bridgeApi, engine, engineReady, cancel]
  );

  const stopScan = useCallback(() => {
    cancel.stop = true;
  }, [cancel]);

  const toggleSelect = useCallback((id: string) => {
    setResults((prev) => prev.map((r) => (r.id === id ? { ...r, selected: !r.selected } : r)));
  }, []);

  const setAllSelected = useCallback((selected: boolean) => {
    setResults((prev) => prev.map((r) => ({ ...r, selected })));
  }, []);

  return {
    scanning,
    progress,
    results,
    steady,
    summary,
    unreadable,
    scanError,
    scanStopped,
    startScan,
    stopScan,
    toggleSelect,
    setAllSelected,
    setResults,
  };
}
