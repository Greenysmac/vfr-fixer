import { describe, it, expect } from "vitest";
import { ffmpegArgs, videoArgs, canCopyAudio, audioProblem } from "./encode";
import type { EncodeJob } from "./encode";
import { outputContainer, keepsIphoneMetadata } from "./container";
import type { Muxer } from "./container";
import { buildPlan } from "./plan";
import { buildWarnings } from "./warnings";
import { M1_MAX } from "./fixtures";
import { rateByLabel } from "./rates";
import type { MediaDetails, ScanResult } from "../types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "HEVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (id: string, path: string, media = md()): ScanResult => ({ id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "/p/P.prproj", path, media });

const job = (container: Muxer, over: Partial<EncodeJob> = {}): EncodeJob => ({
  source: "/in/a.mp4", output: "/out/a CFR 30.mp4", rate: { ...rateByLabel("30")!, from: "average" as const },
  codec: "hevc", format: "8bit420", hardwareEncoder: "hevc_videotoolbox", container, ...over,
});
const line = (a: string[]) => a.join(" ");

describe("movflags and the hvc1 tag per container (A5)", () => {
  it("MOV and MP4 get +use_metadata_tags and hvc1, on the hardware and on libx265", () => {
    for (const c of ["mov", "mp4"] as const) {
      for (const hw of ["hevc_videotoolbox", undefined]) {
        const a = ffmpegArgs(job(c, { hardwareEncoder: hw }));
        expect(line(a)).toContain("-movflags +use_metadata_tags");
        expect(line(a)).toContain("-tag:v hvc1");
        expect(line(a)).toContain(`-f ${c} /out/`);
      }
    }
  });
  it("Matroska gets neither, on the hardware and on libx265", () => {
    for (const hw of ["hevc_videotoolbox", "hevc_nvenc", "hevc_qsv", "hevc_amf", undefined]) {
      const a = ffmpegArgs(job("matroska", { output: "/out/a CFR 30.mkv", hardwareEncoder: hw }));
      expect(a).not.toContain("-movflags");
      expect(a).not.toContain("+use_metadata_tags");
      expect(a).not.toContain("-tag:v");
      expect(a).not.toContain("hvc1");
      expect(line(a)).toContain("-f matroska /out/a CFR 30.mkv");
      expect(line(videoArgs(job("matroska", { hardwareEncoder: hw })))).not.toContain("hvc1");
    }
  });
  it("the rest of the HEVC arguments are the same in every container", () => {
    const strip = (a: string[]) => a.filter((x, i) => x !== "hvc1" && x !== "-tag:v" && a[i + 1] !== "hvc1");
    expect(strip(videoArgs(job("matroska")))).toEqual(strip(videoArgs(job("mov"))));
    expect(strip(videoArgs(job("matroska", { hardwareEncoder: undefined })))).toEqual(strip(videoArgs(job("mp4", { hardwareEncoder: undefined }))));
  });
  it("ProRes is always a .mov with +use_metadata_tags and no hvc1", () => {
    const c = outputContainer("/in/a.mkv", "prores").muxer;
    expect(c).toBe("mov");
    const a = ffmpegArgs(job(c, { codec: "prores", format: "10bit422", hardwareEncoder: "prores_videotoolbox" }));
    expect(line(a)).toContain("-movflags +use_metadata_tags");
    expect(a).not.toContain("hvc1");
  });
});

describe("timecode and file-level metadata in every container (A6)", () => {
  // Measured Wed 12/16 with the bundled FFmpeg 9.1: from a source with a tmcd track, -map_metadata 0 plus the video
  // stream's own timecode tag makes the mp4 muxer write a tmcd track as the mov muxer does (write_tmcd is on for
  // both by default); matroska keeps it as the video stream's TIMECODE tag. No extra argument.
  it("-map_metadata 0 in every container, and nothing turns tmcd off", () => {
    for (const c of ["mov", "mp4", "matroska"] as const) {
      const a = ffmpegArgs(job(c));
      expect(line(a)).toContain("-map_metadata 0");
      expect(a).not.toContain("-write_tmcd");
    }
  });
});

