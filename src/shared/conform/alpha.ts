/**
 * Does a file carry an alpha channel? MediaInfo doesn't say, so the panel
 * asks FFmpeg (`ffmpeg -hide_banner -i <file>`, which exits nonzero with no
 * output but prints what it found to stderr) and this reads that text.
 *
 * Two signs, on video streams only (not attached pictures):
 * - the pixel format has an alpha component (ProRes 4444 with alpha is
 *   yuva444p12le; pal8 is not alpha);
 * - the stream's metadata says alpha_mode : 1 (VP9 and AV1 in WebM or
 *   Matroska keep alpha in side data, so the pixel format is plain yuv420p).
 */

// Every pixel format name in FFmpeg 9.1's libavutil/pixdesc.c that carries AV_PIX_FMT_FLAG_ALPHA, except pal8 (a palette; almost never alpha).
const ALPHA_FORMAT = /^(yuva\w+|rgba\w*|argb\w*|bgra\w*|abgr\w*|gbrap\w*|ya8|ya16\w*|yaf\w+|ayuv\w*|vuya\w*|uyva)$/i;

/** Split on commas that are not inside parentheses. */
function topLevelParts(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts;
}

export function isAlphaPixelFormat(token: string): boolean {
  return ALPHA_FORMAT.test(token.trim());
}

