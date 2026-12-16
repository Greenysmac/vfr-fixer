/**
 * Bridge API adapter for CEP panel.
 * Detects CEP vs. browser environment and provides appropriate implementations.
 * In CEP mode: uses CSInterface evalScript for ExtendScript calls, Node.js require for MediaInfo.
 * In mock mode: returns static mock data for browser development.
 */

import {
  ProjectInfo,
  ProjectItemInfo,
  ApplyOptions,
  ApplyResult,
  MediaInfoResult,
  TaggedItem,
  UndoResult,
} from "../../shared/types";
import { createMediaInfoEngine, MediaInfoEngine } from "./mediainfo-engine";
import type { SearchBinStatus } from "./search-bin";
import { hostScriptPath } from "./host-check";
import { version as PANEL_VERSION } from "../../../package.json";

// Timeout for ExtendScript calls (30 seconds)
const EVAL_TIMEOUT_MS = 30000;
// The host version check and the host reload are small; they get the same wait as a listing call.
const HOST_CHECK_TIMEOUT_MS = EVAL_TIMEOUT_MS;

/**
 * Detect if running in a CEP environment with Node.js access.
 */
export function hasCepEnvironment(): boolean {
  return (
    typeof window !== "undefined" &&
    (typeof (window as any).__adobe_cep__ !== "undefined" ||
     typeof (window as any).cep_node !== "undefined")
  );
}

/**
 * Call an ExtendScript function via CSInterface.evalScript.
 * Wraps the call in a Promise with JSON argument serialization.
 * The ExtendScript functions are registered under the __premiere_vfr_scanner__ namespace.
 */
function evalTS(fnName: string, ...args: string[]): Promise<string> {
  // Build the ExtendScript call — functions are on the global namespace object
  const ns = "__premiere_vfr_scanner__";
  // An undefined argument used to become an empty slot, `fn("[...]", )`,
  // which ExtendScript reads as undefined and JSON.parse then rejects.
  const argsStr = args
    .map((a) => (a === undefined ? "null" : JSON.stringify(a)))
    .join(", ");
  return runScript(`try { var result = $["${ns}"].${fnName}(${argsStr}); result; } catch(e) { "EvalScript error: " + e.message; }`, fnName);
}

/** Run one script in Premiere's ExtendScript; rejects on an empty answer or one that starts "EvalScript error". */
function runScript(script: string, what: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    try {
      // CEP injects window.__adobe_cep__ into every panel; CSInterface.js is
      // only a wrapper around it and this panel does not load that file.
      const w = window as any;
      let run: ((script: string, cb: (r: string) => void) => void) | null = null;
      if (w.__adobe_cep__ && typeof w.__adobe_cep__.evalScript === "function") {
        run = (sc, cb) => w.__adobe_cep__.evalScript(sc, cb);
      } else if (w.CSInterface) {
        const csInterface = new w.CSInterface();
        run = (sc, cb) => csInterface.evalScript(sc, cb);
      }
      if (!run) {
        reject(new Error("CEP evalScript not available"));
        return;
      }

      run(script, (result: string) => {
        if (!result || result === "undefined" || result.startsWith("EvalScript error")) {
          reject(new Error(result || `ExtendScript error in ${what}`));
        } else {
          resolve(result);
        }
      });
    } catch (e: any) {
      reject(e);
    }
  });
}

/**
 * Wrap a promise with a timeout.
 * Returns a promise that rejects if the call takes longer than timeoutMs.
 */
