/**
 * The panel's preferences, asked once in the first-run questions and changed
 * later under Settings at the top of the panel.
 *
 * Kept in localStorage as one JSON value. Earlier versions kept the codec
 * and label choices under their own keys; those carry over once. The Speed
 * setting is gone (HEVC and H.264 became hardware only); a stored one is
 * dropped without a word. H.264 left the panel later: a stored H.264 pick loads as HEVC.
 */
import type { Codec, HevcMode } from "../../shared/conform/encode";
import type { Layout } from "../../shared/conform/plan";
import type { MetadataField } from "../../shared/types";

export interface PanelSettings {
  /** The first-run questions have been answered. */
  setupDone: boolean;
  /** The codec for the new media, set in the Conform step's codec choice and kept for next time. */
  codec: Codec;
  /** True once someone picked the codec; until then the Conform step preselects the recommended one for this machine. */
  codecPicked: boolean;
  /** How HEVC is made, picked at Conform under the HEVC option: "fast" (hardware where it can) or "smaller" (libx265). */
  hevcMode: HevcMode;
  layout: Layout;
  /** The flat layout's folder. */
  folder: string;
  /** false: a new project linked to the new media (the default). true: relink this project after a backup. */
  relinkThisProject: boolean;
  field: MetadataField;
  label: boolean;
  labelIndex: number;
  searchBin: boolean;
  /** WARNING_GROUPS keys whose Conform warnings are turned off. Empty by default: all on. */
  warningsOff: string[];
  /** Ask GitHub once a day whether a newer version is out (update-check.ts). On unless turned off; missing reads as on. */
  updateCheck?: boolean;
}

export const DEFAULT_SETTINGS: PanelSettings = {
  setupDone: false,
  codec: "prores",
  codecPicked: false,
  hevcMode: "fast",
  layout: "mirror",
  folder: "",
  relinkThisProject: false,
  field: "comment",
  label: true,
  labelIndex: 15,
  searchBin: true,
  warningsOff: [],
  updateCheck: true,
};

const KEY = "premiere-vfr-scanner:settings";
const OLD = "premiere-vfr-scanner:";

type Store = Pick<Storage, "getItem" | "setItem">;

function store(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(s: Store | null = store()): PanelSettings {
  if (!s) return { ...DEFAULT_SETTINGS };
  try {
    const raw = s.getItem(KEY);
    if (raw) {
      const stored = JSON.parse(raw);
      if (stored && typeof stored === "object") {
        delete stored.speed;
        // H.264 is gone; HEVC is its nearest format, and the pick stays a pick.
        if (stored.codec === "h264") stored.codec = "hevc";
        if (stored.codec !== "prores" && stored.codec !== "hevc") delete stored.codec;
        if (stored.hevcMode !== "fast" && stored.hevcMode !== "smaller") delete stored.hevcMode;
        // Before 0.6.0 the codec was always stored; only a codec other than the old default was someone's pick.
        if (typeof stored.codecPicked !== "boolean") stored.codecPicked = !!stored.codec && stored.codec !== DEFAULT_SETTINGS.codec;
      }
      return { ...DEFAULT_SETTINGS, ...stored };
    }
    // Carry over what 0.4 kept.
    const out = { ...DEFAULT_SETTINGS };
    const codec = s.getItem(OLD + "conform:codec");
    if (codec === "prores" || codec === "hevc" || codec === "h264") { out.codec = codec === "h264" ? "hevc" : codec; out.codecPicked = codec !== DEFAULT_SETTINGS.codec; }
    if (s.getItem(OLD + "conform:relinkOriginal") === "true") out.relinkThisProject = true;
    const label = s.getItem(OLD + "color-label-enabled");
    if (label !== null) out.label = label === "true";
    const index = s.getItem(OLD + "selected-label-index");
    if (index !== null && isFinite(parseInt(index, 10))) out.labelIndex = parseInt(index, 10);
    return out;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(v: PanelSettings, s: Store | null = store()): void {
  try {
    if (s) s.setItem(KEY, JSON.stringify(v));
  } catch {
    // Storage unavailable: the choices last until the panel closes.
  }
}

