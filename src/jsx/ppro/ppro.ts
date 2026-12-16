/**
 * ExtendScript bridge for Premiere Pro DOM interaction.
 * Written in TypeScript (ES6), transpiled to ES3 by Bolt-CEP.
 * All functions return JSON strings for evalTS communication.
 */

import { callDidNotFail, normalizePath, premierePath, relinkWorked, samePath, saveAsWorked } from "../../shared/conform/results";
import { removeVfrTag, restoreVfrTag } from "../../shared/utils";
import { version as HOST_VERSION } from "../../../package.json";
import { SEARCH_BIN_NAME, isSearchBinName, searchBinIndex } from "../../shared/search-bin-name";

interface TraversalOptions {
  includeOffline?: boolean;
  /** Offline items come back marked `offline` instead of being left out, so the scan can list them. */
  reportOffline?: boolean;
}

const MAX_ITEMS_PER_PROJECT = 50000;

/** Text every tag carries, and what the search bin looks for. */
const TAG_MARKER = "PremiereVFRScannerTag";

/**
 * A project's id for the panel: its file path. Premiere's project list
 * reorders when a project opens or closes, so an index could point a later
 * Tag at the wrong project; a copied project shares its documentID.
 */
function projectKey(project: any, index: number): string {
  return project.path ? String(project.path) : "index:" + index;
}

/** The open projects, read afresh from Premiere each time: a project object can stop reading after a Save As. */
function openProjects(): any[] {
  const list: any[] = [];
  for (let i = 0, n = app.projects.numProjects; i < n; i++) list.push(app.projects[i]);
  return list;
}

/** Find an open project by the id projectKey gave it. Plain numbers still work as indexes. */
function findProject(projectId: string): any {
  const projects = openProjects();
  // Failing an exact match, the same file in another slash style or drive-letter case (Windows).
  let samePathProject: any = null;
  for (let i = 0; i < projects.length; i++) {
    const project = projects[i];
    const key = projectKey(project, i);
    if (key === projectId) return project;
    if (!samePathProject && project.path && normalizePath(key) === normalizePath(projectId)) samePathProject = project;
  }
  if (samePathProject) return samePathProject;
  const asIndex = projectId.indexOf("index:") === 0 ? projectId.substring(6) : projectId;
  if (/^\d+$/.test(asIndex)) {
    const n = parseInt(asIndex, 10);
    if (n >= 0 && n < projects.length) return projects[n];
  }
  return null;
}

/** The open project saved at `path` (another slash style or drive-letter case on Windows), or null. */
function projectAt(path: string): any {
  const projects = openProjects();
  for (let i = 0; i < projects.length; i++) {
    const p = projects[i];
    let at = "";
    try { at = p && p.path ? String(p.path) : ""; } catch (e) { at = ""; }
    if (at && samePath(at, path)) return p;
  }
  return null;
}

/** Wait in the script: Premiere can take a moment to list a project it has just saved. */
function pause(ms: number): void {
  // @ts-ignore $ is ExtendScript's global
  if (typeof $ !== "undefined" && $ && typeof $.sleep === "function") $.sleep(ms);
}

/** How often, and how far apart, the saved project is looked for after a Save As: two seconds in all. */
const SAVED_LOOKUPS = 20;
const SAVED_LOOKUP_MS = 100;

/**
 * The panel version this host script was built with (package.json at build time). The page checks it against its own:
 * after the panel's files are updated with Premiere still open, a reloaded page can be talking to the old host.
 */
export const hostVersion = (): string => JSON.stringify({ version: HOST_VERSION });

/**
 * Get all open projects in Premiere Pro.
 * Returns JSON array of ProjectInfo objects.
 */
/** True when `project` is Premiere's active project (app.project): the same path, else the same documentID. */
function isActiveProject(project: any): boolean {
  try {
    // @ts-ignore: `app` is Premiere's ExtendScript global, typed only in the host build.
    const active = app.project;
    if (!active) return false;
    const a = active.path ? String(active.path) : "";
    const p = project.path ? String(project.path) : "";
    if (a && p) return samePath(a, p);
    if (active.documentID && project.documentID) return String(active.documentID) === String(project.documentID);
  } catch (e) {
    // An older Premiere without app.project or documentID: no project is marked active.
  }
  return false;
}