function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = EVAL_TIMEOUT_MS
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`ExtendScript call timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    promise.then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

// --- CEP Mode Implementation ---

/** The host's version, or null when it has none: a host from before 0.6.0 has no hostVersion, and no host means no namespace. */
async function cepHostVersion(): Promise<string | null> {
  let raw: string;
  try {
    raw = await withTimeout(evalTS("hostVersion"), HOST_CHECK_TIMEOUT_MS);
  } catch (e: any) {
    // The host answered with an error (no such function, no namespace): it isn't this version. A timeout is no answer.
    if (e && typeof e.message === "string" && e.message.indexOf("EvalScript error") === 0) return null;
    throw e;
  }
  try {
    const out = JSON.parse(raw);
    return out && typeof out.version === "string" ? out.version : null;
  } catch {
    return null;
  }
}

/** Load the panel's own host file again with $.evalFile, as Premiere does from the manifest's ScriptPath when the panel opens. */
async function cepReloadHost(): Promise<void> {
  const w = window as any;
  const dir = w.__adobe_cep__ && typeof w.__adobe_cep__.getSystemPath === "function" ? w.__adobe_cep__.getSystemPath("extension") : null;
  if (!dir) throw new Error("The panel's folder is not known.");
  const file = JSON.stringify(hostScriptPath(String(dir)));
  await withTimeout(runScript(`try { $.evalFile(new File(${file})); "ok"; } catch(e) { "EvalScript error: " + e.message; }`, "evalFile"), HOST_CHECK_TIMEOUT_MS);
}

async function cepGetOpenProjects(timeoutMs: number = EVAL_TIMEOUT_MS): Promise<ProjectInfo[]> {
  try {
    const result = await withTimeout(evalTS("getOpenProjects"), timeoutMs);
    return JSON.parse(result);
  } catch (e: any) {
    // Not logged here: the quiet refresh asks every few seconds, and App logs the first failure of a run once.
    throw new Error(`Premiere could not list the open projects: ${e.message}`);
  }
}

async function cepGetProjectItems(
  projectIds: string[],
  options: { includeOffline?: boolean; reportOffline?: boolean } = {}
): Promise<ProjectItemInfo[]> {
  try {
    const result = await withTimeout(
      evalTS(
        "getProjectItems",
        JSON.stringify(projectIds),
        JSON.stringify(options)
      )
    );
    return JSON.parse(result);
  } catch (e: any) {
    console.error("getProjectItems failed:", e.message);
    // Thrown, not swallowed: an empty list here read as "zero VFR found".
    throw new Error(`Premiere could not list the project's clips: ${e.message}`);
  }
}

/** One clip handed to Tag. nodeId is Premiere's id for the project item. */
export interface TagRequestItem {
  id: string;
  nodeId: string;
  frameRate: string | null;
  projectId: string;
}

// Tagging and undo touch every clip; give them longer than a listing call.
const WRITE_TIMEOUT_MS = 120000;

async function cepApplyVfrTags(
  items: TagRequestItem[],
  options: ApplyOptions
): Promise<ApplyResult> {
  try {
    const result = await withTimeout(
      evalTS("applyVfrTags", JSON.stringify(items), JSON.stringify(options)),
      WRITE_TIMEOUT_MS
    );
    return JSON.parse(result);
  } catch (e: any) {
    console.error("applyVfrTags failed:", e.message);
    throw new Error(`Premiere could not mark the clips: ${e.message}`);
  }
}

async function cepUndoLastApply(items: TaggedItem[]): Promise<UndoResult> {
  try {
    const result = await withTimeout(
      evalTS("undoLastApply", JSON.stringify(items)),
      WRITE_TIMEOUT_MS
    );
    return JSON.parse(result);
  } catch (e: any) {
    console.error("undoLastApply failed:", e.message);
    throw new Error(`Premiere could not remove the marks: ${e.message}`);
  }
}

async function cepRefreshTagStatuses(
  items: Array<{ nodeId: string; projectId: string }>
): Promise<Array<{ nodeId: string; tagged: boolean }>> {
  try {
    const result = await withTimeout(
      evalTS("refreshTagStatuses", JSON.stringify(items))
    );
    return JSON.parse(result);
  } catch (e: any) {
    console.error("refreshTagStatuses failed:", e.message);
    throw new Error(`Premiere could not read the clips' marks: ${e.message}`);
  }
}

async function cepSearchBinStatus(projectIds: string[]): Promise<SearchBinStatus[]> {
  try {
    return JSON.parse(await withTimeout(evalTS("searchBinStatus", JSON.stringify(projectIds)), WRITE_TIMEOUT_MS));
  } catch (e: any) {
    console.error("searchBinStatus failed:", e.message);
    throw new Error(`Premiere could not read the search bin: ${e.message}`);
  }
}

async function cepResaveClipMetadata(projectId: string, nodeId: string): Promise<void> {
  try {
    await withTimeout(evalTS("resaveClipMetadata", projectId, nodeId));
  } catch (e: any) {
    console.error("resaveClipMetadata failed:", e.message);
  }
}

// --- Conform ---

import type { ClipUsage } from "../../shared/conform/plan";
import type { RemovedTag } from "../../shared/conform/record";

export interface UsageReport {
  usage: ClipUsage[];
  afterEffectsComps: number;
  mergedClips: number;
}

export type RelinkResults = Record<string, { relinked: number; failed: number; errors: string[] }>;