export function hasAlpha(stderr: string): boolean {
  const lines = stderr.split(/\r?\n/);
  let inVideo = false;
  for (const line of lines) {
    const stream = line.match(/^\s*Stream #\S+.*?: Video: (.*)$/);
    if (stream) {
      inVideo = !/\(attached pic\)/.test(line);
      if (!inVideo) continue;
      for (const part of topLevelParts(stream[1]).slice(1)) {
        if (isAlphaPixelFormat(part.replace(/\(.*$/, ""))) return true;
      }
      continue;
    }
    // Any other stream line, a stream group line, or an unindented line, ends the video stream's block.
    if (/^\s*Stream (group )?#/.test(line) || /^\S/.test(line)) {
      inVideo = false;
      continue;
    }
    if (inVideo && /^\s*alpha_mode\s*:\s*1\s*$/.test(line)) return true;
  }
  return false;
}

/**
 * Each stream line of `ffmpeg -i` text once, in stream order. FFmpeg 7.1 and later also list a file's stream groups
 * ("Stream group #0:0[0x1]: Track Reference:"), and print each stream of a group again under it: an iPhone HDR
 * clip's one picture stream shows up five times, its spatial audio stream before the stereo one. Streams are told
 * apart by their number (#0:1), so a repeat is read once and the order is the file's own. A line with no number
 * readable is kept as it comes.
 */
export function uniqueStreamLines(stderr: string): string[] {
  const seen = new Map<string, { order: number; line: string }>();
  const loose: Array<{ order: number; line: string }> = [];
  let i = 0;
  for (const line of stderr.split(/\r?\n/)) {
    if (!/^\s*Stream #/.test(line)) continue;
    const id = line.match(/^\s*Stream #(\d+):(\d+)/);
    if (!id) { loose.push({ order: 1e9 + i++, line }); continue; }
    const key = id[1] + ":" + id[2];
    if (!seen.has(key)) seen.set(key, { order: parseInt(id[1], 10) * 1e6 + parseInt(id[2], 10), line });
  }
  return Array.from(seen.values()).concat(loose).sort((a, b) => a.order - b.order).map((x) => x.line);
}

/**
 * The codec name of each audio stream, in order, from the same `ffmpeg -i`
 * text ("Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz").
 * null when the text has no stream lines at all, meaning the probe told us
 * nothing (a failed run), as opposed to [] for a file with no audio.
 */
export function audioCodecs(stderr: string): string[] | null {
  const out: string[] = [];
  let streams = 0;
  for (const line of uniqueStreamLines(stderr)) {
    streams++;
    const m = line.match(/^\s*Stream #\S+.*?: Audio: ([^\s,(]+)/);
    if (m) out.push(m[1].toLowerCase());
  }
  return streams === 0 ? null : out;
}

/**
 * Streams the conform doesn't carry over, from the same `ffmpeg -i` text: subtitle streams, attachments (fonts
 * in a Matroska file), closed captions inside the picture stream, and data streams. Not counted, because the
 * conform handles them: timecode (tmcd, carried) and the iPhone metadata tracks (mebx), which the warnings count from the source's
 * timed metadata track count, because only the Mac metadata helper puts them back. Returns the kinds found, each once.
 */
export function droppedStreams(stderr: string): string[] {
  const kinds: string[] = [];
  const add = (k: string) => { if (kinds.indexOf(k) < 0) kinds.push(k); };
  let realVideo = 0;
  // Each stream once: a picture stream FFmpeg lists again under a stream group is not a second video track.
  for (const line of uniqueStreamLines(stderr)) {
    const m = line.match(/^\s*Stream #\S+.*?: (Video|Audio|Subtitle|Data|Attachment): (.*)$/);
    if (!m) continue;
    // Only the first real video stream is carried (-map 0:V:0); attached pictures are not video.
    if (m[1] === "Video" && !/\(attached pic\)/.test(line) && ++realVideo > 1) add("extra video tracks");
    if (m[1] === "Subtitle") add("subtitles");
    else if (m[1] === "Attachment") add("attachments");
    else if (m[1] === "Data") {
      if (!/\b(tmcd|mebx)\b/i.test(m[2])) add("data tracks");
    } else if (m[1] === "Video" && /closed captions/i.test(m[2])) add("captions");
  }
  return kinds;
}

/** What one `ffmpeg -i` probe of a source tells the conform. */
export interface SourceProbe {
  alpha: boolean;
  /** Codec of each audio stream in order; null when the probe said nothing. */
  audioCodecs: string[] | null;
  /** True when the probe produced no stream information at all, so alpha is unknown (not "none"). */
  failed?: boolean;
  /** Kinds of streams the conform drops (see droppedStreams); empty or missing when there are none. */
  dropped?: string[];
  /** The first video stream's r_frame_rate ("tbr"), null when the line doesn't give one. */
  streamRate?: number | null;
}

/** The first real video stream's r_frame_rate: FFmpeg prints it as "120 tbr" (and "1k tbr" for 1000). */
export function streamRateOf(stderr: string): number | null {
  for (const line of uniqueStreamLines(stderr)) {
    if (!/: Video: /.test(line) || /\(attached pic\)/.test(line)) continue;
    const m = /(?:^|[\s,])(\d+(?:\.\d+)?)(k?) tbr(?:[\s,]|$)/.exec(line);
    if (!m) return null;
    return parseFloat(m[1]) * (m[2] ? 1000 : 1);
  }
  return null;
}

/**
 * Does the text show a real video stream (not an attached picture) with a pixel format? Only then did the probe see
 * what the alpha check needs; a file that printed only an audio stream, or a video stream with no format, tells nothing.
 */
export function hasCheckedVideo(stderr: string): boolean {
  for (const line of stderr.split(/\r?\n/)) {
    const stream = line.match(/^\s*Stream #\S+.*?: Video: (.*)$/);
    if (!stream || /\(attached pic\)/.test(line)) continue;
    const format = (topLevelParts(stream[1])[1] || "").replace(/\(.*$/, "").trim();
    if (/^[a-z][a-z0-9_]*$/i.test(format)) return true;
  }
  return false;
}

export function parseSourceProbe(stderr: string): SourceProbe {
  const codecs = audioCodecs(stderr);
  // Stream lines, but no real video stream with a pixel format: alpha is unknown, not "none".
  if (codecs !== null && !hasCheckedVideo(stderr)) return { alpha: false, audioCodecs: codecs, failed: true };
  return codecs === null ? { alpha: false, audioCodecs: null, failed: true } : { alpha: hasAlpha(stderr), audioCodecs: codecs, dropped: droppedStreams(stderr), streamRate: streamRateOf(stderr) };
}