export const getOpenProjects = (): string => {
  const projects: Array<{ id: string; name: string; path: string; active: boolean }> = [];

  const open = openProjects();
  let marked = false;
  for (let i = 0; i < open.length; i++) {
    const project = open[i];
    // Only one is active, even when two entries read the same path.
    const active = !marked && isActiveProject(project);
    if (active) marked = true;
    projects.push({
      id: projectKey(project, i),
      name: project.name,
      path: project.path || "",
      active: active,
    });
  }

  return JSON.stringify(projects);
};

/**
 * Get project items from selected projects with recursive bin traversal.
 * Skips sequences, offline items (when option disabled), null/empty media paths,
 * and existing "VFR" search bins.
 * Enforces 50,000 item limit per project.
 */
export const getProjectItems = (
  projectIdsJson: string,
  optionsJson: string
): string => {
  const projectIds: string[] = JSON.parse(projectIdsJson);
  const options: TraversalOptions = (optionsJson ? JSON.parse(optionsJson) : null) || {};
  const includeOffline = options.includeOffline || false;
  const reportOffline = options.reportOffline || false;

  const results: Array<{
    id: string;
    name: string;
    mediaPath: string;
    binPath: string;
    projectId: string;
    offline?: boolean;
  }> = [];

  for (const projectId of projectIds) {
    const project = findProject(projectId);
    if (!project) continue;
    const rootItem = project.rootItem;
    let itemCount = 0;

    function traverseBin(bin: any, binPath: string): void {
      if (itemCount >= MAX_ITEMS_PER_PROJECT) return;

      for (let i = 0; i < bin.children.numItems; i++) {
        if (itemCount >= MAX_ITEMS_PER_PROJECT) return;

        const item = bin.children[i];

        // Skip the panel's own search bin; it only mirrors tagged clips.
        if (item.type === 2 && isSearchBinName(item.name)) continue;

        // If it's a bin/folder, recurse
        if (item.type === 2) {
          traverseBin(item, binPath + "/" + item.name);
          continue;
        }

        // Skip sequences
        if (item.isSequence()) continue;

        // Offline items: left out, or marked when the panel asks to list them.
        let offline = false;
        if (!includeOffline && item.isOffline()) {
          if (!reportOffline) continue;
          offline = true;
        }

        // Skip items with null/empty media path
        const mediaPath = item.getMediaPath();
        if (!mediaPath || mediaPath === "") continue;

        itemCount++;
        const found: { id: string; name: string; mediaPath: string; binPath: string; projectId: string; offline?: boolean } = {
          id: item.nodeId || String(itemCount),
          name: item.name,
          mediaPath: mediaPath,
          binPath: binPath,
          projectId: projectId,
        };
        if (offline) found.offline = true;
        results.push(found);
      }
    }

    traverseBin(rootItem, project.name);
  }

  return JSON.stringify(results);
};

// --- Metadata Tagging ---

declare const ExternalObject: any;
declare const XMPMeta: any;

interface ApplyItem {
  id: string;
  nodeId: string;
  frameRate: string | null;
  projectId: string;
}

interface ApplyOptions {
  metadataField: "comment" | "logNote" | "description";
  applyColorLabel: boolean;
  labelIndex: number;
  createSearchBin?: boolean;
}

/**
 * Premiere's own names for the three columns, read from Premiere 26.5.3's
 * binary. The 0.2 build used Column.Intrinsic.Comment and
 * Column.Intrinsic.Description, which Premiere doesn't have.
 */
const METADATA_FIELD_PATHS: Record<string, string> = {
  comment: "Column.PropertyText.Comment",
  logNote: "Column.Intrinsic.LogNote",
  description: "Column.PropertyText.Description",
};

const PPRO_NS = "http://ns.adobe.com/premierePrivateProjectMetaData/1.0/";

/** Load Adobe's XMP library, the way Adobe's PProPanel sample edits project metadata. */
function loadXmp(): void {
  if (ExternalObject.AdobeXMPScript === undefined) {
    ExternalObject.AdobeXMPScript = new ExternalObject("lib:AdobeXMPScript");
  }
}

function readField(projectItem: any, field: string): string {
  loadXmp();
  const xmp = new XMPMeta(projectItem.getProjectMetadata());
  if (!xmp.doesPropertyExist(PPRO_NS, field)) return "";
  const prop = xmp.getProperty(PPRO_NS, field);
  return prop && prop.value ? String(prop.value) : "";
}

