import { describe, it, expect } from "vitest";
import { decodeCheckArgs, readDecodeCheck, DECODE_PATTERNS } from "./playback";

// FFmpeg 9.1 on an Apple M1 Max: `ffmpeg -hide_banner -nostdin -hwaccel videotoolbox -hwaccel_output_format
// videotoolbox_vld -i FILE -frames:v 3 -f null -`.
const MAC_HEVC_10BIT_422 = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'hevc10_422_hw.mov':
  Metadata:
    major_brand     : qt
    encoder         : Lavf63.16.100
  Duration: 00:00:01.00, start: 0.000000, bitrate: 7264 kb/s
  Stream #0:0[0x1]: Video: hevc (Rext) (hvc1 / 0x31637668), yuv422p10le(tv, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 7256 kb/s, 30 fps, 30 tbr, 15360 tbn (default)
    Metadata:
      handler_name    : VideoHandler
      encoder         : Lavc63.24.100 hevc_videotoolbox
[vost#0:0/wrapped_avframe @ 0xc44c5c000] Discarding stream metadata 'vendor_id' because the stream is being re-encoded. Use '-keep_metadata vendor_id' to keep it.
Stream mapping:
  Stream #0:0 -> #0:0 (hevc (native) -> wrapped_avframe (native))
Output #0, null, to 'pipe:':
  Metadata:
    encoder         : Lavf63.16.100
  Stream #0:0: Video: wrapped_avframe, videotoolbox_vld(tv, progressive), 1920x1080 [SAR 1:1 DAR 16:9], q=2-31, 200 kb/s, 30 fps, 30 tbn (default)
    Metadata:
      encoder         : Lavc63.24.100 wrapped_avframe
      handler_name    : VideoHandler
[out#0/null @ 0xc44c28240] video:1KiB audio:0KiB subtitle:0KiB other streams:0KiB global headers:0KiB muxing overhead: unknown
frame=    3 fps=0.0 q=-0.0 Lsize=N/A time=00:00:00.10 bitrate=N/A speed=0.243x elapsed=0:00:00.41
`;

const MAC_H264_8K = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'h264_8k.mov':
  Duration: 00:00:00.30, start: 0.000000, bitrate: 261114 kb/s
  Stream #0:0[0x1]: Video: h264 (Constrained Baseline) (avc1 / 0x31637661), yuv420p(progressive), 8192x4320 [SAR 1:1 DAR 256:135], 261091 kb/s, 30 fps, 30 tbr, 15360 tbn (default)
    Metadata:
      handler_name    : VideoHandler
      encoder         : Lavc63.24.100 libx264
Stream mapping:
  Stream #0:0 -> #0:0 (h264 (native) -> wrapped_avframe (native))
[h264 @ 0x70f401180] Failed setup for format videotoolbox_vld: hwaccel initialisation returned error.
Output #0, null, to 'pipe:':
  Metadata:
    encoder         : Lavf63.16.100
  Stream #0:0: Video: wrapped_avframe, yuv420p(progressive), 8192x4320 [SAR 1:1 DAR 256:135], q=2-31, 200 kb/s, 30 fps, 30 tbn (default)
    Metadata:
      encoder         : Lavc63.24.100 wrapped_avframe
      handler_name    : VideoHandler
frame=    3 fps=0.0 q=-0.0 Lsize=N/A time=00:00:00.10 bitrate=N/A speed=0.109x elapsed=0:00:00.91
`;

const MAC_MPEG2 = `Stream mapping:
  Stream #0:0 -> #0:0 (mpeg2video (native) -> wrapped_avframe (native))
[mpeg2video @ 0x80a80ce00] Failed setup for format videotoolbox_vld: hwaccel initialisation returned error.
Output #0, null, to 'pipe:':
  Metadata:
    encoder         : Lavf63.16.100
  Stream #0:0: Video: wrapped_avframe, yuv420p(tv, progressive), 1920x1080 [SAR 1:1 DAR 16:9], q=2-31, 200 kb/s, 30 fps, 30 tbn (default)
`;

// FFmpeg 9.1 on an Apple M1 Max, at the check's own level: `ffmpeg -hide_banner -nostdin -v verbose -hwaccel
// videotoolbox -hwaccel_output_format videotoolbox_vld -i FILE -map 0:v:0 -frames:v 3 -f null -`, on the
// decode-check files. Lines as FFmpeg printed them, the thread start and stop lines left out.
const MAC_VERBOSE_HEVC_10BIT_422 = `[vist#0:0/hevc @ 0x9e5014300] Selecting decoder 'hevc' because of requested hwaccel method videotoolbox
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'hevc10_422_hw.mov':
  Stream #0:0[0x1]: Video: hevc (Rext), 1 reference frame (hvc1 / 0x31637668), yuv422p10le(tv, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 7256 kb/s, 30 fps, 30 tbr, 15360 tbn (default)
Stream mapping:
  Stream #0:0 -> #0:0 (hevc (native) -> wrapped_avframe (native))
[graph -1 input from stream 0:0 @ 0x9e4c29ec0] w:1920 h:1080 pixfmt:videotoolbox_vld tb:1/15360 fr:30/1 sar:1/1 csp:unknown range:tv alpha:unspecified chroma_loc:unspecified
[graph -1 input from stream 0:0 @ 0x9e4c29ec0] video frame properties congruent with link at pts_time: 0
Output #0, null, to 'pipe:':
  Metadata:
    encoder         : Lavf63.16.100
  Stream #0:0: Video: wrapped_avframe, 1 reference frame, videotoolbox_vld(tv, progressive), 1920x1080 [SAR 1:1 DAR 16:9], q=2-31, 200 kb/s, 30 fps, 30 tbn (default)
Exiting with exit code 0
`;
const MAC_VERBOSE_H264_8K = `[vist#0:0/h264 @ 0x747804300] Selecting decoder 'h264' because of requested hwaccel method videotoolbox
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'h264_8k.mov':
  Stream #0:0[0x1]: Video: h264 (Constrained Baseline), 1 reference frame (avc1 / 0x31637661), yuv420p(progressive, left), 8192x4320 [SAR 1:1 DAR 256:135], 261091 kb/s, 30 fps, 30 tbr, 15360 tbn (default)
Stream mapping:
  Stream #0:0 -> #0:0 (h264 (native) -> wrapped_avframe (native))
[h264 @ 0x746401180] VideoToolbox malfunction.
[h264 @ 0x746401180] Failed setup for format videotoolbox_vld: hwaccel initialisation returned error.
[h264 @ 0x746401180] Reinit context to 8192x4320, pix_fmt: yuv420p
[graph -1 input from stream 0:0 @ 0x747405800] w:8192 h:4320 pixfmt:yuv420p tb:1/15360 fr:30/1 sar:1/1 csp:unknown range:unknown alpha:unspecified chroma_loc:left
Output #0, null, to 'pipe:':
  Stream #0:0: Video: wrapped_avframe, 1 reference frame, yuv420p(progressive, left), 8192x4320 [SAR 1:1 DAR 256:135], q=2-31, 200 kb/s, 30 fps, 30 tbn (default)
Exiting with exit code 0
`;

// The calibration job's run on a Windows PC (its decode.log): `ffmpeg.exe
// -hide_banner -nostdin -v verbose -hwaccel d3d11va -hwaccel_device N -hwaccel_output_format d3d11 -i FILE -map 0:v:0
// -frames:v 5 -f null -`. The log keeps the matching lines only, each cut where PowerShell wrapped it; these are those
// lines exactly, one per line.
const WIN_HEVC_8BIT = `hwaccel method d3d11va
[D3D11VA @ 00000214dba46c00] Selecting d3d11va adapter 0
[graph -1 input from stream 0:0 @ 00000214dc2e9d00] w:1920 h:1080 pixfmt:d3d11 tb:1/12288 fr:24/1 
`;
const WIN_H264_8BIT_ADAPTER_1 = `[vist#0:0/h264 @ 0000015368fe9f00] Selecting decoder 'h264' because of requested hwaccel method 
[D3D11VA @ 0000015368fd44c0] Selecting d3d11va adapter 1
[graph -1 input from stream 0:0 @ 000001536900a340] w:1920 h:1080 pixfmt:d3d11 tb:1/12288 fr:24/1 
`;
const WIN_HEVC_10BIT_422 = `hwaccel method d3d11va
[D3D11VA @ 000002474c4a38c0] Selecting d3d11va adapter 0
[graph -1 input from stream 0:0 @ 00000247516b0cc0] w:1920 h:1080 pixfmt:yuv422p10le tb:1/12288 
`;
const WIN_H264_10BIT_422 = `[vist#0:0/h264 @ 000001f9fa22ee00] Selecting decoder 'h264' because of requested hwaccel method 
[D3D11VA @ 000001f9f98c4240] Selecting d3d11va adapter 0
[graph -1 input from stream 0:0 @ 000001f9fa846700] w:1920 h:1080 pixfmt:yuv422p10le tb:1/12288 
`;

describe("the hardware decode check (H9)", () => {
  it("asks for hardware frames on the Mac and on Windows, and has nothing for other systems", () => {
    expect(decodeCheckArgs("mac", "/t/a.mov")).toEqual(["-hide_banner", "-nostdin", "-v", "verbose", "-hwaccel", "videotoolbox", "-hwaccel_output_format", "videotoolbox_vld", "-i", "/t/a.mov", "-map", "0:v:0", "-frames:v", "3", "-f", "null", "-"]);
    expect(decodeCheckArgs("win", "C:\\t\\a.mov")).toEqual(["-hide_banner", "-nostdin", "-v", "verbose", "-hwaccel", "d3d11va", "-hwaccel_output_format", "d3d11", "-i", "C:\\t\\a.mov", "-map", "0:v:0", "-frames:v", "3", "-f", "null", "-"]);
    expect(decodeCheckArgs("other", "/t/a.mov")).toBeNull();
    expect(DECODE_PATTERNS.mac!.tested).toBe(true);
    expect(DECODE_PATTERNS.win!.tested).toBe(true);
  });
  it("asks for the verbose level the graph-line reading needs", () => {
    for (const pl of ["mac", "win"] as const) {
      const a = decodeCheckArgs(pl, "f")!;
      expect(a[a.indexOf("-v") + 1]).toBe("verbose");
    }
  });
  it("reads hardware when VideoToolbox frames came out", () => {
    expect(readDecodeCheck(MAC_HEVC_10BIT_422, 0, "mac")).toBe("hardware");
  });
  it("reads software when FFmpeg fell back to the CPU, though it exited 0", () => {
    expect(readDecodeCheck(MAC_H264_8K, 0, "mac")).toBe("software");
    expect(readDecodeCheck(MAC_MPEG2, 0, "mac")).toBe("software");
  });
  it("reads the Mac's verbose text: pixfmt:videotoolbox_vld on the graph line is hardware, a plain format is software", () => {
    expect(readDecodeCheck(MAC_VERBOSE_HEVC_10BIT_422, 0, "mac")).toBe("hardware");
    expect(readDecodeCheck(MAC_VERBOSE_H264_8K, 0, "mac")).toBe("software");
  });
  it("skips the '1 reference frame' verbose puts on the output line, when that line is all there is", () => {
    const noGraph = (t: string) => t.split("\n").filter((l) => l.indexOf("graph -1") < 0).join("\n");
    expect(readDecodeCheck(noGraph(MAC_VERBOSE_HEVC_10BIT_422), 0, "mac")).toBe("hardware");
    expect(readDecodeCheck(noGraph(MAC_VERBOSE_H264_8K), 0, "mac")).toBe("software");
  });
  it("reads the Windows PC's text: pixfmt:d3d11 is hardware, pixfmt:yuv422p10le is software", () => {
    expect(readDecodeCheck(WIN_HEVC_8BIT, 0, "win")).toBe("hardware");
    expect(readDecodeCheck(WIN_H264_8BIT_ADAPTER_1, 0, "win")).toBe("hardware");
    expect(readDecodeCheck(WIN_HEVC_10BIT_422, 0, "win")).toBe("software");
    expect(readDecodeCheck(WIN_H264_10BIT_422, 0, "win")).toBe("software");
  });
  it("says unknown, never a guess, for text it doesn't recognise, a failed run or a system with no pattern", () => {
    expect(readDecodeCheck("", 0, "mac")).toBe("unknown");
    expect(readDecodeCheck("Error opening input file a.mov.", 254, "mac")).toBe("unknown");
    expect(readDecodeCheck(MAC_HEVC_10BIT_422, 1, "mac")).toBe("unknown");
    expect(readDecodeCheck(MAC_HEVC_10BIT_422, 0, "other")).toBe("unknown");
    expect(readDecodeCheck("[D3D11VA @ 0000] Selecting d3d11va adapter 0\n", 0, "win")).toBe("unknown");
    expect(readDecodeCheck(WIN_HEVC_8BIT, 1, "win")).toBe("unknown");
    // Hardware frames and a setup failure in the same text contradict each other.
    expect(readDecodeCheck("Output #0, null, to 'pipe:':\n  Stream #0:0: Video: wrapped_avframe, d3d11, 1920x1080\n[h264 @ 0x1] Failed setup for format d3d11: hwaccel initialisation returned error.\n", 0, "win")).toBe("unknown");
  });
});