describe("audio copied per container (A5)", () => {
  it("MOV as before: aac, alac, apple_apac and the listed pcm; Opus, FLAC, MP3, AC-3 re-encoded", () => {
    for (const c of ["aac", "alac", "apple_apac", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_s16be", "pcm_s24be"]) expect(canCopyAudio([c], "mov")).toBe(true);
    for (const c of ["opus", "flac", "mp3", "ac3", "eac3", "vorbis", "truehd"]) expect(canCopyAudio([c], "mov")).toBe(false);
  });
  it("MP4 copies what MOV copies; Opus, FLAC, AC-3 and the rest become PCM, which Premiere plays in an MP4", () => {
    for (const c of ["aac", "alac", "apple_apac", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_s16be", "pcm_s24be"]) expect(canCopyAudio([c], "mp4")).toBe(true);
    // Premiere 2027 shows no sound for Opus or FLAC in an MP4; MP3 under 16 kHz is refused by the mp4 muxer.
    for (const c of ["opus", "flac", "ac3", "eac3", "mp3", "vorbis", "truehd", "dts", "mp2"]) expect(canCopyAudio([c], "mp4")).toBe(false);
  });
  it("Matroska copies anything (an .mkv copy only comes from an .mkv source)", () => {
    for (const c of ["aac", "opus", "vorbis", "truehd", "dts", "mp3", "weird_codec"]) expect(canCopyAudio([c], "matroska")).toBe(true);
  });
  it("one stream the container can't hold makes every stream 24-bit PCM", () => {
    expect(line(ffmpegArgs(job("mp4", { audioCodecs: ["aac", "pcm_s24le"] })))).toContain("-c:a copy");
    expect(line(ffmpegArgs(job("mp4", { audioCodecs: ["aac", "opus"] })))).toContain("-c:a pcm_s24le");
    expect(line(ffmpegArgs(job("mov", { audioCodecs: ["aac", "opus"] })))).toContain("-c:a pcm_s24le");
    expect(line(ffmpegArgs(job("mp4", { audioCodecs: ["aac", "mp3"] })))).toContain("-c:a pcm_s24le");
    expect(line(ffmpegArgs(job("matroska", { audioCodecs: ["vorbis", "mp3"] })))).toContain("-c:a copy");
    expect(line(ffmpegArgs(job("mp4", { audioCodecs: null })))).toContain("-c:a copy");
  });
});

describe("the sound line names the copy's container (A5)", () => {
  const decodable = new Set(["aac", "opus", "mp3"]);
  it("says .mp4, .m4v or .mov, never .mov for an .mp4 copy", () => {
    expect(audioProblem(["weird_codec"], decodable, outputContainer("/m/a.mp4", "hevc"))).toBe("Its sound (weird_codec) can't go into a .mp4 as it is, and FFmpeg can't convert it, so it was left alone.");
    expect(audioProblem(["weird_codec"], decodable, outputContainer("/m/a.m4v", "hevc"))).toMatch(/can't go into a \.m4v as it is/);
    expect(audioProblem(["weird_codec"], decodable, outputContainer("/m/a.mp4", "prores"))).toMatch(/can't go into a \.mov as it is/);
  });
  it("an .mkv copy takes any sound, so it never has a problem", () => {
    expect(audioProblem(["weird_codec"], decodable, outputContainer("/m/a.mkv", "hevc"))).toBeNull();
  });
  it("a sound FFmpeg can convert is no problem in either container", () => {
    expect(audioProblem(["opus"], decodable, outputContainer("/m/a.mp4", "hevc"))).toBeNull();
    expect(audioProblem(["opus"], decodable, outputContainer("/m/a.mov", "hevc"))).toBeNull();
  });
  it("the plan asks with each file's own container", () => {
    const problems = Object.fromEntries(["/m/a.mp4", "/m/b.mkv", "/m/c.mov"].map((k) => [k, (c: { ext: ".mov" | ".mp4" | ".m4v" | ".mkv"; muxer: Muxer }) => audioProblem(["weird_codec"], decodable, c)]));
    const hevc = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mkv"), row("3", "/m/c.mov")], usage: [], settings: { codec: "hevc", destination: "/o", layout: "flat", includeInUse: true }, probe: M1_MAX, audioProblems: problems });
    expect(hevc.map((p) => p.skip)).toEqual([
      "Its sound (weird_codec) can't go into a .mp4 as it is, and FFmpeg can't convert it, so it was left alone.",
      null,
      "Its sound (weird_codec) can't go into a .mov as it is, and FFmpeg can't convert it, so it was left alone.",
    ]);
    const prores = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mkv")], usage: [], settings: { codec: "prores", destination: "/o", layout: "flat", includeInUse: true }, probe: M1_MAX, audioProblems: problems });
    expect(prores.map((p) => p.skip)).toEqual([
      "Its sound (weird_codec) can't go into a .mov as it is, and FFmpeg can't convert it, so it was left alone.",
      "Its sound (weird_codec) can't go into a .mov as it is, and FFmpeg can't convert it, so it was left alone.",
    ]);
  });
});

describe("iPhone metadata tracks only into a .mov (A6)", () => {
  it("keepsIphoneMetadata: HEVC from a .mov, and every ProRes copy; not .mp4, .m4v or .mkv HEVC copies", () => {
    expect(keepsIphoneMetadata({ source: "/m/IMG_1.MOV", codec: "hevc" })).toBe(true);
    expect(keepsIphoneMetadata({ source: "/m/a.mp4", codec: "prores" })).toBe(true);
    expect(keepsIphoneMetadata({ source: "/m/a.mxf", codec: "hevc" })).toBe(true);
    expect(keepsIphoneMetadata({ source: "/m/a.mp4", codec: "hevc" })).toBe(false);
    expect(keepsIphoneMetadata({ source: "/m/a.m4v", codec: "hevc" })).toBe(false);
    expect(keepsIphoneMetadata({ source: "/m/a.mkv", codec: "hevc" })).toBe(false);
  });
  it("the warning lists an .mp4 HEVC copy as losing them, even with the helper on the Mac", () => {
    const phone = (id: string, path: string) => row(id, path, md({ timedMetadataTracks: 2 }));
    const plans = buildPlan({ results: [phone("1", "/m/a.mov"), phone("2", "/m/b.mp4")], usage: [], settings: { codec: "hevc", destination: "/o", layout: "flat", includeInUse: true }, probe: M1_MAX });
    const w = buildWarnings({ plans, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", turnedOff: ["loss", "project"], addMetadata: true }).find((x) => x.id === "extra-tracks");
    expect(w!.text).toBe("iPhone location and camera details aren't carried into the new files of b.mp4.");
    expect(w!.lead).toBe("iPhone metadata.");
  });
});