function writeField(projectItem: any, field: string, value: string): void {
  loadXmp();
  const xmp = new XMPMeta(projectItem.getProjectMetadata());
  if (value === "") {
    if (xmp.doesPropertyExist(PPRO_NS, field)) xmp.deleteProperty(PPRO_NS, field);
  } else {
    xmp.setProperty(PPRO_NS, field, value);
  }
  projectItem.setProjectMetadata(xmp.serialize(), [field]);
}

function getProjectByIndex(projectId: string): any {
  return findProject(projectId);
}

/**
 * Find a project item by nodeId via recursive bin traversal.
 */
function findProjectItemByNodeId(bin: any, nodeId: string): any {
  for (let i = 0; i < bin.children.numItems; i++) {
    const item = bin.children[i];
    if (item.nodeId === nodeId) return item;
    if (item.type === 2 && !isSearchBinName(item.name)) {
      const found = findProjectItemByNodeId(item, nodeId);
      if (found) return found;
    }
  }
  return null;
}

/**
 * The tag written for one clip: [VFR] [PremiereVFRScannerTag]. No rate since
 * 0.5.0.
 * Tags from older versions, [VFR 29.938] [...], still count: the marker is
 * what the scan and the search bin look for.
 */
function makeTag(): string {
  return "[VFR] [" + TAG_MARKER + "]";
}

/**
 * Add the "VFR Fixer" search bin at the top of each project unless the panel's bin is already there, under this name
 * or the earlier "VFR Scanner". Never removes or replaces a bin. Returns the name of the bin the project has after.
 */
function ensureSearchBin(project: any): { state: "created" | "existed"; name: string } {
  const bin = findSearchBin(project);
  if (bin) return { state: "existed", name: String(bin.name) };
  project.rootItem.createSmartBin(SEARCH_BIN_NAME, TAG_MARKER);
  return { state: "created", name: SEARCH_BIN_NAME };
}

/**
 * Tag the given clips: the tag goes at the start of the chosen column, with
 * whatever was there kept after it. Optionally sets a color label and adds the
 * search bin. Reads each column back after writing it.
 * Returns JSON: counts, errors, and per-clip originals for undo.
 */
export const applyVfrTags = (itemsJson: string, optionsJson: string): string => {
  const items: ApplyItem[] = JSON.parse(itemsJson);
  const options: ApplyOptions = JSON.parse(optionsJson);
  const field = METADATA_FIELD_PATHS[options.metadataField];

  let taggedCount = 0;
  let skippedAlreadyTagged = 0;
  let skippedNoFrameRate = 0;
  let labeledCount = 0;
  const errors: string[] = [];
  const taggedItems: Array<{
    id: string;
    nodeId: string;
    projectId: string;
    metadataField: string;
    originalValue: string;
    labelApplied: boolean;
    originalLabel: number;
  }> = [];
  const touchedProjects: Record<string, boolean> = {};

  for (const item of items) {
    if (!item.frameRate) {
      skippedNoFrameRate++;
      continue;
    }
    try {
      const project = getProjectByIndex(item.projectId);
      const projectItem = project ? findProjectItemByNodeId(project.rootItem, item.nodeId) : null;
      if (!projectItem) {
        errors.push("Clip not found in the project: " + item.id);
        continue;
      }

      const currentValue = readField(projectItem, field);
      if (currentValue.indexOf(TAG_MARKER) !== -1) {
        skippedAlreadyTagged++;
        continue;
      }

      const tag = makeTag();
      writeField(projectItem, field, currentValue ? tag + " " + currentValue : tag);
      if (readField(projectItem, field).indexOf(TAG_MARKER) === -1) {
        errors.push(projectItem.name + ": Premiere didn't keep the tag");
        continue;
      }

      let originalLabel = -1;
      let labelApplied = false;
      if (options.applyColorLabel) {
        try {
          originalLabel = projectItem.getColorLabel();
          projectItem.setColorLabel(options.labelIndex);
          labelApplied = true;
          labeledCount++;
        } catch (labelErr: any) {
          errors.push(projectItem.name + ": label not set (" + (labelErr.message || String(labelErr)) + ")");
        }
      }

      taggedItems.push({
        id: item.id,
        nodeId: item.nodeId,
        projectId: item.projectId,
        metadataField: options.metadataField,
        originalValue: currentValue,
        labelApplied: labelApplied,
        originalLabel: originalLabel,
      });
      touchedProjects[item.projectId] = true;
      taggedCount++;
    } catch (e: any) {
      errors.push(item.id + ": " + (e.message || String(e)));
    }
  }

  const searchBin = { name: SEARCH_BIN_NAME, createdCount: 0, skippedCount: 0 };
  if (options.createSearchBin) {
    for (const projectId in touchedProjects) {
      try {
        const project = getProjectByIndex(projectId);
        if (!project) continue;
        const made = ensureSearchBin(project);
        if (made.state === "created") searchBin.createdCount++;
        else searchBin.skippedCount++;
        searchBin.name = made.name;
      } catch (e: any) {
        errors.push("Search bin: " + (e.message || String(e)));
      }
    }
  }

  return JSON.stringify({
    taggedCount: taggedCount,
    skippedAlreadyTagged: skippedAlreadyTagged,
    skippedNoFrameRate: skippedNoFrameRate,
    labeledCount: labeledCount,
    restorableCount: taggedItems.length,
    errors: errors,
    taggedItems: taggedItems,
    searchBin: searchBin,
  });
};

