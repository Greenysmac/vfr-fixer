/**
 * Shared type definitions for the VFR Fixer CEP panel.
 * Used across Panel_JS, ExtendScript bridge, and MediaInfo engine layers.
 */

/** Metadata field options for VFR tag placement */
export type MetadataField = "comment" | "logNote" | "description";

/** Basic project information returned by ExtendScript getOpenProjects() */
export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
  /** Premiere's active project (app.project), as the host reported it; absent from an older host. */
  active?: boolean;
}

/** Project item info used internally after traversal */
export interface ProjectItemInfo {
  id: string;
  name: string;
  mediaPath: string;
  binPath: string;
  projectId: string;
  /** Offline in Premiere (asked for with reportOffline): listed under the files that couldn't be read, not read. */
  offline?: boolean;
}

/** Item discovered during ExtendScript bin traversal, returned via evalTS */
export interface DiscoveredItem {
  id: string;
  name: string;
  mediaPath: string;
  binPath: string;
  projectId: string;
}

/** A single VFR scan result displayed in the results table */
export interface ScanResult {
  id: string;
  name: string;
  binPath: string;
  mediaKind: "video" | "movie";
  frameRate: string | null;
  reason: string;
  tagged: boolean;
  selected: boolean;
  projectId: string;
  path: string;
  /** What MediaInfo read from the media file, kept for the conform. */
  media?: MediaDetails;
  /** The media file's stamp (size and modification time) taken just before MediaInfo read it. A file with another stamp at run start is read again. */
  mediaStamp?: string | null;
}

/**
 * The parts of a media file's MediaInfo the conform needs: picture format to
 * pick an encoder that keeps it, rates to pick the target, length to check
 * the output, and the hints that mark a screen recording.
 */
export interface MediaDetails {
  format: string | null;
  width: number | null;
  height: number | null;
  bitDepth: number | null;
  /** "4:2:0", "4:2:2", "4:4:4" */
  chroma: string | null;
  primaries: string | null;
  transfer: string | null;
  matrix: string | null;
  /** MediaInfo's colour_range: "Limited" or "Full". Missing on details built by hand. */
  range?: string | null;
  hdrFormat: string | null;
  frameRate: number | null;
  frameRateOriginal: number | null;
  /**
   * The video stream's r_frame_rate as FFmpeg reports it ("tbr" in `ffmpeg -i`), filled in from the panel's FFmpeg
   * probe; MediaInfo doesn't give it. A VFR phone clip cut from 120 fps reads 120 here with a 28.5 average. Missing
   * until the probe has run.
   */
  streamFrameRate?: number | null;
  frameRateMin: number | null;
  frameRateMax: number | null;
  frameRateMode: string | null;
  frameCount: number | null;
  durationSec: number | null;
  rotation: number | null;
  audioTracks: number;
  /** iPhone timed metadata tracks (mebx): FFmpeg breaks them, AVFoundation keeps them. */
  timedMetadataTracks: number;
  /** Where each picture and sound track starts, in seconds (MediaInfo's Delay), in file order. Missing on details built by hand. */
  trackStarts?: Array<{ kind: "Video" | "Audio"; startSec: number }>;
  /**
   * Where each timed metadata track starts after the first picture track starts, in seconds, in file order. MediaInfo's
   * JSON puts a container offset (such as an edit list) in `extra.Source_Delay` in milliseconds, not in Delay.
   * Missing on details built by hand.
   */
  metadataOffsets?: number[];
  /** General track's Encoded_Application and Encoded_Library, for spotting screen recorders. */
  encodedApplication: string | null;
  encodedLibrary: string | null;
}

/** Options passed to the ExtendScript applyVfrTags function */
export interface ApplyOptions {
  metadataField: MetadataField;
  applyColorLabel: boolean;
  labelIndex: number;
  /** Add the "VFR Fixer" search bin to each project that got tags (an earlier "VFR Scanner" bin counts as it). */
  createSearchBin?: boolean;
}

/** One tagged clip's state before tagging, kept so Undo can put it back. */
export interface TaggedItem {
  id: string;
  nodeId: string;
  projectId: string;
  metadataField: MetadataField;
  originalValue: string;
  labelApplied: boolean;
  /** Premiere label index before tagging, or -1 when no label was set. */
  originalLabel: number;
  /** The label index Tag set, when it set one. A conform puts originalLabel back only on a clip that still has this one. */
  appliedLabel?: number;
}

/** Result returned after applying VFR tags to a batch of items */
export interface ApplyResult {
  taggedCount: number;
  skippedAlreadyTagged: number;
  skippedNoFrameRate: number;
  labeledCount?: number;
  restorableCount: number;
  errors: string[];
  taggedItems?: TaggedItem[];
  searchBin: { name: string; createdCount: number; skippedCount: number };
}

/** Result of undoing the last tag batch. */
export interface UndoResult {
  restoredCount: number;
  skippedCount: number;
  errors: string[];
}

/** Batch state for undo functionality, stored in Panel_JS memory */
export interface UndoBatch {
  items: TaggedItem[];
  timestamp: number;
}

/** Result from MediaInfo engine analysis of a single file */
export interface MediaInfoResult {
  path: string;
  isTargetType: boolean;
  mediaKind: "video" | "movie" | "other";
  isVfr: boolean;
  vfrReasons: string[];
  videoTrackCount: number;
  audioTrackCount: number;
  frameRate: string | null;
  details?: MediaDetails;
  error?: string;
}
