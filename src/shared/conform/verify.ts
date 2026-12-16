/**
 * Read back each output before it touches the project: constant
 * rate at the target, the source's length, and the picture format the plan
 * asked for. FFmpeg's hardware H.264 quietly writes 8-bit 4:2:0 when asked for
 * more, so the format check is what catches it.
 */
import type { MediaDetails } from "../types";
import { pictureFormat, PictureFormat, FORMAT_NAMES } from "./encode";
import type { TargetRate } from "./rates";

export interface VerifyInput {
  source: MediaDetails | undefined;
  output: MediaDetails | undefined;
  rate: TargetRate;
  format: PictureFormat;
  /** Audio streams in the source and in the output (from `ffmpeg -i`, or MediaInfo when that didn't answer); null when unknown. */
  sourceAudio?: number | null;
  outputAudio?: number | null;
}

export const NO_LENGTH_LINE = "couldn't confirm the copy is the full length";

/** The original's length: its duration, or its frame count over its average rate when MediaInfo gave no duration. */
export function referenceLength(source: MediaDetails | undefined): number | null {
  if (!source) return null;
  if (source.durationSec && source.durationSec > 0) return source.durationSec;
  const rate = source.frameRate || source.frameRateOriginal;
  if (source.frameCount && source.frameCount > 0 && rate && rate > 0) return source.frameCount / rate;
  return null;
}

/** Problems found; empty means the file is good to relink. */
export function verifyOutput(v: VerifyInput): string[] {
  const out = v.output;
  if (!out) return ["MediaInfo couldn't read the new file."];
  const problems: string[] = [];
  const mode = (out.frameRateMode || "").toUpperCase();
  const rangeKnown = out.frameRateMin !== null && out.frameRateMax !== null;
  const rangeFlat = rangeKnown && Math.abs(out.frameRateMax! - out.frameRateMin!) < 0.001;
  // With no mode reported, a minimum and maximum that differ show it is still variable.
  const steady = mode === "CFR" || (mode === "" ? !rangeKnown || rangeFlat : rangeFlat);
  if (mode === "VFR" || !steady) problems.push("it is still variable frame rate");
  if (out.frameRate === null || Math.abs(out.frameRate - v.rate.rate) > 0.01) {
    problems.push(`its rate is ${out.frameRate ?? "unknown"}, not ${v.rate.label}`);
  }
  const srcLen = referenceLength(v.source);
  if (!srcLen) {
    // Nothing to measure the copy against, so a short copy could pass unnoticed.
    problems.push(NO_LENGTH_LINE);
  } else if ((out.durationSec === null || out.durationSec === 0)) {
    problems.push(`its length can't be read, and the original runs ${srcLen.toFixed(3)} s`);
  } else if (out.durationSec !== null) {
    // The last frame is held to the next frame boundary (seen in testing: 6918 to 7000 ms at 24).
    const slack = Math.max(2 / v.rate.rate, 0.1);
    if (Math.abs(out.durationSec - srcLen) > slack) {
      problems.push(`it runs ${out.durationSec.toFixed(3)} s against the original's ${srcLen.toFixed(3)} s`);
    }
  }
  const got = pictureFormat(out);
  if (got !== v.format && !(v.format === "8bit420" && got === "8bit420")) {
    problems.push(`it came out ${FORMAT_NAMES[got]}, not ${FORMAT_NAMES[v.format]}`);
  }
  if (typeof v.sourceAudio === "number" && typeof v.outputAudio === "number" && v.outputAudio < v.sourceAudio) {
    problems.push(`the sound did not come through: it has ${v.outputAudio} audio ${v.outputAudio === 1 ? "track" : "tracks"} and the original has ${v.sourceAudio}`);
  }
  problems.push(...syncShifts(v.source, out, 1 / v.rate.rate));
  if (v.source && v.source.transfer === "HLG" && out.transfer !== "HLG") problems.push("it lost its HLG color setting, so it would not play as HDR");
  return problems;
}

