import { describe, it, expect } from "vitest";
import { hasAlpha, isAlphaPixelFormat, audioCodecs, parseSourceProbe, droppedStreams, uniqueStreamLines, streamRateOf } from "./alpha";

const vp9Alpha =
  "[vp9 @ 0xc49440380] Ignoring unsupported WebM alpha channel side data; use the libvpx-vp9 decoder to decode it.\n" +
  "  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 320x240, SAR 1:1 DAR 4:3, 25 fps, 25 tbr, 1k tbn\n" +
  "    Metadata:\n      alpha_mode      : 1";
const vp9Plain =
  "Input #0, matroska,webm, from 'a.webm':\n  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 320x240, SAR 1:1 DAR 4:3, 25 fps, 25 tbr, 1k tbn\n    Metadata:\n      DURATION        : 00:00:01.000000000\nAt least one output file must be specified";
const prores4444Alpha =
  "  Stream #0:0[0x1]: Video: prores (4444) (ap4h / 0x68347061), yuva444p12le(tv, progressive), 320x240, 320 kb/s, SAR 1:1 DAR 4:3, 25 fps, 25 tbr, 12800 tbn (default)";
const prores4444Plain =
  "  Stream #0:0[0x1]: Video: prores (4444) (ap4h / 0x68347061), yuv444p12le(tv, progressive), 320x240, 320 kb/s, SAR 1:1 DAR 4:3, 25 fps, 25 tbr, 12800 tbn (default)";

// Every FFmpeg 9.1 pixel format with an alpha component (libavutil/pixdesc.c), pal8 left out.
const ALPHA_FORMATS = (
  "argb rgba abgr bgra yuva420p yuva422p yuva444p yuva420p9be yuva420p9le yuva422p9be yuva422p9le yuva444p9be yuva444p9le " +
  "yuva420p10be yuva420p10le yuva422p10be yuva422p10le yuva444p10be yuva444p10le yuva420p16be yuva420p16le yuva422p16be yuva422p16le " +
  "yuva444p16be yuva444p16le rgba64be rgba64le bgra64be bgra64le ya8 ya16le ya16be gbrap gbrap16le gbrap16be gbrap32le gbrap32be uyva ayuv " +
  "ayuv64le ayuv64be gbrap14le gbrap14be gbrap12le gbrap12be gbrap10le gbrap10be gbrapf32be gbrapf32le gbrapf16be gbrapf16le yaf32be yaf32le " +
  "yaf16be yaf16le yuva422p12be yuva422p12le yuva444p12be yuva444p12le vuya rgbaf16be rgbaf16le rgbaf32be rgbaf32le rgba128be rgba128le"
).split(" ");

describe("alpha pixel formats", () => {
  it("recognises every FFmpeg pixel format that has an alpha component", () => {
    const missed = ALPHA_FORMATS.filter((f) => !isAlphaPixelFormat(f));
    expect(missed).toEqual([]);
  });
  it("finds uyva and the gray-alpha float formats in a stream line", () => {
    for (const f of ["uyva", "yaf16le", "yaf32be"]) {
      expect(hasAlpha(`  Stream #0:0: Video: rawvideo, ${f}(pc), 320x240, 25 fps`)).toBe(true);
    }
  });
  it("leaves out formats with no alpha", () => {
    for (const f of ["yuv420p", "yuv444p12le", "gbrp", "gray", "grayf32le", "pal8", "uyvy422", "nv12", "p010le"]) expect(isAlphaPixelFormat(f)).toBe(false);
  });
});