// Walking every sequence or relinking a big project can take minutes.
const LONG_TIMEOUT_MS = 600000;

async function cepCall<T>(fn: string, what: string, timeout: number, ...args: string[]): Promise<T> {
  let raw: string;
  try {
    raw = await withTimeout(evalTS(fn, ...args), timeout);
  } catch (e: any) {
    throw new Error(`Premiere could not ${what}: ${e.message}`);
  }
  const out = JSON.parse(raw);
  if (out && out.error) throw new Error(`Premiere could not ${what}: ${out.error}`);
  return out as T;
}

const cepConform = {
  getClipUsage: (projectId: string, nodeIds: string[]) =>
    cepCall<UsageReport>("getClipUsage", "read how the clips are used", LONG_TIMEOUT_MS, projectId, JSON.stringify(nodeIds)),
  getItemsByMediaPath: async (projectId: string, paths: string[], timeoutMs: number = LONG_TIMEOUT_MS) =>
    (await cepCall<{ items: Record<string, string[]> }>("getItemsByMediaPath", "read which clips use the files", timeoutMs, projectId, JSON.stringify(paths))).items,
  relinkMedia: async (projectId: string, pairs: Array<{ from: string; to: string }>) =>
    (await cepCall<{ results: RelinkResults }>("relinkMedia", "relink the clips", LONG_TIMEOUT_MS, projectId, JSON.stringify(pairs))).results,
  removePanelTags: async (projectId: string, items: Array<{ nodeId: string; label?: { original: number; applied: number } }>) =>
    (await cepCall<{ removed: RemovedTag[]; errors: string[] }>("removePanelTags", "take the marks off the relinked clips", LONG_TIMEOUT_MS, projectId, JSON.stringify(items))).removed,
  restorePanelTags: async (projectId: string, tags: RemovedTag[]) =>
    (await cepCall<{ restored: number; errors: string[] }>("restorePanelTags", "put the marks back on the clips", LONG_TIMEOUT_MS, projectId, JSON.stringify(tags))).restored,
  saveProjectAs: (projectId: string, path: string) =>
    cepCall<{ ok: boolean; path: string; name: string }>("saveProjectAs", "save the copy of the project", LONG_TIMEOUT_MS, projectId, path),
  saveProject: async (projectId: string) => {
    await cepCall("saveProject", "save the project", LONG_TIMEOUT_MS, projectId);
  },
  premiereAppPath: () => cepCall<{ path: string; version: string }>("premiereAppPath", "say where it is installed", EVAL_TIMEOUT_MS),
  sendToMediaEncoder: (jobs: Array<{ source: string; output: string; preset: string }>) =>
    cepCall<{ queued: string[]; errors: string[] }>("sendToMediaEncoder", "queue the files in Media Encoder", LONG_TIMEOUT_MS, JSON.stringify(jobs)),
};

const mockConform: typeof cepConform = {
  getClipUsage: async (_p, ids) => ({
    usage: ids.map((nodeId, i) => ({ nodeId, trackItems: i % 3 === 0 ? 2 : 0, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false })),
    afterEffectsComps: 0,
    mergedClips: 0,
  }),
  getItemsByMediaPath: async (_p, paths) => Object.fromEntries(paths.map((x) => [x, []])),
  relinkMedia: async (_p, pairs) => Object.fromEntries(pairs.map((x) => [x.from, { relinked: 1, failed: 0, errors: [] }])),
  removePanelTags: async () => [],
  restorePanelTags: async () => 0,
  saveProjectAs: async (_p, path) => ({ ok: true, path, name: path.split("/").pop() || path }),
  saveProject: async () => {},
  premiereAppPath: async () => ({ path: "/Applications/Adobe Premiere Pro 2026/Adobe Premiere Pro 2026.app", version: "26.5.3" }),
  sendToMediaEncoder: async (jobs) => ({ queued: jobs.map((j) => j.source), errors: [] }),
};

// --- Mock Mode Implementation ---

const MOCK_PROJECTS: ProjectInfo[] = [
  {
    id: "0",
    name: "Wedding Project",
    path: "/Users/editor/Projects/Wedding.prproj",
  },
  {
    id: "1",
    name: "Corporate Video",
    path: "/Users/editor/Projects/Corporate.prproj",
  },
];

