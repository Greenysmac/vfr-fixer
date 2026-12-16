/**
 * The copy's container. ProRes copies are always .mov. HEVC copies keep the source's container when it is one of
 * .mov, .mp4, .m4v (MP4 muxer) or .mkv; any other source (MXF, AVI, MPEG-TS, WebM and the rest) makes a .mov.
 * FFmpeg is always told the muxer with `-f`, so the muxer never depends on the file name.
 */
import type { Codec } from "./encode";
import { basename } from "./paths";

/** FFmpeg's muxer name for each container a copy can be. */
export type Muxer = "mov" | "mp4" | "matroska";
export type CopyExt = ".mov" | ".mp4" | ".m4v" | ".mkv";

export interface OutputContainer {
  ext: CopyExt;
  muxer: Muxer;
}

const MOV: OutputContainer = { ext: ".mov", muxer: "mov" };

/** The containers an HEVC copy keeps, by the source's lower-cased extension. */
const HEVC_KEEPS: Record<string, OutputContainer> = {
  ".mov": MOV,
  ".mp4": { ext: ".mp4", muxer: "mp4" },
  ".m4v": { ext: ".m4v", muxer: "mp4" },
  ".mkv": { ext: ".mkv", muxer: "matroska" },
};

/** A file name's extension, lower-cased with its dot (".mp4"), or "" when it has none. */
function extOf(path: string): string {
  const name = basename(path);
  const i = name.lastIndexOf(".");
  return i > 0 ? name.substring(i).toLowerCase() : "";
}

/** The container a copy of `source` is made in, for the codec it is made in. */
export function outputContainer(source: string, codec: Codec): OutputContainer {
  if (codec === "prores") return MOV;
  return HEVC_KEEPS[extOf(source)] || MOV;
}

/** `path` split before a copy's extension (.mov, .mp4, .m4v or .mkv, any case, as written); the extension is "" when it has none of those. */
export function splitCopyExt(path: string): { stem: string; ext: string } {
  const ext = extOf(path);
  if (!(ext in HEVC_KEEPS)) return { stem: path, ext: "" };
  return { stem: path.substring(0, path.length - ext.length), ext: path.substring(path.length - ext.length) };
}

/**
 * `path` with `suffix` put just before its copy extension, so the extension stays last: "a CFR 30.mp4" with " (2)"
 * is "a CFR 30 (2).mp4". A path with no copy extension gets the suffix and then `fallbackExt` at its end.
 */
export function withSuffix(path: string, suffix: string, fallbackExt = ""): string {
  const { stem, ext } = splitCopyExt(path);
  return stem + suffix + (ext || fallbackExt);
}

/**
 * Whether the Mac helper (vfr-addmeta) can put a file's iPhone metadata tracks (location, camera) back into its copy:
 * only when the copy is a .mov, as the helper writes QuickTime. An .mp4, .m4v or .mkv copy goes without them.
 */
export function keepsIphoneMetadata(plan: { source: string; codec: Codec }): boolean {
  return outputContainer(plan.source, plan.codec).ext === ".mov";
}

/** `path` with its copy extension (or none) replaced by `ext`. */
export function withExt(path: string, ext: CopyExt): string {
  return splitCopyExt(path).stem + ext;
}
