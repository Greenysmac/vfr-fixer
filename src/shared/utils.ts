/**
 * Pure utility functions for the VFR Fixer CEP panel.
 * Ported from shared/mediainfo.cjs and extended with XML, tag, and path utilities.
 */

import { ProjectItemInfo, MediaInfoResult, MediaDetails } from "./types";

// Track interface for internal use with mediainfo.js output
interface MediaTrack {
  "@type": string;
  FrameRate?: string;
  FrameRate_Mode?: string;
  FrameRate_Mode_Original?: string;
  FrameRate_Minimum?: string;
  FrameRate_Maximum?: string;
  [key: string]: string | undefined;
}

interface MediaInfoRaw {
  media?: {
    track?: MediaTrack[];
  };
}

/**
 * Normalize tracks from mediainfo.js output to always be an array.
 */
export function normalizeTracks(raw: MediaInfoRaw): MediaTrack[] {
  const tracks = raw?.media?.track;
  if (!tracks) return [];
  return Array.isArray(tracks) ? tracks : [tracks];
}

/**
 * Parse a frame rate string to a number, returning null if invalid.
 */
export function parseFrameRate(value: string | undefined | null): number | null {
  if (!value) return null;
  const num = parseFloat(value);
  return isNaN(num) ? null : num;
}

/**
 * Classify media info from raw track data.
 * Determines media kind, VFR status, and reasons.
 */
export function classifyMediaInfo(tracks: MediaTrack[]): MediaInfoResult {
  let videoTrackCount = 0;
  let audioTrackCount = 0;
  let isVfr = false;
  const vfrReasons: string[] = [];
  let frameRate: string | null = null;

  for (const track of tracks) {
    if (track["@type"] === "Video") {
      videoTrackCount++;
      if (!frameRate && track.FrameRate) {
        frameRate = track.FrameRate;
      }

      // Check FrameRate_Mode for "Variable"
      const mode = track.FrameRate_Mode || "";
      const modeOriginal = track.FrameRate_Mode_Original || "";
      if (mode.toLowerCase().includes("variable")) {
        isVfr = true;
        vfrReasons.push(`FrameRate_Mode: ${mode}`);
      }
      if (modeOriginal.toLowerCase().includes("variable")) {
        isVfr = true;
        vfrReasons.push(`FrameRate_Mode_Original: ${modeOriginal}`);
      }

      // Check min/max frame rate difference
      const min = parseFrameRate(track.FrameRate_Minimum);
      const max = parseFrameRate(track.FrameRate_Maximum);
      if (min !== null && max !== null && Math.abs(max - min) > 0.0001) {
        isVfr = true;
        vfrReasons.push(`FrameRate range: ${min}-${max}`);
      }
    } else if (track["@type"] === "Audio") {
      audioTrackCount++;
    }
  }

  let mediaKind: "video" | "movie" | "other";
  let isTargetType: boolean;
  if (videoTrackCount > 0 && audioTrackCount === 0) {
    mediaKind = "video";
    isTargetType = true;
  } else if (videoTrackCount > 0 && audioTrackCount > 0) {
    mediaKind = "movie";
    isTargetType = true;
  } else {
    mediaKind = "other";
    isTargetType = false;
  }

  return {
    path: "",
    details: mediaDetails(tracks),
    isTargetType,
    mediaKind,
    isVfr,
    vfrReasons,
    videoTrackCount,
    audioTrackCount,
    frameRate,
  };
}

/**
 * Escape XML special characters.
 */
export function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Unescape XML entities back to characters.
 */
export function unescapeXml(str: string): string {
  return str
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * Format a VFR tag for metadata insertion.
 */
export function formatVfrTag(): string {
  return "[VFR] [PremiereVFRScannerTag]";
}

/**
 * Remove VFR tag prefix from metadata content, restoring original content.
 */
export function removeVfrTag(content: string): string {
  const pattern = /^\[VFR[^\]]*\] \[PremiereVFRScannerTag\] ?/;
  return content.replace(pattern, "");
}

/**
 * Put a tag that removeVfrTag took off back at the start of the content, the way Tag writes it:
 * the tag, then a space and the content when there is any. removeVfrTag(restoreVfrTag(t, c)) === c.
 */