const MOCK_ITEMS: ProjectItemInfo[] = [
  {
    id: "item-1",
    name: "interview_01.mp4",
    mediaPath: "/media/interview_01.mp4",
    binPath: "Wedding Project/Footage",
    projectId: "0",
  },
  {
    id: "item-2",
    name: "broll_park.mov",
    mediaPath: "/media/broll_park.mov",
    binPath: "Wedding Project/B-Roll",
    projectId: "0",
  },
  {
    id: "item-3",
    name: "ceremony.mp4",
    mediaPath: "/media/ceremony.mp4",
    binPath: "Wedding Project/Footage",
    projectId: "0",
  },
  {
    id: "item-4",
    name: "presentation.mp4",
    mediaPath: "/media/presentation.mp4",
    binPath: "Corporate Video/Main",
    projectId: "1",
  },
  {
    id: "item-5",
    name: "screen_recording.mov",
    mediaPath: "/media/screen_recording.mov",
    binPath: "Corporate Video/Screens",
    projectId: "1",
  },
];

const MOCK_SCAN_RESULTS: Map<string, MediaInfoResult> = new Map([
  [
    "/media/interview_01.mp4",
    {
      path: "/media/interview_01.mp4",
      isTargetType: true,
      mediaKind: "movie",
      isVfr: true,
      vfrReasons: ["FrameRate_Mode: Variable"],
      videoTrackCount: 1,
      audioTrackCount: 1,
      frameRate: "29.970",
    },
  ],
  [
    "/media/broll_park.mov",
    {
      path: "/media/broll_park.mov",
      isTargetType: true,
      mediaKind: "video",
      isVfr: true,
      vfrReasons: ["FrameRate range: 23.976-30.000"],
      videoTrackCount: 1,
      audioTrackCount: 0,
      frameRate: "23.976",
    },
  ],
  [
    "/media/ceremony.mp4",
    {
      path: "/media/ceremony.mp4",
      isTargetType: true,
      mediaKind: "movie",
      isVfr: true,
      vfrReasons: ["FrameRate_Mode_Original: Variable"],
      videoTrackCount: 1,
      audioTrackCount: 2,
      frameRate: "59.940",
    },
  ],
  [
    "/media/presentation.mp4",
    {
      path: "/media/presentation.mp4",
      isTargetType: true,
      mediaKind: "movie",
      isVfr: true,
      vfrReasons: ["FrameRate_Mode: Variable"],
      videoTrackCount: 1,
      audioTrackCount: 1,
      frameRate: "30.000",
    },
  ],
  [
    "/media/screen_recording.mov",
    {
      path: "/media/screen_recording.mov",
      isTargetType: true,
      mediaKind: "video",
      isVfr: true,
      vfrReasons: ["FrameRate range: 10.000-60.000"],
      videoTrackCount: 1,
      audioTrackCount: 0,
      frameRate: "60.000",
    },
  ],
]);

function mockGetOpenProjects(): Promise<ProjectInfo[]> {
  return Promise.resolve(MOCK_PROJECTS);
}

function mockGetProjectItems(): Promise<ProjectItemInfo[]> {
  return Promise.resolve(MOCK_ITEMS);
}

// Mock tag state so the browser-only UI walks the same flow as Premiere.
const mockTagged = new Set<string>();

function mockApplyVfrTags(
  items: TagRequestItem[],
  options: ApplyOptions
): Promise<ApplyResult> {
  const taggedItems: TaggedItem[] = [];
  let skippedAlreadyTagged = 0;
  for (const item of items) {
    if (mockTagged.has(item.nodeId)) {
      skippedAlreadyTagged++;
      continue;
    }
    mockTagged.add(item.nodeId);
    taggedItems.push({
      id: item.id,
      nodeId: item.nodeId,
      projectId: item.projectId,
      metadataField: options.metadataField,
      originalValue: "",
      labelApplied: options.applyColorLabel,
      originalLabel: options.applyColorLabel ? 0 : -1,
    });
  }
  return Promise.resolve({
    taggedCount: taggedItems.length,
    skippedAlreadyTagged,
    skippedNoFrameRate: 0,
    labeledCount: options.applyColorLabel ? taggedItems.length : 0,
    restorableCount: taggedItems.length,
    errors: [],
    taggedItems,
    searchBin: {
      name: "VFR Fixer",
      createdCount: options.createSearchBin ? 1 : 0,
      skippedCount: 0,
    },
  });
}

function mockUndoLastApply(items: TaggedItem[]): Promise<UndoResult> {
  for (const item of items) mockTagged.delete(item.nodeId);
  return Promise.resolve({ restoredCount: items.length, skippedCount: 0, errors: [] });
}