/**
 * Undo the last tag batch: put back each clip's column text and its label.
 * Leaves the search bin; with no tags left it lists nothing.
 */
export const undoLastApply = (batchJson: string): string => {
  const batch: Array<{
    id: string;
    nodeId: string;
    projectId: string;
    metadataField: string;
    originalValue: string;
    labelApplied: boolean;
    originalLabel?: number;
  }> = JSON.parse(batchJson);

  let restoredCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for (const item of batch) {
    try {
      const project = getProjectByIndex(item.projectId);
      const projectItem = project ? findProjectItemByNodeId(project.rootItem, item.nodeId) : null;
      if (!projectItem) {
        skippedCount++;
        continue;
      }
      writeField(projectItem, METADATA_FIELD_PATHS[item.metadataField], item.originalValue);
      if (item.labelApplied && typeof item.originalLabel === "number" && item.originalLabel >= 0) {
        projectItem.setColorLabel(item.originalLabel);
      }
      restoredCount++;
    } catch (e: any) {
      skippedCount++;
      errors.push(item.id + ": " + (e.message || String(e)));
    }
  }

  return JSON.stringify({ restoredCount: restoredCount, skippedCount: skippedCount, errors: errors });
};

/**
 * After a conform relinked these clips: take the panel's own tag off the start of each column that has one
 * (removeVfrTag, so text the user wrote stays as it is), and read the column back. A clip with no panel tag is not
 * touched. The label goes back to `label.original` only when the clip still has `label.applied`, the one Tag set.
 * Returns JSON { removed: [{ clip, field, tag, labelBefore, labelAfter }], errors }.
 */
export const removePanelTags = (projectId: string, itemsJson: string): string => {
  const project = findProject(projectId);
  if (!project) return JSON.stringify({ error: "That project isn't open." });
  const items: Array<{ nodeId: string; label?: { original: number; applied: number } }> = JSON.parse(itemsJson);
  const removed: Array<{ clip: string; field: string; tag: string; labelBefore: number; labelAfter: number }> = [];
  const errors: string[] = [];
  for (const item of items) {
    try {
      const projectItem = findProjectItemByNodeId(project.rootItem, item.nodeId);
      if (!projectItem) continue;
      const found: Array<{ field: string; tag: string }> = [];
      for (const key in METADATA_FIELD_PATHS) {
        const field = METADATA_FIELD_PATHS[key];
        const value = readField(projectItem, field);
        const rest = removeVfrTag(value);
        if (rest === value) continue;
        writeField(projectItem, field, rest);
        if (readField(projectItem, field) !== rest) {
          errors.push(projectItem.name + ": Premiere didn't keep the change");
          continue;
        }
        found.push({ field: key, tag: value.substring(0, value.length - rest.length) });
      }
      if (found.length === 0) continue;
      const labelBefore = safe(() => projectItem.getColorLabel(), -1);
      let labelAfter = labelBefore;
      const l = item.label;
      if (l && l.original >= 0 && l.applied >= 0 && l.original !== l.applied && labelBefore === l.applied) {
        try {
          projectItem.setColorLabel(l.original);
          labelAfter = safe(() => projectItem.getColorLabel(), l.original);
        } catch (labelErr: any) {
          errors.push(projectItem.name + ": label not set back (" + (labelErr.message || String(labelErr)) + ")");
        }
      }
      for (const f of found) removed.push({ clip: item.nodeId, field: f.field, tag: f.tag, labelBefore: labelBefore, labelAfter: labelAfter });
    } catch (e: any) {
      errors.push(item.nodeId + ": " + (e.message || String(e)));
    }
  }
  return JSON.stringify({ removed: removed, errors: errors });
};

