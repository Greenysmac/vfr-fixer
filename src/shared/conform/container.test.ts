import { describe, it, expect } from "vitest";
import { outputContainer, splitCopyExt, withSuffix, withExt } from "./container";
import { buildPlan, outputName, uniqueOutputs, collisions, ConformSettings } from "./plan";
import { ffmpegArgs } from "./encode";
import { rateByLabel } from "./rates";
import { M1_MAX } from "./fixtures";
import type { MediaDetails, ScanResult } from "../types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "HEVC", width: 3840, height: 2160, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 23.9, frameRateOriginal: null, frameRateMin: 20, frameRateMax: 24, frameRateMode: "VFR",
  frameCount: 600, durationSec: 25, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (id: string, path: string): ScanResult => ({
  id, name: path.split(/[\\/]/).pop()!, binPath: "P", mediaKind: "movie", frameRate: "23.9", reason: "", tagged: true, selected: true,
  projectId: "/p/P.prproj", path, media: md(),
});
const settings = (over: Partial<ConformSettings> = {}): ConformSettings => ({
  codec: "hevc", destination: "/Volumes/Media/CFR", layout: "flat", includeInUse: true, ...over,
});
const r24 = { ...rateByLabel("24")!, from: "average" as const };

describe("the copy's container (A1 to A3)", () => {
  it("ProRes is always .mov, whatever the source", () => {
    for (const s of ["/m/a.mov", "/m/a.mp4", "/m/a.m4v", "/m/a.mkv", "/m/a.mxf", "/m/a.avi", "/m/a"]) {
      expect(outputContainer(s, "prores")).toEqual({ ext: ".mov", muxer: "mov" });
    }
  });
  it("HEVC keeps .mov, .mp4, .m4v (MP4 muxer) and .mkv (Matroska)", () => {
    expect(outputContainer("/m/a.mov", "hevc")).toEqual({ ext: ".mov", muxer: "mov" });
    expect(outputContainer("/m/a.mp4", "hevc")).toEqual({ ext: ".mp4", muxer: "mp4" });
    expect(outputContainer("/m/a.m4v", "hevc")).toEqual({ ext: ".m4v", muxer: "mp4" });
    expect(outputContainer("/m/a.mkv", "hevc")).toEqual({ ext: ".mkv", muxer: "matroska" });
  });
  it("the source's extension is read in any case, and the copy's is lower case", () => {
    expect(outputContainer("/m/IMG_2079.MOV", "hevc").ext).toBe(".mov");
    expect(outputContainer("C:\\Media\\CLIP.MP4", "hevc")).toEqual({ ext: ".mp4", muxer: "mp4" });
    expect(outputContainer("/m/a.MKV", "hevc").ext).toBe(".mkv");
  });
  it("any other container makes a .mov (MXF, AVI, MPEG-TS, WebM, 3GP, none)", () => {
    for (const s of ["/m/a.mxf", "/m/a.avi", "/m/a.ts", "/m/a.mts", "/m/a.webm", "/m/a.3gp", "/m/a", "/m/.mp4", "/m/a.mp4/clip"]) {
      expect(outputContainer(s, "hevc")).toEqual({ ext: ".mov", muxer: "mov" });
    }
  });
});

describe("name helpers", () => {
  it("split before a copy extension only", () => {
    expect(splitCopyExt("/o/a CFR 30.mp4")).toEqual({ stem: "/o/a CFR 30", ext: ".mp4" });
    expect(splitCopyExt("/o/a CFR 30.MOV")).toEqual({ stem: "/o/a CFR 30", ext: ".MOV" });
    expect(splitCopyExt("/o/a CFR 30.mxf")).toEqual({ stem: "/o/a CFR 30.mxf", ext: "" });
    expect(splitCopyExt("/o.mkv/a")).toEqual({ stem: "/o.mkv/a", ext: "" });
  });
  it("a suffix goes before the extension, which stays last", () => {
    expect(withSuffix("/o/a CFR 30.mkv", " (2)")).toBe("/o/a CFR 30 (2).mkv");
    expect(withSuffix("/o/a CFR 30.m4v", " encoding", ".mov")).toBe("/o/a CFR 30 encoding.m4v");
    expect(withSuffix("/o/a CFR 30", " encoding", ".mov")).toBe("/o/a CFR 30 encoding.mov");
    expect(withExt("/o/a CFR 30.mp4", ".mov")).toBe("/o/a CFR 30.mov");
  });
});

