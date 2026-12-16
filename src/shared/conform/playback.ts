/**
 * Does this machine decode a file in hardware? FFmpeg is asked to decode a few frames through the platform's
 * hardware decoder and keep them as hardware frames. When the hardware can't take the file FFmpeg quietly decodes
 * it on the CPU instead and still exits 0, so the exit code alone can't tell; the text it prints can.
 *
 * Proved on an Apple silicon Mac with FFmpeg 9.1:
 * - Hardware: an HEVC 10-bit 4:2:0 and 4:2:2 file and an H.264 8-bit 4:2:0 file made by VideoToolbox. The output
 *   stream reads "Video: wrapped_avframe, videotoolbox_vld(...)", exit 0.
 * - Software: an 8192 x 4320 H.264 file (larger than the hardware decoder takes) and an MPEG-2 file. FFmpeg prints
 *   "Failed setup for format videotoolbox_vld: hwaccel initialisation returned error." and the output stream reads
 *   "Video: wrapped_avframe, yuv420p(...)", still exit 0.
 * - Not settled: an H.264 High 4:2:2 10-bit file (and a 4:4:4 one) made with libx264 also came back as
 *   videotoolbox_vld, with low CPU time in FFmpeg itself. This check sees FFmpeg's own fall-back to the CPU; if
 *   VideoToolbox decodes a file on the CPU inside its own service, FFmpeg can't see it and this reads "hardware".
 *
 * The check runs at -v verbose, the level the calibration job measured on a Mac and a Windows PC. At that level FFmpeg prints the filter graph's input line, "graph -1 input from stream 0:0 ...
 * pixfmt:X", which is read first: hardware when X is the hardware surface format (videotoolbox_vld on the Mac, d3d11
 * on Windows), software when it is a plain format such as yuv420p or yuv422p10le. Verbose also adds "1 reference
 * frame, " ahead of the format on the output stream line, which the fallback reading of that line skips.
 *
 * Windows (D3D11): the calibration job ran this same command shape on a Windows PC (RTX A5000 Laptop and Intel UHD, d3d11va
 * adapters 0 and 1): H.264 8-bit and HEVC 8-bit and 10-bit
 * 4:2:0 read "pixfmt:d3d11"; HEVC and H.264 10-bit 4:2:2 read "pixfmt:yuv422p10le", exit 0, with no error line.
 * The test fixtures are those lines from the Windows run. Anything not recognised reads "unknown", never a guess.
 */
import type { Playback } from "./encode";

export type Platform = "mac" | "win" | "other";

interface DecodePattern {
  /** The FFmpeg arguments that ask for hardware decoding with hardware frames kept. */
  hwaccel: string[];
  /** The pixel format name FFmpeg prints for those hardware frames. */
  hwPixfmt: string;
  /** False until the pattern has been seen on a real machine. */
  tested: boolean;
}

export const DECODE_PATTERNS: Partial<Record<Platform, DecodePattern>> = {
  mac: { hwaccel: ["-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld"], hwPixfmt: "videotoolbox_vld", tested: true },
  // Seen on Windows by the calibration job, with these flags and -v verbose.
  win: { hwaccel: ["-hwaccel", "d3d11va", "-hwaccel_output_format", "d3d11"], hwPixfmt: "d3d11", tested: true },
};

/** The whole command after "ffmpeg" for the check, or null on a platform with no pattern. Verbose, so the graph line is printed. */
export function decodeCheckArgs(platform: Platform, file: string): string[] | null {
  const p = DECODE_PATTERNS[platform];
  if (!p) return null;
  return ["-hide_banner", "-nostdin", "-v", "verbose", ...p.hwaccel, "-i", file, "-map", "0:v:0", "-frames:v", "3", "-f", "null", "-"];
}

/**
 * The pixel format the decoder handed on: at verbose level the filter graph's input line ("pixfmt:X"), else the first
 * video stream after "Output #0" ("Video: wrapped_avframe, X", or at verbose "Video: wrapped_avframe, 1 reference
 * frame, X"). Null when neither is there.
 */
function outputPixfmt(stderr: string): string | null {
  const g = stderr.match(/graph -?\d+ input from stream \d+:\d+[^\n]*\bpixfmt:([a-z0-9_]+)/);
  if (g) return g[1];
  const at = stderr.search(/^Output #0/m);
  if (at >= 0) {
    const m = stderr.slice(at).match(/Stream #\d+:\d+[^:\n]*: Video: wrapped_avframe, (?:\d+ reference frames?, )?([a-z][a-z0-9_]*)/);
    if (m) return m[1];
  }
  return null;
}

/** What the check's text and exit code say: hardware, software, or unknown when the text isn't the expected kind. */
export function readDecodeCheck(stderr: string, exitCode: number, platform: Platform): Playback {
  const p = DECODE_PATTERNS[platform];
  if (!p || exitCode !== 0) return "unknown";
  const failed = stderr.indexOf(`Failed setup for format ${p.hwPixfmt}`) >= 0;
  const fmt = outputPixfmt(stderr);
  if (!fmt) return "unknown";
  if (fmt === p.hwPixfmt && !failed) return "hardware";
  if (fmt !== p.hwPixfmt) return "software";
  return "unknown";
}