function mockRefreshTagStatuses(
  items: Array<{ nodeId: string; projectId: string }>
): Promise<Array<{ nodeId: string; tagged: boolean }>> {
  return Promise.resolve(
    items.map((i) => ({ nodeId: i.nodeId, tagged: mockTagged.has(i.nodeId) }))
  );
}

function mockSearchBinStatus(projectIds: string[]): Promise<SearchBinStatus[]> {
  return Promise.resolve(
    projectIds.map((projectId) => ({
      projectId,
      hasBin: true,
      taggedCount: mockTagged.size,
      listedCount: mockTagged.size,
      missing: [],
      stale: [],
      flushNodeId: null,
    }))
  );
}

function mockResaveClipMetadata(): Promise<void> {
  return Promise.resolve();
}

// --- Public API ---

export interface BridgeApi {
  /** The ExtendScript host's version (null: it has none, so it is older or not loaded). Throws when Premiere doesn't answer. */
  hostVersion(): Promise<string | null>;
  /** Load the panel's own host file again. */
  reloadHost(): Promise<void>;
  /** `timeoutMs` is for a call that has to wait behind a slow one (Premiere runs scripts one at a time). */
  getOpenProjects(timeoutMs?: number): Promise<ProjectInfo[]>;
  getProjectItems(
    projectIds: string[],
    options?: { includeOffline?: boolean; reportOffline?: boolean }
  ): Promise<ProjectItemInfo[]>;
  applyVfrTags(items: TagRequestItem[], options: ApplyOptions): Promise<ApplyResult>;
  undoLastApply(items: TaggedItem[]): Promise<UndoResult>;
  refreshTagStatuses(
    items: Array<{ nodeId: string; projectId: string }>
  ): Promise<Array<{ nodeId: string; tagged: boolean }>>;
  /** What each project's search bin lists against what carries the tag. */
  searchBinStatus(projectIds: string[]): Promise<SearchBinStatus[]>;
  /** Save one clip's metadata back unchanged so Premiere's search bins hear about it. */
  resaveClipMetadata(projectId: string, nodeId: string): Promise<void>;
  conform: typeof cepConform;
  isCepMode(): boolean;
}

/**
 * Create the bridge API instance based on environment detection.
 */
export function createBridgeApi(): BridgeApi {
  const cepMode = hasCepEnvironment();

  return {
    isCepMode: () => cepMode,
    hostVersion: cepMode ? cepHostVersion : async () => PANEL_VERSION,
    reloadHost: cepMode ? cepReloadHost : async () => {},
    getOpenProjects: cepMode ? cepGetOpenProjects : mockGetOpenProjects,
    getProjectItems: cepMode ? cepGetProjectItems : mockGetProjectItems,
    applyVfrTags: cepMode ? cepApplyVfrTags : mockApplyVfrTags,
    undoLastApply: cepMode ? cepUndoLastApply : mockUndoLastApply,
    refreshTagStatuses: cepMode ? cepRefreshTagStatuses : mockRefreshTagStatuses,
    searchBinStatus: cepMode ? cepSearchBinStatus : mockSearchBinStatus,
    resaveClipMetadata: cepMode ? cepResaveClipMetadata : mockResaveClipMetadata,
    conform: cepMode ? cepConform : mockConform,
  };
}

/**
 * Get the MediaInfo engine instance.
 * In CEP mode: returns the real Node.js-based engine.
 * In mock mode: returns a mock engine with static results.
 */
export function getMediaInfoEngine(): MediaInfoEngine {
  if (hasCepEnvironment()) {
    return createMediaInfoEngine();
  }

  // Mock engine for browser development
  return {
    async initialize() {},
    async analyzePath(filePath: string): Promise<MediaInfoResult> {
      return (
        MOCK_SCAN_RESULTS.get(filePath) || {
          path: filePath,
          isTargetType: false,
          mediaKind: "other",
          isVfr: false,
          vfrReasons: [],
          videoTrackCount: 0,
          audioTrackCount: 0,
          frameRate: null,
        }
      );
    },
    async scanPaths(paths: string[]): Promise<Map<string, MediaInfoResult>> {
      const results = new Map<string, MediaInfoResult>();
      for (const p of paths) {
        results.set(p, await this.analyzePath(p));
      }
      return results;
    },
    dispose() {},
  };
}