describe("hasAlpha", () => {
  it("finds VP9 WebM alpha from the stream metadata", () => expect(hasAlpha(vp9Alpha)).toBe(true));
  it("finds ProRes 4444 alpha from the pixel format", () => expect(hasAlpha(prores4444Alpha)).toBe(true));
  it("does not flag VP9 without alpha_mode", () => expect(hasAlpha(vp9Plain)).toBe(false));
  it("does not flag ProRes 4444 without alpha", () => expect(hasAlpha(prores4444Plain)).toBe(false));
  it("reads alpha_mode on AV1 the same way", () => {
    expect(hasAlpha("  Stream #0:0: Video: av1 (Main), yuv420p(tv), 320x240, 25 fps\n    Metadata:\n      alpha_mode      : 1")).toBe(true);
  });
  it("ignores alpha_mode : 0", () => {
    expect(hasAlpha("  Stream #0:0: Video: vp9 (Profile 0), yuv420p, 320x240\n    Metadata:\n      alpha_mode      : 0")).toBe(false);
  });
  it("does not flag pal8", () => expect(hasAlpha("  Stream #0:0: Video: gif, pal8, 320x240, 10 fps")).toBe(false));
  it("ignores an attached picture with alpha", () => {
    const t = "  Stream #0:0: Audio: aac, 44100 Hz, stereo\n  Stream #0:1: Video: png, rgba(pc), 600x600 (attached pic)\n    Metadata:\n      alpha_mode      : 1";
    expect(hasAlpha(t)).toBe(false);
  });
  it("ignores alpha_mode on a non-video stream or the container", () => {
    expect(hasAlpha("Input #0, matroska\n  Metadata:\n    alpha_mode      : 1\n  Stream #0:0: Audio: opus, 48000 Hz\n    Metadata:\n      alpha_mode      : 1")).toBe(false);
  });
  it("stops reading a video stream's metadata at the next stream", () => {
    expect(hasAlpha("  Stream #0:0: Video: vp9, yuv420p, 320x240\n  Stream #0:1: Audio: opus\n    Metadata:\n      alpha_mode      : 1")).toBe(false);
  });
  it("is false for empty text and errors", () => {
    expect(hasAlpha("")).toBe(false);
    expect(hasAlpha("a.mov: No such file or directory")).toBe(false);
  });
  it("knows the alpha pixel formats", () => {
    for (const f of ["yuva420p", "yuva444p10le", "rgba", "argb", "bgra", "abgr", "gbrap", "gbrap12le", "ya8", "ya16le", "rgba64le"]) expect(isAlphaPixelFormat(f)).toBe(true);
    for (const f of ["yuv420p", "yuv444p12le", "rgb24", "pal8", "gray", "nv12"]) expect(isAlphaPixelFormat(f)).toBe(false);
  });
});

describe("audioCodecs", () => {
  const phone =
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'IMG_1.MOV':\n" +
    "  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le, 3840x2160, 24 fps\n" +
    "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 96 kb/s (default)\n" +
    "    Metadata:\n      handler_name     : Core Media Audio\n" +
    "  Stream #0:2[0x3](und): Audio: pcm_s24le (in24 / 0x34326E69), 48000 Hz, 4 channels, s32, 4608 kb/s\n";
  it("lists each audio stream's codec in order", () => expect(audioCodecs(phone)).toEqual(["aac", "pcm_s24le"]));
  it("reads Opus in WebM", () => {
    expect(audioCodecs("  Stream #0:0: Video: vp9, yuv420p, 320x240\n  Stream #0:1(eng): Audio: opus, 48000 Hz, stereo, fltp (default)")).toEqual(["opus"]);
  });
  it("reads FLAC and Vorbis", () => {
    expect(audioCodecs("  Stream #0:1: Audio: flac, 44100 Hz, stereo, s16\n  Stream #0:2: Audio: vorbis, 44100 Hz, stereo, fltp")).toEqual(["flac", "vorbis"]);
  });
  it("is empty for a file with video only", () => expect(audioCodecs("  Stream #0:0: Video: h264, yuv420p, 320x240")).toEqual([]));
  it("is null when the text has no streams, so a failed probe isn't read as no audio", () => {
    expect(audioCodecs("ffmpeg: command not found")).toBeNull();
    expect(audioCodecs("")).toBeNull();
  });
  it("ignores metadata lines that mention Audio:", () => {
    expect(audioCodecs("  Stream #0:0: Video: h264, yuv420p, 320x240\n    Metadata:\n      comment : Audio: flac, fake")).toEqual([]);
  });
});