/**
 * Sound that sits at a different place against the picture in `after` than in `before`, by more than one frame.
 * Each sound track's start is taken relative to the first picture track's start in its own file, so a start
 * time or timecode that moves every track together doesn't count. Compared by order (first sound with first sound).
 * Empty when either side has no start times or no picture track to measure from.
 */
export function syncShifts(before: MediaDetails | undefined, after: MediaDetails | undefined, frameSec: number): string[] {
  if (!before || !after || !before.trackStarts || !after.trackStarts) return [];
  const pic = (d: MediaDetails) => d.trackStarts!.find((t) => t.kind === "Video");
  const p0 = pic(before);
  const p1 = pic(after);
  if (!p0 || !p1) return [];
  const sounds = (d: MediaDetails) => d.trackStarts!.filter((t) => t.kind === "Audio");
  const was = sounds(before);
  const now = sounds(after);
  const lines: string[] = [];
  was.forEach((t, n) => {
    if (!now[n]) return; // a missing stream is the audio count check's business
    const a = t.startSec - p0.startSec;
    const b = now[n].startSec - p1.startSec;
    if (Math.abs(b - a) > frameSec) {
      lines.push(`the sound${n > 0 ? ` track ${n + 1}` : ""} is out of step with the picture: it starts ${a.toFixed(3)} s after the picture in the original and ${b.toFixed(3)} s after it in the copy`);
    }
  });
  return lines;
}

/**
 * Streams that start at a different time in `after` than in `before`, by more than one frame. The metadata helper
 * rebuilds the file, and a track that lost its start offset plays early or late against the rest. Compared by kind
 * and order (first video with first video, second sound with second sound). Returns plain lines; empty when every
 * stream starts where it did, or when either side has no start times to compare.
 */
export function startShifts(before: MediaDetails | undefined, after: MediaDetails | undefined, frameSec: number): string[] {
  if (!before || !after || !before.trackStarts || !after.trackStarts) return [];
  const lines: string[] = [];
  const seen: Record<string, number> = { Video: 0, Audio: 0 };
  const later: Record<string, number[]> = { Video: [], Audio: [] };
  for (const t of after.trackStarts) later[t.kind].push(t.startSec);
  for (const t of before.trackStarts) {
    const n = seen[t.kind]++;
    const now = later[t.kind][n];
    if (now === undefined) continue; // a missing stream is the audio and picture checks' business
    if (Math.abs(now - t.startSec) > frameSec) {
      lines.push(`the ${t.kind === "Video" ? "picture" : "sound"} track${n > 0 ? ` ${n + 1}` : ""} moved from ${t.startSec.toFixed(3)} s to ${now.toFixed(3)} s`);
    }
  }
  return lines;
}

/**
 * Timed metadata tracks (iPhone location and camera data) that sit at a different place against the picture in `after`
 * than in `before`, by more than one frame. Each track's start is taken relative to the first picture track in its own
 * file (`metadataOffsets`), because the conform can start at a different time than the original. Compared by order.
 * Empty when either side has no offsets, or when the two have a different number of metadata tracks (the track count
 * check says that).
 */
export function metadataShifts(before: MediaDetails | undefined, after: MediaDetails | undefined, frameSec: number): string[] {
  if (!before || !after || !before.metadataOffsets || !after.metadataOffsets) return [];
  if (before.metadataOffsets.length !== after.metadataOffsets.length) return [];
  const lines: string[] = [];
  before.metadataOffsets.forEach((a, n) => {
    const b = after.metadataOffsets![n];
    if (Math.abs(b - a) > frameSec) {
      lines.push(`the iPhone metadata track${n > 0 ? ` ${n + 1}` : ""} is out of step with the picture: it starts ${a.toFixed(3)} s after the picture in the original and ${b.toFixed(3)} s after it in the copy`);
    }
  });
  return lines;
}