/**
 * Put back the tags removePanelTags took off, on clips Put Back relinked to their VFR files: the same tag text at the
 * start of the same column, the user's text after it. A column that has a panel tag already is left as it is. The
 * label goes back to labelBefore only when the clip still has labelAfter. Returns JSON { restored (clips), errors }.
 */
export const restorePanelTags = (projectId: string, tagsJson: string): string => {
  const project = findProject(projectId);
  if (!project) return JSON.stringify({ error: "That project isn't open." });
  const tags: Array<{ clip: string; field: string; tag: string; labelBefore: number; labelAfter: number }> = JSON.parse(tagsJson);
  const done: Record<string, boolean> = {};
  let restored = 0;
  const errors: string[] = [];
  for (const t of tags) {
    try {
      const field = METADATA_FIELD_PATHS[t.field];
      // Only ever the panel's own tag text: anything else in the record is not written.
      if (!field || typeof t.tag !== "string" || removeVfrTag(t.tag) !== "" || t.tag === "") continue;
      const projectItem = findProjectItemByNodeId(project.rootItem, t.clip);
      if (!projectItem) continue;
      const current = readField(projectItem, field);
      if (current.indexOf(TAG_MARKER) !== -1) continue;
      writeField(projectItem, field, restoreVfrTag(t.tag, current));
      if (readField(projectItem, field).indexOf(TAG_MARKER) === -1) {
        errors.push(projectItem.name + ": Premiere didn't keep the tag");
        continue;
      }
      if (t.labelBefore >= 0 && t.labelBefore !== t.labelAfter && safe(() => projectItem.getColorLabel(), -1) === t.labelAfter) {
        try { projectItem.setColorLabel(t.labelBefore); } catch (labelErr: any) {
          errors.push(projectItem.name + ": label not set back (" + (labelErr.message || String(labelErr)) + ")");
        }
      }
      if (!done[t.clip]) { done[t.clip] = true; restored++; }
    } catch (e: any) {
      errors.push(t.clip + ": " + (e.message || String(e)));
    }
  }
  return JSON.stringify({ restored: restored, errors: errors });
};

/** The panel's search bin at the top of the project ("VFR Fixer", else an earlier "VFR Scanner"), or null. */
function findSearchBin(project: any): any {
  const root = project.rootItem;
  const names: string[] = [];
  const bins: any[] = [];
  for (let i = 0; i < root.children.numItems; i++) {
    const child = root.children[i];
    if (child.type !== 2) continue;
    names.push(String(child.name));
    bins.push(child);
  }
  const at = searchBinIndex(names);
  return at < 0 ? null : bins[at];
}

/**
 * For each project: which tagged clips its search bin (VFR Fixer, or an earlier VFR Scanner) doesn't
 * list, and which it lists that lost the tag. Premiere updates a search bin
 * only on the metadata changes it hears about and misses some (search-bin.ts).
 * Returns JSON array of SearchBinStatus.
 */
export const searchBinStatus = (projectIdsJson: string): string => {
  const projectIds: string[] = JSON.parse(projectIdsJson);
  const out: any[] = [];
  for (const projectId of projectIds) {
    const project = findProject(projectId);
    if (!project) continue;
    const bin = findSearchBin(project);
    if (!bin) {
      out.push({ projectId: projectId, hasBin: false, taggedCount: 0, listedCount: 0, missing: [], stale: [], flushNodeId: null });
      continue;
    }
    const listed: Record<string, boolean> = {};
    for (let i = 0; i < bin.children.numItems; i++) listed[bin.children[i].nodeId] = true;
    const tagged: Record<string, boolean> = {};
    const missing: string[] = [];
    let taggedCount = 0;
    let flushNodeId: string | null = null;
    function walk(parent: any): void {
      for (let i = 0; i < parent.children.numItems; i++) {
        const item = parent.children[i];
        if (item.type === 2) {
          if (!isSearchBinName(item.name)) walk(item);
          continue;
        }
        if (String(item.getProjectMetadata()).indexOf(TAG_MARKER) === -1) continue;
        tagged[item.nodeId] = true;
        taggedCount++;
        if (!listed[item.nodeId]) missing.push(item.nodeId);
        else if (!flushNodeId) flushNodeId = item.nodeId;
      }
    }
    walk(project.rootItem);
    const stale: string[] = [];
    for (const nodeId in listed) if (!tagged[nodeId]) stale.push(nodeId);
    out.push({
      projectId: projectId,
      hasBin: true,
      binName: String(bin.name),
      taggedCount: taggedCount,
      listedCount: bin.children.numItems,
      missing: missing,
      stale: stale,
      flushNodeId: flushNodeId,
    });
  }
  return JSON.stringify(out);
};