describe("output names follow the codec (A1 to A3)", () => {
  it("outputName takes the codec", () => {
    expect(outputName("/m/IMG_3113 VFR.mp4", r24, "hevc")).toBe("IMG_3113 VFR CFR 24.mp4");
    expect(outputName("/m/IMG_3113 VFR.mp4", r24, "prores")).toBe("IMG_3113 VFR CFR 24.mov");
    expect(outputName("/m/IMG_3113 VFR.mkv", r24, "hevc")).toBe("IMG_3113 VFR CFR 24.mkv");
    expect(outputName("/m/IMG_3113 VFR.M4V", r24, "hevc")).toBe("IMG_3113 VFR CFR 24.m4v");
    expect(outputName("/m/IMG_2079.MOV", r24, "hevc")).toBe("IMG_2079 CFR 24.mov");
    expect(outputName("/m/A001.mxf", null, "hevc")).toBe("A001 CFR ?.mov");
  });
  it("the plan names each file by the codec it is made in", () => {
    const sources = ["/m/a.mp4", "/m/b.mov", "/m/c.mkv", "/m/d.m4v", "/m/e.mxf", "/m/f.MP4"];
    const hevc = buildPlan({ results: sources.map((s, i) => row(String(i), s)), usage: [], settings: settings(), probe: M1_MAX });
    expect(hevc.map((p) => p.output)).toEqual([
      "/Volumes/Media/CFR/a CFR 24.mp4", "/Volumes/Media/CFR/b CFR 24.mov", "/Volumes/Media/CFR/c CFR 24.mkv",
      "/Volumes/Media/CFR/d CFR 24.m4v", "/Volumes/Media/CFR/e CFR 24.mov", "/Volumes/Media/CFR/f CFR 24.mp4",
    ]);
    const prores = buildPlan({ results: sources.map((s, i) => row(String(i), s)), usage: [], settings: settings({ codec: "prores" }), probe: M1_MAX });
    expect(prores.every((p) => p.output.endsWith(".mov"))).toBe(true);
  });
  it("sources that differ only by container no longer share a name as HEVC, and do as ProRes", () => {
    const rows = [row("1", "/m/x/a.mp4"), row("2", "/m/y/a.mov")];
    expect(collisions(buildPlan({ results: rows, usage: [], settings: settings(), probe: M1_MAX }))).toEqual([]);
    expect(collisions(buildPlan({ results: rows, usage: [], settings: settings({ codec: "prores" }), probe: M1_MAX }))).toHaveLength(1);
  });
});

describe("free names keep the copy's extension (A4)", () => {
  it("\" (2)\" goes before .mp4, .m4v and .mkv as before .mov", () => {
    const rows = [row("1", "/m/x/a.mp4"), row("2", "/m/y/a.mp4"), row("3", "/m/x/b.mkv"), row("4", "/m/y/b.mkv"), row("5", "/m/x/c.m4v"), row("6", "/m/y/c.m4v")];
    const named = uniqueOutputs(buildPlan({ results: rows, usage: [], settings: settings(), probe: M1_MAX }), () => false);
    expect(named.map((p) => p.output)).toEqual([
      "/Volumes/Media/CFR/a CFR 24.mp4", "/Volumes/Media/CFR/a CFR 24 (2).mp4",
      "/Volumes/Media/CFR/b CFR 24.mkv", "/Volumes/Media/CFR/b CFR 24 (2).mkv",
      "/Volumes/Media/CFR/c CFR 24.m4v", "/Volumes/Media/CFR/c CFR 24 (2).m4v",
    ]);
  });
  it("a file already on disk counts, and the count goes on", () => {
    const disk = new Set(["/Volumes/Media/CFR/a CFR 24.mp4", "/Volumes/Media/CFR/a CFR 24 (2).mp4"]);
    const named = uniqueOutputs(buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings(), probe: M1_MAX }), (p) => disk.has(p));
    expect(named[0].output).toBe("/Volumes/Media/CFR/a CFR 24 (3).mp4");
  });
  it("an output with no copy extension still gets a free name (no endless loop)", () => {
    const [p] = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings(), probe: M1_MAX });
    const named = uniqueOutputs([{ ...p, output: "/o/a" }], (x) => x === "/o/a");
    expect(named[0].output).toBe("/o/a (2)");
  });
});

describe("FFmpeg is told the muxer (-f), so it never rests on the name", () => {
  const job = (source: string, codec: "hevc" | "prores", output: string) => ({
    source, output, rate: r24, codec, format: "8bit420" as const, details: md(), hardwareEncoder: codec === "hevc" ? "hevc_videotoolbox" : undefined,
    container: outputContainer(source, codec).muxer,
  });
  it("-f with the container's muxer comes right before the output", () => {
    const cases: Array<[string, "hevc" | "prores", string]> = [
      ["/m/a.mp4", "hevc", "mp4"], ["/m/a.m4v", "hevc", "mp4"], ["/m/a.mkv", "hevc", "matroska"],
      ["/m/a.mov", "hevc", "mov"], ["/m/a.mxf", "hevc", "mov"], ["/m/a.mp4", "prores", "mov"],
    ];
    for (const [src, codec, muxer] of cases) {
      const args = ffmpegArgs(job(src, codec, "/o/a .vfr-fixer-1.partial.mp4"));
      expect(args.slice(-3)).toEqual(["-f", muxer, "/o/a .vfr-fixer-1.partial.mp4"]);
      expect(args.filter((a) => a === "-f")).toHaveLength(1);
    }
  });
});