export function restoreVfrTag(tag: string, content: string): string {
  const t = tag.replace(/ $/, "");
  return content ? t + " " + content : t;
}

/**
 * Sanitize a project name for use in filenames.
 * Replaces characters outside [A-Za-z0-9._-] with underscores.
 */
export function sanitizeFilename(projectName: string): string {
  return projectName.replace(/[^A-Za-z0-9._-]/g, "_");
}

/**
 * Deduplicate media paths from project items.
 * Returns unique paths only.
 */
export function deduplicatePaths(items: ProjectItemInfo[]): string[] {
  const seen = new Set<string>();
  for (const item of items) {
    if (item.mediaPath) {
      seen.add(item.mediaPath);
    }
  }
  return Array.from(seen);
}

function num(v: string | undefined): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = parseFloat(v);
  return isFinite(n) ? n : null;
}

const STILL_FORMATS = /^(jpeg|jpg|mjpeg|png|bmp|gif|tiff|webp)$/i;

/**
 * A video track that is cover art or a thumbnail (an attached picture) and not moving picture: MediaInfo lists it as
 * a Video track with a still-image format and no frame rate, or a single frame.
 */
export function isAttachedPicture(t: MediaTrack): boolean {
  if (t["@type"] !== "Video") return false;
  if (!STILL_FORMATS.test((t.Format || "").trim())) return false;
  const fc = num(t.FrameCount);
  return num(t.FrameRate) === null || (fc !== null && fc <= 1);
}

const isTimedMetadata = (t: MediaTrack) => t["@type"] === "Other" && (t.CodecID === "mebx" || /timed metadata/i.test(t.Format || ""));

/**
 * Where a track starts, in seconds. MediaInfo's JSON gives a Delay (seconds) when it has one; for a container offset such
 * as an edit list it gives `extra.Source_Delay` in milliseconds instead (seen on a MOV that starts at 5 s).
 */
function startOf(t: MediaTrack): number {
  const d = num(t.Delay);
  if (d !== null) return d;
  const extra: any = (t as any).extra;
  const ms = extra && typeof extra === "object" ? num(extra.Source_Delay) : null;
  return ms !== null ? ms / 1000 : 0;
}

/** Read the conform's fields from the first real video track (not cover art) and the General track. */
export function mediaDetails(tracks: MediaTrack[]): MediaDetails {
  const v = tracks.find((t) => t["@type"] === "Video" && !isAttachedPicture(t)) || ({} as MediaTrack);
  const g = tracks.find((t) => t["@type"] === "General") || ({} as MediaTrack);
  return {
    format: v.Format || null,
    width: num(v.Width),
    height: num(v.Height),
    bitDepth: num(v.BitDepth),
    chroma: v.ChromaSubsampling || null,
    primaries: v.colour_primaries || null,
    transfer: v.transfer_characteristics || null,
    matrix: v.matrix_coefficients || null,
    range: v.colour_range || null,
    hdrFormat: v.HDR_Format || null,
    frameRate: num(v.FrameRate),
    frameRateOriginal: num(v.FrameRate_Original),
    frameRateMin: num(v.FrameRate_Minimum),
    frameRateMax: num(v.FrameRate_Maximum),
    frameRateMode: v.FrameRate_Mode || null,
    frameCount: num(v.FrameCount),
    durationSec: num(v.Duration) ?? num(g.Duration),
    rotation: num(v.Rotation),
    audioTracks: tracks.filter((t) => t["@type"] === "Audio").length,
    timedMetadataTracks: tracks.filter(isTimedMetadata).length,
    // Source_Delay is not read here: on RR - Img 1127.mp4 MediaInfo's Source_Delay values disagree with the real stream starts
    // (ffprobe shows both streams at 0.000 in the source and in both conform outputs), so using it would fail good conforms.
    trackStarts: tracks
      .filter((t) => (t["@type"] === "Video" && !isAttachedPicture(t)) || t["@type"] === "Audio")
      .map((t) => ({ kind: t["@type"] as "Video" | "Audio", startSec: num(t.Delay) ?? 0 })),
    metadataOffsets: tracks.filter(isTimedMetadata).map((t) => startOf(t) - startOf(v)),
    encodedApplication: g.Encoded_Application || null,
    encodedLibrary: g.Encoded_Library || null,
  };
}