describe("parseSourceProbe", () => {
  it("gives alpha and audio codecs from one run", () => {
    const t = "  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv), 320x240\n    Metadata:\n      alpha_mode      : 1\n  Stream #0:1: Audio: opus, 48000 Hz, stereo, fltp";
    expect(parseSourceProbe(t)).toEqual({ alpha: true, audioCodecs: ["opus"], dropped: [], streamRate: null });
  });
  it("counts a probe that saw sound but no real video stream with a pixel format as failed, not as no alpha", () => {
    const audioOnly = "  Stream #0:0: Audio: aac (LC), 48000 Hz, stereo, fltp";
    expect(parseSourceProbe(audioOnly)).toEqual({ alpha: false, audioCodecs: ["aac"], failed: true });
    const noFormat = "  Stream #0:0: Video: prores, 1920x1080, 25 fps\n  Stream #0:1: Audio: pcm_s16le, 48000 Hz";
    expect(parseSourceProbe(noFormat).failed).toBe(true);
    const coverOnly = "  Stream #0:0: Video: mjpeg (Baseline), yuvj420p, 600x600, 90k tbr (attached pic)\n  Stream #0:1: Audio: mp3, 44100 Hz";
    expect(parseSourceProbe(coverOnly).failed).toBe(true);
    const real = "  Stream #0:0: Video: h264 (High), yuv420p(tv, bt709), 1920x1080, 30 fps\n  Stream #0:1: Audio: aac, 48000 Hz";
    expect(parseSourceProbe(real).failed).toBeUndefined();
  });
  it("says nothing about audio for a failed run", () => {
    expect(parseSourceProbe("")).toEqual({ alpha: false, audioCodecs: null, failed: true });
  });
});

describe("streams the conform drops", () => {
  const head = "Input #0, matroska,webm, from 'a.mkv':\n  Stream #0:0: Video: h264 (High), yuv420p, 1920x1080, 30 fps\n  Stream #0:1(eng): Audio: aac (LC), 48000 Hz, stereo, fltp\n";
  it("finds a subtitle stream", () => {
    expect(droppedStreams(head + "  Stream #0:2(eng): Subtitle: subrip (srt)\n")).toEqual(["subtitles"]);
    expect(droppedStreams(head + "  Stream #0:2[0x3](eng): Subtitle: mov_text (tx3g / 0x67337874), 0 kb/s\n")).toEqual(["subtitles"]);
  });
  it("finds closed captions in the picture stream, other data streams and attachments", () => {
    expect(droppedStreams("  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 1920x1080, 30 fps, 608 closed captions\n")).toEqual(["captions"]);
    expect(droppedStreams(head + "  Stream #0:2[0x3]: Data: bin_data (text / 0x74786574)\n  Stream #0:3: Attachment: ttf\n")).toEqual(["data tracks", "attachments"]);
  });
  it("does not count timecode or the iPhone metadata tracks", () => {
    const iphone = head + "  Stream #0:2[0x3](und): Data: none (mebx / 0x7862656D), 0 kb/s\n  Stream #0:3[0x4](und): Data: none (tmcd / 0x64636D74)\n";
    expect(droppedStreams(iphone)).toEqual([]);
  });
  it("is part of the source probe, and empty for a plain file", () => {
    expect(parseSourceProbe(head + "  Stream #0:2(eng): Subtitle: ass\n").dropped).toEqual(["subtitles"]);
    expect(parseSourceProbe(head).dropped).toEqual([]);
  });
  it("counts a second real video stream but not an attached picture", () => {
    const cover = "  Stream #0:0: Video: mjpeg (Baseline), yuvj420p, 600x600, 90k tbr (attached pic)\n  Stream #0:1: Video: h264 (High), yuv420p, 1920x1080, 30 fps\n";
    expect(droppedStreams(cover)).toEqual([]);
    expect(droppedStreams(cover + "  Stream #0:2: Video: h264 (High), yuv420p, 640x360, 30 fps\n")).toEqual(["extra video tracks"]);
  });
});

