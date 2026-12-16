/** FFmpeg's `-progress pipe:1` lines, turned into a fraction done. */
export interface FfmpegProgress {
  outTimeSec: number;
  frame: number;
  speed: string | null;
  ended: boolean;
  /** The end of the last chunk when it stopped mid-line, read with the next one. */
  pending?: string;
}

/**
 * Reads the chunks FFmpeg writes. A chunk can stop mid-line ("out_time_us=12" now, "34567" next), so only whole lines
 * are read and the rest waits for the next chunk; reading the cut number made a row's percent jump back.
 */
export function parseProgress(chunk: string, prev?: FfmpegProgress): FfmpegProgress {
  const p: FfmpegProgress = prev ? { ...prev } : { outTimeSec: 0, frame: 0, speed: null, ended: false };
  const lines = ((p.pending || "") + chunk).split(/\r?\n/);
  p.pending = lines.pop() || "";
  for (const line of lines) {
    const i = line.indexOf("=");
    if (i < 0) continue;
    const k = line.substring(0, i).trim();
    const v = line.substring(i + 1).trim();
    if (k === "out_time_us" || k === "out_time_ms") {
      // FFmpeg's out_time_ms is in microseconds too.
      const n = parseInt(v, 10);
      if (isFinite(n) && n >= 0) p.outTimeSec = n / 1e6;
    } else if (k === "frame") {
      const n = parseInt(v, 10);
      if (isFinite(n)) p.frame = n;
    } else if (k === "speed") {
      p.speed = v === "N/A" ? null : v;
    } else if (k === "progress") {
      p.ended = v === "end";
    }
  }
  return p;
}

export function fractionDone(p: FfmpegProgress, durationSec: number | null): number {
  if (p.ended) return 1;
  if (!durationSec || durationSec <= 0) return 0;
  return Math.max(0, Math.min(0.99, p.outTimeSec / durationSec));
}