/**
 * Save one clip's project metadata back unchanged, so Premiere tells its
 * search bins about it again. Returns JSON { saved }.
 */
export const resaveClipMetadata = (projectId: string, nodeId: string): string => {
  const project = findProject(projectId);
  const item = project ? findProjectItemByNodeId(project.rootItem, nodeId) : null;
  if (!item) return JSON.stringify({ saved: false });
  loadXmp();
  const fields: string[] = [];
  for (const key in METADATA_FIELD_PATHS) fields.push(METADATA_FIELD_PATHS[key]);
  item.setProjectMetadata(new XMPMeta(item.getProjectMetadata()).serialize(), fields);
  return JSON.stringify({ saved: true });
};

/**
 * For each clip, whether it already carries the tag in any column.
 * Returns JSON array of { nodeId, tagged }.
 */
export const refreshTagStatuses = (itemIdsJson: string): string => {
  const itemIds: Array<{ nodeId: string; projectId: string }> = JSON.parse(itemIdsJson);
  const statuses: Array<{ nodeId: string; tagged: boolean }> = [];
  for (const item of itemIds) {
    try {
      const project = getProjectByIndex(item.projectId);
      const projectItem = project ? findProjectItemByNodeId(project.rootItem, item.nodeId) : null;
      const tagged = projectItem
        ? String(projectItem.getProjectMetadata()).indexOf(TAG_MARKER) !== -1
        : false;
      statuses.push({ nodeId: item.nodeId, tagged: tagged });
    } catch (e) {
      statuses.push({ nodeId: item.nodeId, tagged: false });
    }
  }
  return JSON.stringify(statuses);
};

// --- Conform ---

/** Every clip (not bin, not sequence) in a project, by nodeId. */
function allItems(project: any): any[] {
  const out: any[] = [];
  function walk(bin: any): void {
    for (let i = 0; i < bin.children.numItems; i++) {
      const it = bin.children[i];
      if (it.type === 2) {
        if (!isSearchBinName(it.name)) walk(it);
        continue;
      }
      out.push(it);
    }
  }
  walk(project.rootItem);
  return out;
}

function safe(fn: () => any, fallback: any): any {
  try {
    return fn();
  } catch (e) {
    return fallback;
  }
}

/**
 * How the clips are used, for the plan's in-use split and warnings: track
 * items in any sequence (video or audio), speed changes, use inside a
 * multicam source sequence, attached proxies. Also counts the project's
 * After Effects comps and merged clips, which the conform can't reach.
 */
export const getClipUsage = (projectId: string, nodeIdsJson: string): string => {
  const project = findProject(projectId);
  if (!project) return JSON.stringify({ error: "That project isn't open." });
  const wanted: { [k: string]: any } = {};
  const ids: string[] = JSON.parse(nodeIdsJson);
  for (let i = 0; i < ids.length; i++) {
    wanted[ids[i]] = { nodeId: ids[i], trackItems: 0, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false };
  }
  let afterEffectsComps = 0;
  let mergedClips = 0;
  const items = allItems(project);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const path = safe(() => it.getMediaPath(), "") || "";
    if (/\.aep$/i.test(path)) afterEffectsComps++;
    if (safe(() => it.isMergedClip(), false)) mergedClips++;
    const w = wanted[it.nodeId];
    if (w) w.hasProxy = !!safe(() => it.hasProxy(), false);
  }
  for (let s = 0; s < project.sequences.numSequences; s++) {
    const seq = project.sequences[s];
    const seqItem = safe(() => seq.projectItem, null);
    const multicamSource = !!(seqItem && safe(() => seqItem.isMulticamClip(), false));
    const groups = [seq.videoTracks, seq.audioTracks];
    for (let g = 0; g < 2; g++) {
      const tracks = groups[g];
      for (let t = 0; t < tracks.numTracks; t++) {
        const clips = tracks[t].clips;
        for (let c = 0; c < clips.numItems; c++) {
          const ti = clips[c];
          const pi = safe(() => ti.projectItem, null);
          if (!pi) continue;
          const w = wanted[pi.nodeId];
          if (!w) continue;
          w.trackItems++;
          const sp = safe(() => ti.getSpeed(), 1);
          if (sp !== 1 && sp !== undefined && sp !== null) w.speedChanged = true;
          if (multicamSource) w.inMulticam = true;
        }
      }
    }
  }
  const usage: any[] = [];
  for (let i = 0; i < ids.length; i++) usage.push(wanted[ids[i]]);
  return JSON.stringify({ usage: usage, afterEffectsComps: afterEffectsComps, mergedClips: mergedClips });
};

