import { describe, it, expect } from "vitest";
import { runConformJob, intermediateName, RunDeps } from "./conform-run";
import { privateName } from "../lib/ffmpeg";
import { mediaEncoderPlans, clearQueued } from "./media-encoder";
import { buildRunReport } from "./run-report";
import { summaryText } from "./summary";
import { buildPlan, uniqueOutputs } from "../../shared/conform/plan";
import { M1_MAX } from "../../shared/conform/fixtures";
import type { MediaDetails, ScanResult } from "../../shared/types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "HEVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (id: string, path: string, media = md()): ScanResult => ({ id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "/p/Show.prproj", path, media });
const hevc = { codec: "hevc" as const, destination: "/Volumes/Media/CFR", layout: "flat" as const, includeInUse: true };
const goodOut = md({ frameRateMode: "CFR", frameRate: 30, frameRateMin: null, frameRateMax: null, durationSec: 6.9 });

function fake(over: Partial<RunDeps> = {}) {
  const log: string[] = [];
  const files = new Set<string>(["/p/Show.prproj"]);
  const moved = new Set<string>();
  const onCopy = new Set<string>();
  let record = "";
  const deps: RunDeps = {
    encode: async (_p, out, f) => { f(0.5); files.add(out); log.push("encode " + out); return null; },
    readDetails: async () => goodOut,
    addMetadata: null,
    exists: (p) => files.has(p),
    moveIntoPlace: (a, b) => { if (files.has(b)) return { ok: false, taken: true, error: "taken" }; files.delete(a); files.add(b); log.push(`move ${a} -> ${b}`); return { ok: true }; },
    saveProject: async () => {},
    copyFile: (_a, b) => { files.add(b); },
    saveProjectAs: async (_id, p) => ({ projectId: p, name: "dup" }),
    relink: async (_id, pairs) => { for (const x of pairs) { moved.add(x.from); onCopy.add(x.to); log.push(`relink ${x.from} -> ${x.to}`); } return Object.fromEntries(pairs.map((x) => [x.from, { relinked: 1, failed: 0, errors: [] }])); },
    readSourceItems: async (_id, paths) => Object.fromEntries(paths.map((x) => [x, onCopy.has(x) || (x.startsWith("/m/") && !moved.has(x)) ? ["n1"] : []])),
    readRecord: () => null,
    writeRecord: (_p, t) => { record = t; },
    now: () => new Date("2026-12-16T05:00:00Z"),
    ...over,
  };
  return { deps, log, files, record: () => record };
}

describe("the encoding name keeps the copy's extension (A4)", () => {
  it("\" encoding\" goes before .mp4, .m4v and .mkv, never equal to the output", () => {
    expect(intermediateName("/o/a CFR 30.mp4", () => false)).toBe("/o/a CFR 30 encoding.mp4");
    expect(intermediateName("/o/a CFR 30.m4v", () => false)).toBe("/o/a CFR 30 encoding.m4v");
    expect(intermediateName("/o/a CFR 30.mkv", () => false)).toBe("/o/a CFR 30 encoding.mkv");
    expect(intermediateName("/o/a CFR 30.mov", () => false)).toBe("/o/a CFR 30 encoding.mov");
  });
  it("a taken encoding name is numbered before the extension", () => {
    const taken = new Set(["/o/a CFR 30 encoding.mp4", "/o/a CFR 30 encoding (2).mp4"]);
    expect(intermediateName("/o/a CFR 30.mp4", (p) => taken.has(p))).toBe("/o/a CFR 30 encoding (3).mp4");
  });
});

describe("the partial name keeps the copy's extension last (A4)", () => {
  it("for each of the four containers", () => {
    expect(privateName("/o/a CFR 30.mov", "1-2")).toBe("/o/a CFR 30 .vfr-fixer-1-2.partial.mov");
    expect(privateName("/o/a CFR 30.mp4", "1-2")).toBe("/o/a CFR 30 .vfr-fixer-1-2.partial.mp4");
    expect(privateName("/o/a CFR 30.m4v", "1-2")).toBe("/o/a CFR 30 .vfr-fixer-1-2.partial.m4v");
    expect(privateName("/o/a CFR 30.mkv", "meta-5")).toBe("/o/a CFR 30 .vfr-fixer-meta-5.partial.mkv");
  });
  it("an output with no copy extension ends in .mov, as before", () => {
    expect(privateName("/o/a CFR 30", "1")).toBe("/o/a CFR 30 .vfr-fixer-1.partial.mov");
  });
});