// FFmpeg 8's `-i` text for an iPhone 4K HDR clip with spatial audio (IMG_2079.MOV): the stream groups
// list the picture stream again and again, and the spatial audio stream comes before the stereo one.
const IPHONE_GROUPS = [
  "  Stream group #0:0[0x1]: Track Reference:",
  "    Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 3840x2160, 19883 kb/s, 24 fps, 24 tbr, 600 tbn (default)",
  "        handler_name    : Core Media Video",
  "    Stream #0:3[0x4](und): Data: none (mebx / 0x7862656D), 0 kb/s (default)",
  "  Stream group #0:1[0x3]: Track Reference:",
  "    Stream #0:2[0x3](und): Audio: apple_apac (apac / 0x63617061), 48000 Hz, 4.0, 388 kb/s",
  "    Stream #0:4[0x5](und): Data: none (mebx / 0x7862656D), 0 kb/s (default)",
  "  Stream group #0:2[0x1]: Track Reference:",
  "    Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 3840x2160, 19883 kb/s, 24 fps, 24 tbr, 600 tbn (default)",
  "    Stream #0:5[0x6](und): Data: none (mebx / 0x7862656D), 0 kb/s (default)",
  "  Stream group #0:3[0x1]: Track Reference:",
  "    Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 3840x2160, 19883 kb/s, 24 fps, 24 tbr, 600 tbn (default)",
  "    Stream #0:6[0x7](und): Data: none (mebx / 0x7862656D), 30 kb/s (default)",
  "  Stream group #0:4[0x1]: Track Reference:",
  "    Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 3840x2160, 19883 kb/s, 24 fps, 24 tbr, 600 tbn (default)",
  "    Stream #0:7[0x8](und): Data: none (mebx / 0x7862656D), 2 kb/s (default)",
  "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 186 kb/s (default)",
  "  Stream #0:8[0x9](und): Data: none (mebx / 0x7862656D), 0 kb/s (default)",
].join("\n");

describe("stream groups (FFmpeg 7.1 and later)", () => {
  it("reads each stream once, in the file's order", () => {
    const lines = uniqueStreamLines(IPHONE_GROUPS);
    expect(lines).toHaveLength(9);
    expect(lines.map((l) => l.match(/#0:(\d+)/)![1])).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8"]);
  });
  it("an iPhone clip's repeated picture stream is not an extra video track, and its metadata tracks are not dropped", () => {
    expect(droppedStreams(IPHONE_GROUPS)).toEqual([]);
    expect(parseSourceProbe(IPHONE_GROUPS)).toEqual({ alpha: false, audioCodecs: ["aac", "apple_apac"], dropped: [], streamRate: 24 });
  });
  it("reads the video stream's r_frame_rate (tbr), not its average (fps)", () => {
    // RR - Img 1127 as FFmpeg 9.1 prints it: 28.55 fps on average, 120 tbr.
    const rr = "  Stream #0:0[0x1](und): Video: h264 (Main) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1920x1080 [SAR 1:1 DAR 16:9], 6295 kb/s, 28.55 fps, 120 tbr, 90k tbn (default)\n  Stream #0:1[0x2](und): Audio: aac (LC), 44100 Hz, stereo, fltp";
    expect(streamRateOf(rr)).toBe(120);
    expect(parseSourceProbe(rr).streamRate).toBe(120);
    expect(streamRateOf("  Stream #0:0: Video: h264, yuv420p, 1920x1080, 59.94 fps, 59.94 tbr, 60k tbn")).toBe(59.94);
    expect(streamRateOf("  Stream #0:0: Video: h264, yuv420p, 320x240, 1k tbr, 1k tbn")).toBe(1000);
    expect(streamRateOf("  Stream #0:0: Video: mjpeg, yuvj420p, 320x240 (attached pic)\n  Stream #0:1: Video: h264, yuv420p, 320x240, 30 fps, 30 tbr")).toBe(30);
  });
  it("still counts a real second picture stream listed under a group", () => {
    const two = IPHONE_GROUPS + "\n  Stream #0:9[0xa](und): Video: hevc (Main), yuv420p, 1920x1080, 24 fps";
    expect(droppedStreams(two)).toEqual(["extra video tracks"]);
  });
  it("counts each audio stream once when a group lists it again", () => {
    const again = IPHONE_GROUPS + "\n  Stream group #0:5[0x3]: Track Reference:\n    Stream #0:2[0x3](und): Audio: apple_apac (apac / 0x63617061), 48000 Hz, 4.0, 388 kb/s";
    expect(audioCodecs(again)).toEqual(["aac", "apple_apac"]);
  });
});