/**
 * For each media path, the nodeIds of every project item that points at it
 * right now. Matches the way relinkMedia does: same allItems walk, sequences
 * skipped, paths compared with normalizePath. Returns JSON { items: { path: [nodeId] } },
 * keyed by the paths as they were asked for.
 */
export const getItemsByMediaPath = (projectId: string, pathsJson: string): string => {
  const project = findProject(projectId);
  if (!project) return JSON.stringify({ error: "That project isn't open." });
  const paths: string[] = JSON.parse(pathsJson);
  const out: { [k: string]: string[] } = {};
  const asked: { [k: string]: string[] } = {};
  for (let i = 0; i < paths.length; i++) {
    out[paths[i]] = [];
    const k = normalizePath(paths[i]);
    if (!asked[k]) asked[k] = [];
    asked[k].push(paths[i]);
  }
  const items = allItems(project);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (safe(() => it.isSequence(), false)) continue;
    const path = safe(() => it.getMediaPath(), "");
    const keys = path ? asked[normalizePath(path)] : undefined;
    if (!keys) continue;
    for (let j = 0; j < keys.length; j++) out[keys[j]].push(it.nodeId);
  }
  return JSON.stringify({ items: out });
};

/**
 * Relink every clip that uses each old file to its conformed copy. Subclips
 * are separate items with the same media path and get their own
 * changeMediaPath (relinking the master leaves them on the old file, as tested).
 * Positions held to the tick in that test.
 *
 * A pair may carry `ids`, the node IDs of the only items to relink on that path. Items on the path that are not in `ids`
 * are left alone. More than one pair can start from one path (one original with several copies); an item goes with the
 * pair that lists its node ID, else the first pair with no `ids`.
 */
export const relinkMedia = (projectId: string, pairsJson: string): string => {
  const project = findProject(projectId);
  if (!project) return JSON.stringify({ error: "That project isn't open." });
  const pairs: Array<{ from: string; to: string; ids?: string[] }> = JSON.parse(pairsJson);
  // Keyed by normalizePath, so a clip Premiere reports as C:\Media\a.mov is found when c:/media/a.mov was asked for.
  const byPath: { [k: string]: Array<{ from: string; to: string; ids?: string[] }> } = {};
  for (let i = 0; i < pairs.length; i++) {
    const k = normalizePath(pairs[i].from);
    if (!byPath[k]) byPath[k] = [];
    byPath[k].push(pairs[i]);
  }
  const results: { [k: string]: { relinked: number; failed: number; errors: string[] } } = {};
  for (let i = 0; i < pairs.length; i++) results[pairs[i].from] = { relinked: 0, failed: 0, errors: [] };
  const items = allItems(project);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (safe(() => it.isSequence(), false)) continue;
    const path = safe(() => it.getMediaPath(), "");
    const candidates = path ? byPath[normalizePath(path)] : undefined;
    if (!candidates) continue;
    let pair: { from: string; to: string; ids?: string[] } | undefined = undefined;
    for (let c = 0; c < candidates.length && !pair; c++) {
      const ids = candidates[c].ids;
      if (!ids) continue;
      for (let d = 0; d < ids.length; d++) if (ids[d] === it.nodeId) { pair = candidates[c]; break; }
    }
    for (let c = 0; c < candidates.length && !pair; c++) if (!candidates[c].ids) pair = candidates[c];
    if (!pair) continue;
    // Backslashes on Windows: Premiere refuses D:/folder/a.mov there (the folder picker returns forward slashes).
    const to = premierePath(pair.to);
    const r = results[pair.from];
    try {
      if (!it.canChangeMediaPath()) {
        r.failed++;
        r.errors.push(it.name + ": Premiere won't relink this clip.");
        continue;
      }
      const returned = it.changeMediaPath(to, true);
      // A refusal comes back as a nonzero code, not false, so read the path back too.
      if (!relinkWorked(returned, to, safe(() => it.getMediaPath(), ""))) {
        r.failed++;
        r.errors.push(it.name + ": the relink didn't take.");
      } else r.relinked++;
    } catch (e: any) {
      r.failed++;
      r.errors.push(it.name + ": " + (e && e.message ? e.message : String(e)));
    }
  }
  return JSON.stringify({ results: results });
};