describe("an HEVC run on an .mp4 keeps .mp4 in every name (A2, A4)", () => {
  it("encode, relink and the record use the .mp4 name", async () => {
    const plans = uniqueOutputs(buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: hevc, probe: M1_MAX }), () => false);
    const { deps, log, record } = fake();
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(log).toContain("encode /Volumes/Media/CFR/a CFR 30.mp4");
    expect(log).toContain("relink /m/a.mp4 -> /Volumes/Media/CFR/a CFR 30.mp4");
    expect(JSON.parse(record()).runs[0].relinks.map((r: any) => r.to)).toEqual(["/Volumes/Media/CFR/a CFR 30.mp4"]);
  });
  it("the summary names the .mp4 copy", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: hevc, probe: M1_MAX });
    const { deps } = fake();
    const outcome = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    const report = buildRunReport({
      panelVersion: "0.71.0", projectPath: "/p/Show.prproj", mode: "in-place", outcome, plans,
      rows: [{ id: "1", name: "a.mp4", path: "/m/a.mp4", selected: true, frameRate: "28.5" }],
      startedAt: new Date(2026, 11, 16, 9, 0, 0), endedAt: new Date(2026, 11, 16, 9, 1, 0),
      codec: "hevc", hevcMode: "fast", layout: "flat", folder: "/Volumes/Media/CFR", folders: ["/Volumes/Media/CFR"],
      mayStutter: [], noMetadata: [], sizeOf: () => 1e6,
    });
    expect(report.files[0].output).toBe("/Volumes/Media/CFR/a CFR 30.mp4");
    expect(summaryText(report)).toContain("New file: /Volumes/Media/CFR/a CFR 30.mp4");
  });
});

describe("Media Encoder still makes ProRes 422 .mov (A7)", () => {
  it("an HEVC plan's .mp4 or .mkv name goes to Media Encoder as .mov", () => {
    clearQueued();
    const plans = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mkv"), row("3", "/m/c.mov")], usage: [], settings: hevc, probe: M1_MAX });
    expect(mediaEncoderPlans(plans, () => false, new Set()).send.map((p) => p.output)).toEqual([
      "/Volumes/Media/CFR/a CFR 30.mov", "/Volumes/Media/CFR/b CFR 30.mov", "/Volumes/Media/CFR/c CFR 30.mov",
    ]);
  });
  it("and the free name is worked out on the .mov", () => {
    clearQueued();
    const plans = buildPlan({ results: [row("1", "/m/x/a.mp4"), row("2", "/m/y/a.mov")], usage: [], settings: hevc, probe: M1_MAX });
    expect(mediaEncoderPlans(plans, (p) => p === "/Volumes/Media/CFR/a CFR 30.mov", new Set()).send.map((p) => p.output)).toEqual([
      "/Volumes/Media/CFR/a CFR 30 (2).mov", "/Volumes/Media/CFR/a CFR 30 (3).mov",
    ]);
  });
});

describe("the iPhone metadata step runs only for a .mov copy (A6)", () => {
  const phone = (id: string, path: string) => row(id, path, md({ timedMetadataTracks: 6 }));
  it("an .mp4, .m4v or .mkv HEVC copy skips vfr-addmeta; a .mov copy goes through it", async () => {
    const plans = uniqueOutputs(buildPlan({ results: [phone("1", "/m/a.mp4"), phone("2", "/m/b.m4v"), phone("3", "/m/c.mkv"), phone("4", "/m/IMG_1.MOV")], usage: [], settings: hevc, probe: M1_MAX }), () => false);
    const calls: string[] = [];
    const { deps, log } = fake({ addMetadata: async (e, s) => { calls.push(`${s}|${e}`); return null; } });
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(calls).toEqual(["/m/IMG_1.MOV|/Volumes/Media/CFR/IMG_1 CFR 30 encoding.mov"]);
    expect(log).toContain("encode /Volumes/Media/CFR/a CFR 30.mp4");
    expect(log).toContain("encode /Volumes/Media/CFR/b CFR 30.m4v");
    expect(log).toContain("encode /Volumes/Media/CFR/c CFR 30.mkv");
  });
  it("a ProRes copy of an .mp4 is a .mov and goes through it", async () => {
    const plans = uniqueOutputs(buildPlan({ results: [phone("1", "/m/a.mp4")], usage: [], settings: { ...hevc, codec: "prores" }, probe: M1_MAX }), () => false);
    const calls: string[] = [];
    // ProRes 422 reads back as 10-bit 4:2:2.
    const { deps } = fake({ readDetails: async () => ({ ...goodOut, bitDepth: 10, chroma: "4:2:2" }), addMetadata: async (e, s) => { calls.push(`${s}|${e}`); return null; } });
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(calls).toEqual(["/m/a.mp4|/Volumes/Media/CFR/a CFR 30 encoding.mov"]);
  });
});