/**
 * Save the project to a new file and switch to it: Premiere's saveAs keeps the original file as last saved.
 * With a second project open, Premiere 2027 leaves the project object it was called on unreadable after the save
 * (path and name read empty) while the save has worked, so the saved project is looked up again among the open
 * projects by its new path, for up to two seconds. Only when it isn't there did the save fail.
 */
export const saveProjectAs = (projectId: string, newPath: string): string => {
  const project = findProject(projectId);
  if (!project) return JSON.stringify({ error: "That project isn't open." });
  // A project already open at that path would look like a saved copy; the panel never picks such a path.
  const openBefore = projectAt(newPath);
  let returned: any = false;
  try {
    returned = project.saveAs(premierePath(newPath));
  } catch (e: any) {
    return JSON.stringify({ error: "Save As failed: " + (e && e.message ? e.message : String(e)) });
  }
  if (!openBefore) {
    let saved = projectAt(newPath);
    for (let n = 0; !saved && n < SAVED_LOOKUPS; n++) {
      pause(SAVED_LOOKUP_MS);
      saved = projectAt(newPath);
    }
    // The project is at the new path, so the save happened, whatever saveAs returned.
    if (saved) return JSON.stringify({ ok: true, path: String(saved.path), name: String(saved.name) });
  }
  // A failed Save As can return a nonzero code and leave the project at its old path. Read where it is now afresh.
  const still = findProject(projectId);
  let now = "";
  let name = "";
  try {
    const p = still || project;
    now = String(p.path || "");
    name = String(p.name || "");
  } catch (e) {
    now = "";
  }
  return JSON.stringify({ ok: saveAsWorked(returned, newPath, now), path: now, name: name });
};

/** Save the project where it is (before the forced backup copy is made on disk). */
export const saveProject = (projectId: string): string => {
  const project = findProject(projectId);
  if (!project) return JSON.stringify({ error: "That project isn't open." });
  let returned: any = true;
  try {
    returned = project.save();
  } catch (e: any) {
    return JSON.stringify({ error: "Premiere couldn't save the project." });
  }
  if (!callDidNotFail(returned)) return JSON.stringify({ error: "Premiere couldn't save the project." });
  return JSON.stringify({ ok: true, path: String(project.path) });
};

/** Premiere's own application folder, where its system presets are. */
export const premiereAppPath = (): string => JSON.stringify({ path: String(app.path), version: String(app.version) });

/**
 * Queue files in Media Encoder with per-clip presets and start the queue.
 * The free path the developer offers but doesn't support; no relink here.
 */
export const sendToMediaEncoder = (jobsJson: string): string => {
  const jobs: Array<{ source: string; output: string; preset: string }> = JSON.parse(jobsJson);
  // Nothing to queue: don't open Media Encoder for it.
  if (jobs.length === 0) return JSON.stringify({ queued: [], errors: [] });
  app.encoder.launchEncoder();
  const queued: string[] = [];
  const errors: string[] = [];
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i];
    try {
      const id = app.encoder.encodeFile(premierePath(j.source), premierePath(j.output), premierePath(j.preset), 0, 0);
      if (id === 0 || id === "0" || id === false) errors.push(j.source + ": Media Encoder didn't take the job.");
      else queued.push(j.source);
    } catch (e: any) {
      errors.push(j.source + ": " + (e && e.message ? e.message : String(e)));
    }
  }
  if (queued.length > 0) app.encoder.startBatch();
  return JSON.stringify({ queued: queued, errors: errors });
};
