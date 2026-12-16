import { describe, it, expect } from "vitest";
import { runConformJob, runPutBack, RunDeps, FileStatus, AFTER_RELINK_TIMEOUT_MS } from "./conform-run";
import { finishedSources } from "../../shared/conform/finished";
import { projectMode } from "../../shared/conform/project";
import { buildPlan } from "../../shared/conform/plan";
import { M1_MAX } from "../../shared/conform/fixtures";
import type { MediaDetails, ScanResult } from "../../shared/types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (id: string, path: string, media = md()): ScanResult => ({ id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "/p/Show.prproj", path, media });
const goodOut = md({ frameRateMode: "CFR", frameRate: 30, frameRateMin: null, frameRateMax: null, durationSec: 6.9, bitDepth: 10, chroma: "4:2:2", format: "ProRes" });
// What MediaInfo reads from a good metadata output of a source that has 2 timed metadata tracks.
const goodMeta = { ...goodOut, timedMetadataTracks: 2 };

function fake(over: Partial<RunDeps> = {}) {
  const log: string[] = [];
  const files = new Set<string>(["/p/Show.prproj"]);
  // What the project holds: each source is used by two clips until a relink moves them to the copy.
  const onCopy = new Set<string>();
  const moved = new Set<string>();
  const world = { onCopy, moved, refuse: new Set<string>(), unreachable: false, asked: [] as Array<{ paths: string[]; timeout?: number }> };
  const deps: RunDeps = {
    encode: async (_p, out, f) => { f(0.5); files.add(out); log.push("encode " + out); return null; },
    readDetails: async () => goodOut,
    addMetadata: null,
    exists: (p) => files.has(p),
    moveIntoPlace: (a, b) => { if (files.has(b)) return { ok: false, taken: true, error: "taken" }; files.delete(a); files.add(b); return { ok: true }; },
    saveProject: async (id) => { log.push("save " + id); },
    copyFile: (a, b) => { files.add(b); log.push(`copy ${a} -> ${b}`); },
    saveProjectAs: async (_id, p) => { log.push("saveAs " + p); return { projectId: p, name: "dup" }; },
    relink: async (id, pairs) => { log.push(`relink ${id} ${pairs.length}`); for (const x of pairs) if (!world.refuse.has(x.from)) { moved.add(x.from); onCopy.add(x.to); } return Object.fromEntries(pairs.map((x) => [x.from, world.refuse.has(x.from) ? { relinked: 0, failed: 1, errors: ["no"] } : { relinked: 2, failed: 0, errors: [] }])); },
    readSourceItems: async (_id, paths, t) => { world.asked.push({ paths, timeout: t }); if (world.unreachable) throw new Error("no answer"); return Object.fromEntries(paths.map((x) => [x, onCopy.has(x) || (x.startsWith("/m/") && !moved.has(x)) ? ["n1", "n2"] : []])); },
    readRecord: () => null,
    writeRecord: (p) => log.push("record " + p),
    now: () => new Date("2026-11-30T05:00:00Z"),
    ...over,
  };
  return { deps, log, files, world };
}
const settings = { codec: "prores" as const, destination: "/Volumes/Media/CFR", layout: "flat" as const, includeInUse: true };

describe("a conform run", () => {
  it("a row's percent never goes down, whatever the encoder reports", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const seen: number[] = [];
    const { deps, files } = fake({ encode: async (_p, out, f) => { for (const x of [0.2, 0.99, 0.79, 0.95, 0.93, 0.97]) f(x); files.add(out); return null; } });
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => {
      if (s[0].state === "converting") seen.push(s[0].fraction);
    });
    expect(seen.filter((x, i) => i === 0 || x !== seen[i - 1])).toEqual([0, 0.2, 0.99]);
  });
  it("in place: encode, check, save, backup copy, relink, save, record", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake();
    let last: FileStatus[] = [];
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(log).toEqual([
      "encode /Volumes/Media/CFR/a CFR 30.mov",
      "save /p/Show.prproj",
      "copy /p/Show.prproj -> /p/Show_link to original VFR.prproj",
      "relink /p/Show.prproj 1",
      "record /p/Show VFR Fixer relinks.json",
      "save /p/Show.prproj",
    ]);
    expect(last[0].state).toBe("relinked");
    expect(last[0].detail).toBe("2 clips relinked.");
    expect(out.backup).toBe("/p/Show_link to original VFR.prproj");
  });
  it("duplicate: the copy gets the relink and the original is never saved", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake();
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    expect(log).toContain("saveAs /p/Show_linked to CFR media.prproj");
    expect(log).toContain("relink /p/Show_linked to CFR media.prproj 1");
    expect(log).not.toContain("save /p/Show.prproj");
    expect(out.relinkedProjectPath).toBe("/p/Show_linked to CFR media.prproj");
  });
  it("duplicate: a Save As that leaves the project where it was stops before any relink", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake({ saveProjectAs: async () => ({ projectId: "/p/Show.prproj", name: "Show" }) });
    await expect(runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {})).rejects.toThrow(/couldn't save the copy/);
    expect(log.some((l) => l.indexOf("relink") === 0 || l.indexOf("save /") === 0 || l.indexOf("record") === 0)).toBe(false);
  });
  it("a file whose relink found no clips is not recorded, so the earlier copy stays the one to put back", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
    let written = "";
    const { deps, world } = fake({ writeRecord: (_p, t) => (written = t) });
    world.refuse.add("/m/a.mp4");
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(JSON.parse(written).runs[0].relinks.map((r: any) => r.from)).toEqual(["/m/b.mp4"]);
  });
  it("when nothing relinked, no record is written", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log, world } = fake();
    world.refuse.add("/m/a.mp4");
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(log.some((l) => l.indexOf("record") === 0)).toBe(false);
    expect(out.record).toBeNull();
  });
  it("a copy whose relink never ran (no record beside it) is not taken for the CFR copy: it gets a copy of its own", async () => {
    const path = "/p/Show_linked to CFR media 3.prproj";
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake();
    await runConformJob({ plans, projectId: path, projectPath: path, mode: projectMode(false, path, () => false) }, deps, () => {});
    expect(log.some((l) => l.indexOf("saveAs") === 0)).toBe(true);
  });
  it("a project that is already the CFR copy is relinked in place after a backup, with no copy of the copy", async () => {
    const path = "/p/Show_linked to CFR media.prproj";
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake();
    const recorded = (f: string) => f === "/p/Show_linked to CFR media VFR Fixer relinks.json";
    const out = await runConformJob({ plans, projectId: path, projectPath: path, mode: projectMode(false, path, recorded) }, deps, () => {});
    expect(log).toContain(`copy ${path} -> /p/Show_linked to CFR media_link to original VFR.prproj`);
    expect(log.some((l) => l.indexOf("saveAs") === 0)).toBe(false);
    expect(out.relinkedProjectPath).toBe(path);
  });
  it("a file that fails the check stays on its original, and nothing is touched when none passed", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake({ readDetails: async () => ({ ...goodOut, bitDepth: 8, chroma: "4:2:0" }) });
    let last: FileStatus[] = [];
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(last[0].state).toBe("failed");
    expect(last[0].detail).toMatch(/8-bit 4:2:0/);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
    expect(out.relinkedProjectId).toBeNull();
  });
  it("iPhone clips go through the metadata step on the Mac", async () => {
    const plans = buildPlan({ results: [row("1", "/m/IMG_2079.MOV", md({ timedMetadataTracks: 6 }))], usage: [], settings, probe: M1_MAX });
    const calls: string[] = [];
    const { deps } = fake({ addMetadata: async (e, s, f) => { calls.push(`${e}|${s}|${f}`); return null; } });
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    // The step writes to a private file, never to the output name.
    const stamp = new Date("2026-11-30T05:00:00Z").getTime();
    expect(calls).toEqual([`/Volumes/Media/CFR/IMG_2079 CFR 30 encoding.mov|/m/IMG_2079.MOV|/Volumes/Media/CFR/IMG_2079 CFR 30 .vfr-fixer-meta-${stamp}.partial.mov`]);
  });
  it("skipped files stay skipped", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [{ nodeId: "1", trackItems: 1, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false }], settings: { ...settings, includeInUse: false }, probe: M1_MAX });
    const { deps, log } = fake();
    let last: FileStatus[] = [];
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(last[0].state).toBe("skipped");
    expect(log).toEqual([]);
  });
});

describe("a failed project save", () => {
  it("in place: nothing is copied or relinked", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake({ saveProject: async () => { throw new Error("Premiere could not save the project: Premiere couldn't save the project."); } });
    await expect(runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {})).rejects.toThrow("couldn't save");
    expect(log.some((l) => l.startsWith("copy") || l.startsWith("relink") || l.startsWith("record"))).toBe(false);
  });
  it("the final save failing still records the relinks, then reports the error", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    let saves = 0;
    const { deps, log } = fake({ saveProject: async () => { if (++saves === 2) throw new Error("no save"); } });
    await expect(runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {})).rejects.toThrow("no save");
    expect(log.some((l) => l.startsWith("record"))).toBe(true);
  });
});

describe("duplicate mode keeps the source project's relink history", () => {
  const source = JSON.stringify({ version: 1, project: "/p/Show.prproj", original: "/p/Show.prproj", runs: [{ made: "2026-11-29T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/old.mp4", to: "/c/old.mov", clips: ["9"] }] }], putBack: [{ made: "2026-11-29T06:00:00Z", files: 1, restored: ["/m/x.mp4"] }] });
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  it("seeds the copy's record from the source record, then appends the new run", async () => {
    const writes: Record<string, string> = {};
    const { deps } = fake({
      readRecord: (p) => (p === "/p/Show VFR Fixer relinks.json" ? source : null),
      writeRecord: (p, t) => { writes[p] = t; },
    });
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    const out = JSON.parse(writes["/p/Show_linked to CFR media VFR Fixer relinks.json"]);
    expect(out.project).toBe("/p/Show_linked to CFR media.prproj");
    expect(out.runs).toHaveLength(2);
    expect(out.runs[0].relinks[0].from).toBe("/m/old.mp4");
    expect(out.runs[1].relinks[0].from).toBe("/m/a.mp4");
    expect(out.putBack).toEqual([{ made: "2026-11-29T06:00:00Z", files: 1, restored: ["/m/x.mp4"] }]);
  });
  it("does not touch the source's record", async () => {
    const written: string[] = [];
    const { deps } = fake({ readRecord: () => source, writeRecord: (p) => { written.push(p); } });
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    expect(written).not.toContain("/p/Show VFR Fixer relinks.json");
  });
});

describe("duplicate mode with a stale sidecar at the new project's path", () => {
  const source = JSON.stringify({ version: 1, project: "/p/Show.prproj", original: "/p/Show.prproj", runs: [{ made: "2026-11-29T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/old.mp4", to: "/c/old.mov", clips: ["9"] }] }], putBack: [] });
  const stale = JSON.stringify({ version: 1, project: "/p/Gone.prproj", original: "/p/Gone.prproj", runs: [{ made: "2026-01-01T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/stale.mp4", to: "/c/stale.mov", clips: ["7"] }] }], putBack: [] });
  it("ignores it and seeds from the source project's record", async () => {
    const writes: Record<string, string> = {};
    const { deps } = fake({
      readRecord: (p) => (p === "/p/Show VFR Fixer relinks.json" ? source : p === "/p/Show_linked to CFR media VFR Fixer relinks.json" ? stale : null),
      writeRecord: (p, t) => { writes[p] = t; },
    });
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    const out = JSON.parse(writes["/p/Show_linked to CFR media VFR Fixer relinks.json"]);
    expect(out.runs.map((r: any) => r.relinks[0].from)).toEqual(["/m/old.mp4", "/m/a.mp4"]);
  });
});

describe("a source's sound must come through", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  it("fails a file whose output has fewer audio streams (ffmpeg count), leaving it on the original", async () => {
    const { deps, log } = fake({ audioCount: async (p) => (p === "/m/a.mp4" ? 2 : 1) });
    const out = await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("the sound did not come through: it has 1 audio track and the original has 2");
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
  it("passes when the counts match", async () => {
    const { deps } = fake({ audioCount: async () => 1 });
    const out = await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("relinked");
  });
});

describe("clips put in a sequence during the run", () => {
  const two = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings: { ...settings, includeInUse: false }, probe: M1_MAX });
  const used = (nodeId: string) => ({ nodeId, trackItems: 1, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false });
  it("drops the now-used file from the relink, keeps its new file and says so", async () => {
    const { deps, log, files } = fake({ readUsage: async () => [used("1")] });
    let last: FileStatus[] = [];
    await runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: false }, deps, (s) => (last = s));
    expect(log).toContain("relink /p/Show.prproj 1");
    expect(last[0].state).toBe("converted");
    expect(last[0].detail).toMatch(/^Now used in a sequence, so it was left on the original\./);
    expect(files.has("/Volumes/Media/CFR/a CFR 30.mov")).toBe(true);
    expect(last[1].state).toBe("relinked");
  });
  it("changes nothing in the project when every file is now used", async () => {
    const { deps, log } = fake({ readUsage: async () => [used("1"), used("2")] });
    await runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: false }, deps, () => {});
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
  it("does not look again when clips in use are included", async () => {
    let called = false;
    const { deps } = fake({ readUsage: async () => { called = true; return [used("1")]; } });
    await runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: true }, deps, () => {});
    expect(called).toBe(false);
  });
  it("a failed usage read stops before any project change", async () => {
    const { deps, log } = fake({ readUsage: async () => { throw new Error("no answer"); } });
    await expect(runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: false }, deps, () => {})).rejects.toThrow("no answer");
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
});

describe("a second instance of a source put in a sequence during the run", () => {
  const one = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: { ...settings, includeInUse: false }, probe: M1_MAX });
  const usedItem = (nodeId: string) => ({ nodeId, trackItems: 1, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false });
  const idle = (nodeId: string) => ({ nodeId, trackItems: 0, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false });
  it("leaves the source on the original when an item that was not in the scan is now used", async () => {
    let asked: string[] = [];
    const { deps, log } = fake({
      readSourceItems: async () => ({ "/m/a.mp4": ["1", "99"] }),
      readUsage: async (_p, ids) => { asked = ids; return [idle("1"), usedItem("99")]; },
    });
    let last: FileStatus[] = [];
    await runConformJob({ plans: one(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: false }, deps, (s) => (last = s));
    expect(asked.sort()).toEqual(["1", "99"]);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
    expect(last[0].detail).toMatch(/^Now used in a sequence/);
  });
  it("relinks when no item on the path is used", async () => {
    const { deps, log } = fake({ readSourceItems: async () => ({ "/m/a.mp4": ["1", "99"] }), readUsage: async () => [idle("1"), idle("99")] });
    await runConformJob({ plans: one(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: false }, deps, () => {});
    expect(log).toContain("relink /p/Show.prproj 1");
  });
  it("a failed read of the items stops before any project change", async () => {
    const { deps, log } = fake({ readSourceItems: async () => { throw new Error("no items"); }, readUsage: async () => [] });
    await expect(runConformJob({ plans: one(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: false }, deps, () => {})).rejects.toThrow("no items");
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
});

describe("Stop", () => {
  const two = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
  it("clicked during the last file makes no project change, keeps the files and reports stopped", async () => {
    let stop = false;
    const { deps, log, files } = fake({ encode: async (_p, out, f) => { f(1); files.add(out); log.push("encode " + out); if (out.includes("b CFR")) stop = true; return null; } });
    let last: FileStatus[] = [];
    const out = await runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s), () => stop);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
    expect(out.stopped).toBe(true);
    expect(files.has("/Volumes/Media/CFR/b CFR 30.mov")).toBe(true);
    expect(last.map((s) => s.state)).toEqual(["converted", "converted"]);
    expect(last[0].detail).toMatch(/^Stopped/);
  });
  it("does not relink a file whose metadata step was running when Stop was clicked", async () => {
    let stop = false;
    const rows = [row("1", "/m/a.mp4", md({ timedMetadataTracks: 2 }))];
    const plans = buildPlan({ results: rows, usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake({ addMetadata: async () => { stop = true; return null; } });
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {}, () => stop);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
    expect(out.stopped).toBe(true);
  });
  it("is not reported as stopped when it was never clicked", async () => {
    const { deps } = fake();
    const out = await runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.stopped).toBe(false);
  });
});

describe("the intermediate file of the metadata path", () => {
  const meta = () => buildPlan({ results: [row("1", "/m/a.mp4", md({ timedMetadataTracks: 2 }))], usage: [], settings, probe: M1_MAX });
  const bad = md({ frameRateMode: "VFR" });
  const final = "/Volumes/Media/CFR/a CFR 30.mov";
  const encoded = "/Volumes/Media/CFR/a CFR 30 encoding.mov";
  it("takes a free name when the first one is left over from an earlier run", async () => {
    const { deps, files } = fake({ addMetadata: async () => null });
    files.add("/Volumes/Media/CFR/a CFR 30 encoding.mov");
    const names: string[] = [];
    const orig = deps.encode;
    deps.encode = async (p, out, f) => { names.push(out); return orig(p, out, f); };
    await runConformJob({ plans: meta(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(names).toEqual(["/Volumes/Media/CFR/a CFR 30 encoding (2).mov"]);
  });
  it("is kept when the first check fails and it is the only encoded copy, and the message names it", async () => {
    const removed: string[] = [];
    const { deps, files } = fake({ addMetadata: async () => null, readDetails: async () => bad, remove: (p) => { removed.push(p); files.delete(p); } });
    const out = await runConformJob({ plans: meta(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(removed).toEqual([]);
    expect(files.has(encoded)).toBe(true);
    expect(out.statuses[0].detail).toContain(`kept for a look at ${encoded}`);
  });
  it("a finished metadata file that fails its check is removed, and the checked conform is kept and relinked", async () => {
    let reads = 0;
    let made = "";
    const removed: string[] = [];
    const { deps, files } = fake({
      addMetadata: async (_e, _s, f) => { made = f; files.add(f); return null; },
      readDetails: async () => (++reads === 1 ? goodOut : bad),
      remove: (p) => { removed.push(p); files.delete(p); },
    });
    const out = await runConformJob({ plans: meta(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("relinked");
    expect(removed).toEqual([made]);
    expect(files.has(made)).toBe(false);
    expect(files.has(final)).toBe(true);
    expect(files.has(encoded)).toBe(false);
    expect(out.statuses[0].detail).toContain("The iPhone metadata tracks couldn't be added (the file it made didn't pass the check");
  });
  it("the verified conform is still on disk while the metadata file is checked, and goes only after it passes", async () => {
    let encodedWhenChecked: boolean | null = null;
    let reads = 0;
    let made = "";
    const removed: string[] = [];
    const { deps, files } = fake({
      addMetadata: async (_e, _s, f) => { made = f; files.add(f); return null; },
      readDetails: async () => { if (++reads === 2) encodedWhenChecked = files.has(encoded); return goodMeta; },
      remove: (p) => { removed.push(p); files.delete(p); },
    });
    await runConformJob({ plans: meta(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(encodedWhenChecked).toBe(true);
    expect(removed).toEqual([encoded]);
    expect(files.has(final)).toBe(true);
  });
  it("without the metadata path, the message names the output", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps } = fake({ readDetails: async () => bad });
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].detail).toContain(`kept for a look at ${final}`);
  });
});

describe("a relink call that times out or is refused", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
  const A = "/Volumes/Media/CFR/a CFR 30.mov";
  const B = "/Volumes/Media/CFR/b CFR 30.mov";
  type World = ReturnType<typeof fake>["world"];
  /** A relink that moves only the listed originals in the project, then fails the way a timeout does. */
  const timeoutAfterMoving = (w: World, only: string[], log?: string[], unreachableAfter = false): RunDeps["relink"] => async (id, pairs) => {
    if (log) log.push(`relink ${id} ${pairs.length}`);
    for (const x of pairs) if (only.indexOf(x.from) >= 0) { w.moved.add(x.from); w.onCopy.add(x.to); }
    if (unreachableAfter) w.unreachable = true;
    throw new Error("Premiere could not relink the clips: ExtendScript call timed out after 600000ms");
  };
  it("asks what points at each file, records those, saves, then reports the error", async () => {
    let written = "";
    const { deps, log, world } = fake({ writeRecord: (_p, t) => { written = t; log.push("record"); } });
    deps.relink = timeoutAfterMoving(world, ["/m/a.mp4"], log);
    let last: FileStatus[] = [];
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s)))
      .rejects.toThrow(/Some or all clips may be relinked.*1 file was found relinked and recorded, so Put Back works/);
    expect(world.asked[world.asked.length - 1]).toEqual({ paths: ["/m/a.mp4", A, "/m/b.mp4", B], timeout: AFTER_RELINK_TIMEOUT_MS });
    expect(AFTER_RELINK_TIMEOUT_MS).toBeGreaterThanOrEqual(600000);
    const relinkAt = log.indexOf("relink /p/Show.prproj 2");
    const saveAt = log.indexOf("save /p/Show.prproj", relinkAt);
    expect(relinkAt).toBeGreaterThan(0);
    expect(saveAt).toBeGreaterThan(relinkAt);
    expect(log.indexOf("record")).toBeLessThan(saveAt);
    expect(log.indexOf("record")).toBeGreaterThan(relinkAt);
    expect(JSON.parse(written).runs[0].relinks.map((r: any) => r.from)).toEqual(["/m/a.mp4"]);
    expect(last.map((s) => s.state)).toEqual(["relinked", "failed"]);
  });
  it("does not save when the record of the relinks can't be written, and says so", async () => {
    const { deps, log } = fake({ writeRecord: () => { throw new Error("disk full"); } });
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    await expect(runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {}))
      .rejects.toThrow(/relinked in the open project, but the project was not saved.*record of the relinks couldn't be written \(disk full\)/);
    const relinkAt = log.indexOf("relink /p/Show.prproj 1");
    expect(relinkAt).toBeGreaterThan(0);
    expect(log.slice(relinkAt).some((l) => l.startsWith("save"))).toBe(false);
  });
  it("a rejection with the follow-up also failing does not save, and records the pairs as unconfirmed", async () => {
    let written = "";
    const { deps, log, world } = fake({ writeRecord: (_p, t) => { written = t; log.push("record"); } });
    deps.relink = timeoutAfterMoving(world, [], undefined, true);
    let last: FileStatus[] = [];
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s)))
      .rejects.toThrow(/Premiere didn't answer.*The project was not saved\. Check the clips in the project\. If they use the new files, save the project; if not, close it without saving/);
    expect(log.filter((l) => l.startsWith("save")).length).toBe(1); // the one before the relink
    const rec = JSON.parse(written);
    expect(rec.runs[0].relinks.map((r: any) => [r.from, r.to, r.unconfirmed])).toEqual([
      ["/m/a.mp4", A, true],
      ["/m/b.mp4", B, true],
    ]);
    expect(last.every((s) => s.state === "failed")).toBe(true);
  });
  it("the unconfirmed pairs are what Put Back restores from project state", async () => {
    let written = "";
    const { deps, world } = fake({ writeRecord: (_p, t) => { written = t; } });
    deps.relink = timeoutAfterMoving(world, [], undefined, true);
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {}).catch(() => {});
    // Premiere had in fact relinked a.mp4 only.
    const state: Record<string, string> = { "1": A, "2": "/m/b.mp4" };
    const r = await runPutBack("/p/Show.prproj", "/p/Show.prproj", {
      readRecord: () => written,
      writeRecord: (_p, t) => { written = t; },
      exists: () => true,
      relink: async (_id, pairs) => Object.fromEntries(pairs.map((p) => { let n = 0; for (const k of Object.keys(state)) if (state[k] === p.from) { state[k] = p.to; n++; } return [p.from, { relinked: n, failed: 0, errors: [] }]; })),
      readSourceItems: async (_id, paths) => Object.fromEntries(paths.map((x) => [x, Object.keys(state).filter((k) => state[k] === x)])),
      saveProject: async () => {},
      now: () => new Date("2026-11-30T07:00:00Z"),
    });
    expect(state).toEqual({ "1": "/m/a.mp4", "2": "/m/b.mp4" });
    expect(r.isError).toBe(false);
    expect(JSON.parse(written).putBack[0].restored.sort()).toEqual(["/m/a.mp4", "/m/b.mp4"]);
  });
  it("a record that can't be written is named in the message when the read-back failed", async () => {
    const { deps, world } = fake({ writeRecord: () => { throw new Error("disk full"); } });
    deps.relink = timeoutAfterMoving(world, [], undefined, true);
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {}))
      .rejects.toThrow(/record of the relinks couldn't be written either \(disk full\)/);
  });
  it("uses the duplicate project for the follow-up", async () => {
    let seen = "";
    const { deps, world } = fake();
    const inner = deps.readSourceItems!;
    deps.readSourceItems = async (id, paths, t) => { seen = id; return inner(id, paths, t); };
    deps.relink = timeoutAfterMoving(world, []);
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {})).rejects.toThrow();
    expect(seen).toBe("/p/Show_linked to CFR media.prproj");
  });
  it("a failed save after a relink timeout is named in the same message", async () => {
    let saves = 0;
    const { deps, world } = fake({ saveProject: async () => { if (++saves === 2) throw new Error("no save"); } });
    deps.relink = timeoutAfterMoving(world, ["/m/a.mp4"]);
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {})).rejects.toThrow(/no save/);
  });
});

describe("the relink outcome is read from the project, not from Premiere's return value", () => {
  const two = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
  const B = "/Volumes/Media/CFR/b CFR 30.mov";
  it("a relink that reports failure but changed the path is saved and recorded", async () => {
    let written = "";
    const { deps, log } = fake({ writeRecord: (_p, t) => { written = t; } });
    // Premiere moved the clips of both files, but the call says b's failed.
    const inner = deps.relink;
    deps.relink = async (id, pairs) => {
      const r = await inner(id, pairs);
      r["/m/b.mp4"] = { relinked: 0, failed: 2, errors: ["b: the relink didn't take."] };
      return r;
    };
    let last: FileStatus[] = [];
    await runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(last.map((s) => s.state)).toEqual(["relinked", "relinked"]);
    expect(last[1].detail).toBe("2 clips relinked.");
    expect(JSON.parse(written).runs[0].relinks.map((r: any) => r.to)).toContain(B);
    expect(log.filter((l) => l === "save /p/Show.prproj").length).toBe(2);
  });
  it("a relink that reports success but changed nothing is failed and not recorded", async () => {
    const { deps, log } = fake();
    deps.readSourceItems = async (_id, paths) => Object.fromEntries(paths.map((x) => [x, x.startsWith("/m/") ? ["1"] : []]));
    let last: FileStatus[] = [];
    const out = await runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(last.map((s) => s.state)).toEqual(["failed", "failed"]);
    expect(out.record).toBeNull();
    expect(log.some((l) => l.startsWith("record"))).toBe(false);
  });
  it("a relink that returns normally but can't be read back is not saved, and the pairs are recorded as unconfirmed", async () => {
    let written = "";
    const { deps, log, world } = fake({ writeRecord: (_p, t) => { written = t; } });
    const inner = deps.relink;
    deps.relink = async (id, pairs) => { const r = await inner(id, pairs); world.unreachable = true; return r; };
    await expect(runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {}))
      .rejects.toThrow(/The project was not saved/);
    expect(log.filter((l) => l.startsWith("save")).length).toBe(1);
    expect(JSON.parse(written).runs[0].relinks.every((r: any) => r.unconfirmed === true)).toBe(true);
  });
  it("a failed look at the new files before the relink confirms nothing, saves nothing and records the pairs as unconfirmed", async () => {
    // An offline item already sits at the new file's name. Without the look before the relink, it would count as moved by this run.
    let written = "";
    const { deps, log, world } = fake({ writeRecord: (_p, t) => { written = t; log.push("record"); } });
    const inner = deps.readSourceItems!;
    deps.readSourceItems = async (id, paths, t) => {
      if (!log.some((l) => l.startsWith("relink")) && paths.some((x) => x.startsWith("/Volumes/"))) throw new Error("no answer");
      return inner(id, paths, t);
    };
    world.onCopy.add("/Volumes/Media/CFR/a CFR 30.mov");
    let last: FileStatus[] = [];
    await expect(runConformJob({ plans: two(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s)))
      .rejects.toThrow(/The project was not saved/);
    expect(log.filter((l) => l.startsWith("save")).length).toBe(1); // the one before the relink only
    expect(JSON.parse(written).runs[0].relinks.every((r: any) => r.unconfirmed === true)).toBe(true);
    expect(last.every((s) => s.state === "failed")).toBe(true);
  });
  it("counts clips still on the original as not relinked", async () => {
    const one = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps } = fake();
    let asked = 0;
    // Three looks: before the encode, at the new file just before the relink (nothing there), and after the relink,
    // which finds 2 clips on the copy and 1 on the original.
    deps.readSourceItems = async (_id, paths) => {
      const n = asked++;
      if (n === 0) return Object.fromEntries(paths.map((x) => [x, ["1"]]));
      if (n === 1) return Object.fromEntries(paths.map((x) => [x, []]));
      return Object.fromEntries(paths.map((x) => [x, x.startsWith("/m/") ? ["3"] : ["1", "2"]]));
    };
    const out = await runConformJob({ plans: one, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].detail).toMatch(/^2 clips relinked, 1 couldn't be/);
  });
});

describe("a file no clip uses any more", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
  it("is skipped before encoding, with the reason", async () => {
    const { deps, log } = fake();
    const inner = deps.readSourceItems!;
    let first = true;
    deps.readSourceItems = async (id, paths, t) => { if (first) { first = false; return { "/m/a.mp4": [], "/m/b.mp4": ["2"] }; } return inner(id, paths, t); };
    let last: FileStatus[] = [];
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: true }, deps, (s) => (last = s));
    expect(last[0]).toMatchObject({ state: "skipped", detail: "No clip in the project uses this file any more." });
    expect(log.filter((l) => l.startsWith("encode"))).toEqual(["encode /Volumes/Media/CFR/b CFR 30.mov"]);
    expect(last[1].state).toBe("relinked");
  });
  it("encodes nothing and changes nothing when no file is used", async () => {
    const { deps, log } = fake({ readSourceItems: async () => ({ "/m/a.mp4": [], "/m/b.mp4": [] }) });
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: true }, deps, () => {});
    expect(log).toEqual([]);
  });
  it("encodes as planned when the look fails", async () => {
    const { deps, log } = fake({ readSourceItems: async () => { throw new Error("busy"); } });
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", includeInUse: true }, deps, () => {}).catch(() => {});
    expect(log.filter((l) => l.startsWith("encode")).length).toBe(2);
  });
});

describe("a metadata step that fails", () => {
  const meta = () => buildPlan({ results: [row("1", "/m/a.mp4", md({ timedMetadataTracks: 2 }))], usage: [], settings, probe: M1_MAX });
  const final = "/Volumes/Media/CFR/a CFR 30.mov";
  const encoded = "/Volumes/Media/CFR/a CFR 30 encoding.mov";
  it("removes only its private file and relinks the checked intermediate under the final name", async () => {
    const removed: string[] = [];
    const moved: string[] = [];
    let priv = "";
    const { deps, files } = fake({
      addMetadata: async (_e, _s, f) => { priv = f; files.add(f); return "AVAssetWriter failed"; },
      remove: (p) => { removed.push(p); files.delete(p); },
    });
    const move = deps.moveIntoPlace;
    deps.moveIntoPlace = (a, b) => { moved.push(`${a} -> ${b}`); return move(a, b); };
    const out = await runConformJob({ plans: meta(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(priv).not.toBe(final);
    expect(removed).toEqual([priv]);
    expect(moved).toEqual([`${encoded} -> ${final}`]);
    expect(files.has(final)).toBe(true);
    expect(files.has(encoded)).toBe(false);
    expect(out.statuses[0].state).toBe("relinked");
    // The relink count doesn't hide that the metadata tracks are missing.
    expect(out.statuses[0].detail).toContain("2 clips relinked.");
    expect(out.statuses[0].detail).toContain("The iPhone metadata tracks couldn't be added (AVAssetWriter failed)");
  });
  it("never removes, moves or replaces another writer's file at the output name", async () => {
    const removed: string[] = [];
    const { deps, files } = fake({
      // Media Encoder (or a second panel) put a file at the output while the step ran.
      addMetadata: async (_e, _s, f) => { files.add(f); files.add(final); return "AVAssetWriter failed"; },
      remove: (p) => { removed.push(p); files.delete(p); },
    });
    const out = await runConformJob({ plans: meta(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(removed).not.toContain(final);
    expect(files.has(final)).toBe(true);
    expect(files.has(encoded)).toBe(true);
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain(`Another file appeared at ${final}`);
    expect(out.statuses[0].detail).toContain(`kept as ${encoded}`);
  });
  it("a successful step whose output name was taken meanwhile keeps its private file and replaces nothing", async () => {
    let priv = "";
    const { deps, files } = fake({ readDetails: async () => goodMeta, addMetadata: async (_e, _s, f) => { priv = f; files.add(f); files.delete(encoded); files.add(final); return null; } });
    const out = await runConformJob({ plans: meta(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(files.has(final)).toBe(true);
    expect(files.has(priv)).toBe(true);
    expect(out.statuses[0].detail).toContain(`kept as ${priv}`);
  });
});

describe("Stop once the project is changing", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  it("tells the panel right before the first project change", async () => {
    const { deps, log } = fake();
    deps.onProjectChange = () => log.push("project change");
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(log.slice(0, 3)).toEqual(["encode /Volumes/Media/CFR/a CFR 30.mov", "project change", "save /p/Show.prproj"]);
  });
  it("a click during the save is reported as too late, not as a normal finish", async () => {
    let stop = false;
    const { deps } = fake({ saveProject: async () => { stop = true; } });
    const out = await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {}, () => stop);
    expect(out.stopped).toBe(false);
    expect(out.stopTooLate).toBe(true);
    expect(out.statuses[0].state).toBe("relinked");
  });
  it("is not reported when Stop wasn't clicked", async () => {
    const { deps } = fake();
    const out = await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.stopTooLate).toBe(false);
  });
});

describe("a damaged record next to the project", () => {
  const rec = "/p/Show VFR Fixer relinks.json";
  const aside = "/p/Show VFR Fixer relinks damaged 2026-11-30T05-00-00Z.json";
  const one = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  const asDamaged = (p: string) => (p === rec ? "{not json" : null);
  it("is copied aside, and the damaged file itself is only replaced by the write", async () => {
    const order: string[] = [];
    const { deps, files } = fake({
      readRecord: asDamaged,
      copyFile: (a, b) => { order.push(`copy ${a} -> ${b}`); },
      writeRecord: (p) => { order.push("write " + p); },
    });
    files.add(rec);
    await runConformJob({ plans: one(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(order).toEqual([`copy /p/Show.prproj -> /p/Show_link to original VFR.prproj`, `copy ${rec} -> ${aside}`, "write " + rec]);
    // Nothing moved or deleted the canonical file before the write.
    expect(files.has(rec)).toBe(true);
  });
  it("a failed write leaves the damaged file where it was, and the message says the record couldn't be written", async () => {
    const copies: string[] = [];
    const { deps, files } = fake({
      readRecord: asDamaged,
      copyFile: (a, b) => { copies.push(b); files.add(b); },
      writeRecord: () => { throw new Error("disk full"); },
      remove: (p) => { files.delete(p); },
    });
    files.add(rec);
    await expect(runConformJob({ plans: one(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {})).rejects.toThrow(/record of the relinks couldn't be written \(disk full\)/);
    expect(files.has(rec)).toBe(true);
    expect(copies).toContain(aside);
  });
  it("is not written over when a copy can't be made", async () => {
    let wrote = false;
    const { deps } = fake({
      readRecord: asDamaged,
      copyFile: (a) => { if (a === rec) throw new Error("locked"); },
      writeRecord: () => { wrote = true; },
    });
    await expect(runConformJob({ plans: one(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {})).rejects.toThrow(/couldn't be copied aside \(locked\)/);
    expect(wrote).toBe(false);
  });
  it("a clean record is not copied", async () => {
    const copied: string[] = [];
    const { deps } = fake({ readRecord: () => JSON.stringify({ version: 1, project: "", original: "", runs: [], putBack: [] }), copyFile: (a) => { copied.push(a); } });
    await runConformJob({ plans: one(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(copied).toEqual(["/p/Show.prproj"]);
  });
});

describe("the source changing during a conform", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
  const input = { projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" as const };
  it("does not relink a file whose original changed since its encode started, and says so", async () => {
    // Each source is looked at when its encode starts and again before the relink; a.mp4 is replaced in between.
    const seen: Record<string, number> = {};
    const { deps, log } = fake({ stampOf: (p) => { seen[p] = (seen[p] || 0) + 1; return p === "/m/a.mp4" && seen[p] > 1 ? "999:2" : "100:1"; } });
    const out = await runConformJob({ plans: plans(), ...input }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("The original changed while it was being fixed, so this file was not relinked.");
    expect(out.statuses[0].detail).toContain("/Volumes/Media/CFR/a CFR 30.mov");
    expect(out.statuses[1].state).toBe("relinked");
    expect(log).toContain("relink /p/Show.prproj 1");
  });
  it("touches nothing in the project when every original changed", async () => {
    let n = 0;
    const { deps, log } = fake({ stampOf: () => `${++n}:1` });
    const out = await runConformJob({ plans: plans(), ...input }, deps, () => {});
    expect(out.statuses.map((x) => x.state)).toEqual(["failed", "failed"]);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
    expect(out.relinkedProjectId).toBeNull();
  });
  it("relinks as usual when no original changed", async () => {
    const { deps } = fake({ stampOf: () => "100:1" });
    const out = await runConformJob({ plans: plans(), ...input }, deps, () => {});
    expect(out.statuses.map((x) => x.state)).toEqual(["relinked", "relinked"]);
  });
});

describe("the source changing after the run-start refresh", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
  const input = { projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" as const };
  it("does not encode or relink a file whose stamp is not the one the refresh used", async () => {
    // a.mp4 was replaced between the refresh and the encode start: its stamp is stable from then on, so only the refresh stamp can show it.
    const { deps, log } = fake({ stampOf: (p) => (p === "/m/a.mp4" ? "999:2" : "100:1") });
    const out = await runConformJob({ plans: plans(), ...input, refreshStamps: { "/m/a.mp4": "100:1", "/m/b.mp4": "100:1" } }, deps, () => {});
    expect(out.statuses[0].state).toBe("skipped");
    expect(out.statuses[0].detail).toBe("The original changed while it was being fixed, so this file was not relinked.");
    expect(log.filter((l) => l.startsWith("encode"))).toEqual(["encode /Volumes/Media/CFR/b CFR 30.mov"]);
    expect(out.statuses[1].state).toBe("relinked");
  });
  it("relinks as usual when the refresh stamps still match", async () => {
    const { deps } = fake({ stampOf: () => "100:1" });
    const out = await runConformJob({ plans: plans(), ...input, refreshStamps: { "/m/a.mp4": "100:1", "/m/b.mp4": "100:1" } }, deps, () => {});
    expect(out.statuses.map((x) => x.state)).toEqual(["relinked", "relinked"]);
  });
  it("still catches a change after the encode started, against the refresh stamp", async () => {
    let n = 0;
    const { deps } = fake({ stampOf: (p) => (p === "/m/a.mp4" && ++n > 1 ? "999:2" : "100:1") });
    const out = await runConformJob({ plans: plans(), ...input, refreshStamps: { "/m/a.mp4": "100:1" } }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("The original changed while it was being fixed");
  });
});

describe("a record that exists but can't be read", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  const locked = (p: string) => { if (p.endsWith("relinks.json")) throw new Error("EACCES: permission denied"); return null; };
  it("stops before anything is encoded or changed, naming the file", async () => {
    const { deps, log } = fake({ readRecord: locked });
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {}))
      .rejects.toThrow(/Show VFR Fixer relinks\.json, can't be opened \(EACCES: permission denied\)/);
    expect(log).toEqual([]);
  });
  it("stops a duplicate conform before Save As", async () => {
    const { deps, log } = fake({ readRecord: locked });
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {})).rejects.toThrow(/can't be opened/);
    expect(log.some((l) => l.startsWith("saveAs") || l.startsWith("save "))).toBe(false);
  });
  it("stops before the project changes when the record only becomes unreadable later", async () => {
    // Readable at the run start, unreadable by the time the project step reads it.
    let n = 0;
    const { deps, log } = fake({ readRecord: (p) => { if (p.endsWith("relinks.json") && ++n > 1) throw new Error("EIO: gone"); return null; } });
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {})).rejects.toThrow(/EIO/);
    expect(log.filter((l) => l.startsWith("save") || l.startsWith("copy") || l.startsWith("relink"))).toEqual([]);
  });
});

describe("Save As onto a name that was taken meanwhile", () => {
  it("picks the next free name", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    let asked = 0;
    const { deps, log, files } = fake();
    const inner = deps.exists;
    // The first name is free when it is picked and taken when Save As is about to run.
    deps.exists = (p) => (p === "/p/Show_linked to CFR media.prproj" ? ++asked > 1 : inner(p));
    void files;
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    expect(log).toContain("saveAs /p/Show_linked to CFR media 2.prproj");
    expect(out.relinkedProjectPath).toBe("/p/Show_linked to CFR media 2.prproj");
  });
});

describe("sound that moved against the picture in the FFmpeg copy", () => {
  it("fails the file, which stays on the original", async () => {
    const srcDetails = md({ trackStarts: [{ kind: "Video", startSec: 0 }, { kind: "Audio", startSec: 0.1 }] });
    const plans = buildPlan({ results: [row("1", "/m/a.mp4", srcDetails)], usage: [], settings, probe: M1_MAX });
    const { deps, log } = fake({ readDetails: async () => ({ ...goodOut, trackStarts: [{ kind: "Video" as const, startSec: 0 }, { kind: "Audio" as const, startSec: 0.5 }] }) });
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("the sound is out of step with the picture");
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
});

describe("a source with only some of its clips relinked", () => {
  it("is marked partly done, so it is not counted as finished", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, world } = fake();
    const inner = deps.readSourceItems!;
    // One clip of a.mp4 stays on the original after the relink.
    deps.readSourceItems = async (id, paths, t) => {
      const r = await inner(id, paths, t);
      if (world.moved.has("/m/a.mp4")) r["/m/a.mp4"] = ["n3"];
      return r;
    };
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("relinked");
    expect(out.statuses[0].partial).toBe(true);
    expect(out.statuses[0].detail).toContain("1 couldn't be");
    expect(out.statuses[1].partial).toBe(false);
    expect(finishedSources(out.statuses)).toEqual(["/m/b.mp4"]);
  });
});

describe("the metadata output is checked for what it was made to keep", () => {
  const meta = () => buildPlan({ results: [row("1", "/m/a.mp4", md({ timedMetadataTracks: 2 }))], usage: [], settings, probe: M1_MAX });
  const input = { projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" as const };
  const final = "/Volumes/Media/CFR/a CFR 30.mov";
  const starts = (audio: number) => ({ ...goodMeta, trackStarts: [{ kind: "Video" as const, startSec: 0 }, { kind: "Audio" as const, startSec: audio }] });
  const run = async (conformed: MediaDetails, made: MediaDetails) => {
    let reads = 0;
    const removed: string[] = [];
    const { deps, files } = fake({
      readDetails: async () => (++reads === 1 ? conformed : made),
      addMetadata: async (_e, _s, f) => { files.add(f); return null; },
      remove: (p) => { removed.push(p); files.delete(p); },
    });
    const out = await runConformJob({ plans: meta(), ...input }, deps, () => {});
    return { out, files, removed };
  };
  it("keeps and relinks the verified conform when the output has fewer metadata tracks", async () => {
    const { out, files, removed } = await run(goodMeta, { ...goodMeta, timedMetadataTracks: 1 });
    expect(out.statuses[0].state).toBe("relinked");
    expect(out.statuses[0].detail).toContain("The iPhone metadata tracks couldn't be added (the file it made didn't pass the check: it has 1 of the 2 iPhone metadata tracks)");
    expect(files.has(final)).toBe(true);
    expect(removed.some((r) => r.includes("partial"))).toBe(true);
  });
  it("does the same when it has none", async () => {
    const { out } = await run(goodMeta, { ...goodMeta, timedMetadataTracks: 0 });
    expect(out.statuses[0].detail).toContain("it has 0 of the 2 iPhone metadata tracks");
  });
  it("fails the metadata output when the sound moved 80 ms early, and keeps the verified conform", async () => {
    const { out, files, removed } = await run(starts(0.08), starts(0));
    expect(out.statuses[0].state).toBe("relinked");
    expect(out.statuses[0].detail).toContain("the sound track moved from 0.080 s to 0.000 s");
    expect(files.has(final)).toBe(true);
    expect(removed.some((r) => r.includes("partial"))).toBe(true);
  });
  describe("timed metadata against the picture, when the source starts at 5 s and the conform at 0", () => {
    const src = md({ timedMetadataTracks: 1, metadataOffsets: [0.08] });
    const made = (offset: number) => ({ ...goodMeta, timedMetadataTracks: 1, metadataOffsets: [offset] });
    const go = async (metaStart: number) => {
      let reads = 0;
      const { deps, files } = fake({
        readDetails: async () => (++reads === 1 ? { ...goodMeta } : made(metaStart)),
        addMetadata: async (_e, _s, f) => { files.add(f); return null; },
      });
      const plans = buildPlan({ results: [row("1", "/m/a.mp4", src)], usage: [], settings, probe: M1_MAX });
      return runConformJob({ plans, ...input }, deps, () => {});
    };
    it("fails a metadata track left at the source's absolute time", async () => {
      const out = await go(5.08);
      expect(out.statuses[0].detail).toContain("the iPhone metadata track is out of step with the picture: it starts 0.080 s after the picture in the original and 5.080 s after it in the copy");
    });
    it("accepts one placed at the same distance from the picture", async () => {
      const out = await go(0.08);
      expect(out.statuses[0].detail).not.toContain("couldn't be added");
    });
  });
  it("accepts streams that stayed where they were", async () => {
    const { out, removed } = await run(starts(0.08), starts(0.08));
    expect(out.statuses[0].state).toBe("relinked");
    expect(out.statuses[0].detail).not.toContain("couldn't be added");
    expect(removed.some((r) => r.includes("encoding"))).toBe(true);
  });
});

describe("what counts as relinked", () => {
  const one = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  const input = { projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" as const };
  const out1 = "/Volumes/Media/CFR/a CFR 30.mov";
  // An offline item "off" already points at the output before the run; the relink moves nothing.
  it("does not count an item that already pointed at the new file", async () => {
    let written = "";
    const { deps, world } = fake({ writeRecord: (_p, t) => { written = t; } });
    // The offline item is at the new file in every look; the original keeps its clips because the relink is refused.
    deps.readSourceItems = async (_id, paths) => Object.fromEntries(paths.map((x) => [x, x === out1 ? ["off"] : ["1", "2"]]));
    world.refuse.add("/m/a.mp4");
    const r = await runConformJob({ plans: one(), ...input }, deps, () => {});
    expect(r.statuses[0].state).toBe("failed");
    expect(r.statuses[0].detail).toMatch(/^Converted, but no clip relinked/);
    expect(written).toBe("");
  });
  it("counts only the items that moved onto it", async () => {
    const { deps } = fake();
    let looks = 0;
    deps.readSourceItems = async (_id, paths) => {
      looks++;
      if (looks === 1) return Object.fromEntries(paths.map((x) => [x, ["1", "2"]]));
      if (looks === 2) return Object.fromEntries(paths.map((x) => [x, x === out1 ? ["off"] : []]));
      return Object.fromEntries(paths.map((x) => [x, x === out1 ? ["off", "1", "2"] : []]));
    };
    const r = await runConformJob({ plans: one(), ...input }, deps, () => {});
    expect(r.statuses[0].state).toBe("relinked");
    expect(r.statuses[0].detail).toMatch(/^2 clips relinked\./);
  });
});

describe("Stop while a file is being checked or given its metadata", () => {
  const meta = () => buildPlan({ results: [row("1", "/m/a.mp4", md({ timedMetadataTracks: 2 }))], usage: [], settings, probe: M1_MAX });
  const plain = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  const input = { projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" as const };
  it("during the first check: the file ends as stopped, unchecked, and the project is untouched", async () => {
    let stop = false;
    const { deps, log } = fake({ readDetails: async () => { stop = true; return undefined; } });
    const out = await runConformJob({ plans: plain(), ...input }, deps, () => {}, () => stop);
    expect(out.statuses[0].state).toBe("converted");
    expect(out.statuses[0].detail).toBe("Stopped while the new file was being checked. It wasn't checked. The project was not changed. The new file is kept: /Volumes/Media/CFR/a CFR 30.mov");
    expect(out.stopped).toBe(true);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
  it("during the sound count: no failure is reported for the killed probe", async () => {
    let stop = false;
    const { deps } = fake({ audioCount: async () => { stop = true; return null; } });
    const out = await runConformJob({ plans: plain(), ...input }, deps, () => {}, () => stop);
    expect(out.statuses[0].state).toBe("converted");
    expect(out.statuses[0].detail).toMatch(/^Stopped while the new file was being checked/);
  });
  it("during the metadata helper: its partial file is removed, the checked copy is kept, nothing is relinked", async () => {
    let stop = false;
    const removed: string[] = [];
    const { deps, files, log } = fake({
      addMetadata: async (_e, _s, f) => { files.add(f); stop = true; return "killed"; },
      remove: (p) => { removed.push(p); files.delete(p); },
    });
    const out = await runConformJob({ plans: meta(), ...input }, deps, () => {}, () => stop);
    expect(out.statuses[0].state).toBe("converted");
    expect(out.statuses[0].detail).toBe("Stopped while the iPhone metadata tracks were being added. The copy without metadata passed its check. The project was not changed. The new file is kept: /Volumes/Media/CFR/a CFR 30 encoding.mov");
    expect(removed).toHaveLength(1);
    expect(removed[0]).toContain("partial");
    expect(files.has("/Volumes/Media/CFR/a CFR 30 encoding.mov")).toBe(true);
    expect(out.stopped).toBe(true);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
  it("during the check of the metadata file: the partial is removed and the file ends as stopped", async () => {
    let stop = false;
    let reads = 0;
    const removed: string[] = [];
    const { deps, files } = fake({
      readDetails: async () => { if (++reads === 2) stop = true; return goodMeta; },
      addMetadata: async (_e, _s, f) => { files.add(f); return null; },
      remove: (p) => { removed.push(p); files.delete(p); },
    });
    const out = await runConformJob({ plans: meta(), ...input }, deps, () => {}, () => stop);
    expect(out.statuses[0].state).toBe("converted");
    expect(out.statuses[0].detail).toMatch(/^Stopped while the metadata file was being checked/);
    expect(removed).toHaveLength(1);
  });
});

describe("a folder that can't be written", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings: { ...settings, layout: "beside" as const }, probe: M1_MAX });
  it("skips the file with the reason and does not start an encode for it", async () => {
    const { deps, log } = fake({ checkFolder: (dir) => (dir === "/m/CFR conform" ? "no permission to write there" : null) });
    const out = await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("skipped");
    expect(out.statuses[0].detail).toBe("Couldn't make or write to the folder /m/CFR conform (no permission to write there), so this file was skipped.");
    expect(log.filter((l) => l.startsWith("encode"))).toEqual([]);
    expect(out.relinkedProjectId).toBeNull();
  });
  it("encodes when the folder checks out", async () => {
    const { deps, log } = fake({ checkFolder: () => null });
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(log.filter((l) => l.startsWith("encode"))).toHaveLength(2);
  });
});

describe("the record keeps each original's stamp", () => {
  it("writes the stamp the source had when its copy was made", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const writes: Record<string, string> = {};
    const { deps } = fake({ stampOf: () => "100:1", writeRecord: (p, t) => { writes[p] = t; } });
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    const rec = JSON.parse(writes["/p/Show VFR Fixer relinks.json"]);
    expect(rec.runs[0].relinks[0].stamp).toBe("100:1");
  });
});

describe("a new file removed or changed after it passed its check", () => {
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
  const input = { projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" as const };
  const A = "/Volumes/Media/CFR/a CFR 30.mov";
  it("does not relink a file whose new copy was deleted while the next file encoded", async () => {
    const { deps, files, log } = fake({ stampOf: () => "100:1" });
    const enc = deps.encode;
    deps.encode = async (p, out, f) => { const r = await enc(p, out, f); if (out.includes("b CFR")) files.delete(A); return r; };
    const out = await runConformJob({ plans: plans(), ...input }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("The new file was removed or changed after it was checked, so this file was not relinked.");
    expect(out.statuses[1].state).toBe("relinked");
    expect(log).toContain("relink /p/Show.prproj 1");
  });
  it("does not relink a file whose new copy was replaced by another file", async () => {
    const stamps: Record<string, string> = {};
    const { deps, log } = fake({ stampOf: (p) => stamps[p] || "100:1" });
    const enc = deps.encode;
    deps.encode = async (p, out, f) => { const r = await enc(p, out, f); if (out.includes("b CFR")) stamps[A] = "555:9"; return r; };
    const out = await runConformJob({ plans: plans(), ...input }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[1].state).toBe("relinked");
    expect(log.filter((l) => l.startsWith("relink"))).toEqual(["relink /p/Show.prproj 1"]);
  });
  it("changes nothing in the project when every new copy is gone", async () => {
    const { deps, files, log } = fake({ stampOf: () => "100:1" });
    const enc = deps.encode;
    deps.encode = async (p, out, f) => { const r = await enc(p, out, f); if (out.includes("b CFR")) files.delete(A); return r; };
    // b is deleted too, right after its own check.
    const chk = deps.readDetails;
    deps.readDetails = async (p) => { const r = await chk(p); files.delete("/Volumes/Media/CFR/b CFR 30.mov"); return r; };
    const out = await runConformJob({ plans: plans(), ...input }, deps, () => {});
    expect(out.statuses.map((s) => s.state)).toEqual(["failed", "failed"]);
    expect(log.filter((l) => !l.startsWith("encode"))).toEqual([]);
  });
});

describe("a duplicate where no file relinks", () => {
  const source = JSON.stringify({ version: 1, project: "/p/Show.prproj", original: "/p/Show.prproj", runs: [{ made: "2026-11-29T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/old.mp4", to: "/c/old.mov", clips: ["9"] }] }], putBack: [] });
  it("still writes the inherited record beside the duplicate", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const writes: Record<string, string> = {};
    const { deps, world } = fake({
      readRecord: (p) => (p === "/p/Show VFR Fixer relinks.json" ? source : null),
      writeRecord: (p, t) => { writes[p] = t; },
    });
    world.refuse.add("/m/a.mp4");
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    const rec = JSON.parse(writes["/p/Show_linked to CFR media VFR Fixer relinks.json"]);
    expect(rec.project).toBe("/p/Show_linked to CFR media.prproj");
    expect(rec.runs.map((r: any) => r.relinks[0].from)).toEqual(["/m/old.mp4"]);
    expect(writes["/p/Show VFR Fixer relinks.json"]).toBeUndefined();
  });
});

describe("a new file removed while the project is being saved", () => {
  it("is not relinked, and no relink is asked for when none is left", async () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const { deps, files, log } = fake({ stampOf: () => "100:1" });
    deps.saveProject = async (id) => { log.push("save " + id); files.delete("/Volumes/Media/CFR/a CFR 30.mov"); };
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("removed or changed after it was checked");
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
  });
});

describe("checks made right before the relink, after the last wait", () => {
  const one = (includeInUse = true) => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: { ...settings, includeInUse }, probe: M1_MAX });
  const input = { projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" as const };
  const A = "/Volumes/Media/CFR/a CFR 30.mov";
  const used = (nodeId: string) => ({ nodeId, trackItems: 1, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false });
  const idle = (nodeId: string) => ({ ...used(nodeId), trackItems: 0 });
  it("a source replaced while the project was saving is not relinked", async () => {
    const stamps: Record<string, string> = {};
    const { deps, log } = fake({ stampOf: (p) => stamps[p] || "100:1" });
    deps.saveProject = async (id) => { log.push("save " + id); stamps["/m/a.mp4"] = "999:2"; };
    const out = await runConformJob({ plans: one(), ...input }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("The original changed while it was being fixed");
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
    expect(out.record).toBeNull();
  });
  it("a source replaced during the read just before the relink is not relinked", async () => {
    const stamps: Record<string, string> = {};
    const { deps, log } = fake({ stampOf: (p) => stamps[p] || "100:1" });
    const read = deps.readSourceItems!;
    deps.readSourceItems = async (id, paths, t) => { if (paths[0].startsWith("/Volumes")) stamps["/m/a.mp4"] = "999:2"; return read(id, paths, t); };
    const out = await runConformJob({ plans: one(), ...input }, deps, () => {});
    expect(out.statuses[0].state).toBe("failed");
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
  });
  it("a new file replaced during the read just before the relink is not relinked", async () => {
    const stamps: Record<string, string> = {};
    const { deps, log } = fake({ stampOf: (p) => stamps[p] || "100:1" });
    const read = deps.readSourceItems!;
    deps.readSourceItems = async (id, paths, t) => { if (paths[0] === A) stamps[A] = "555:9"; return read(id, paths, t); };
    const out = await runConformJob({ plans: one(), ...input }, deps, () => {});
    expect(out.statuses[0].detail).toContain("removed or changed after it was checked");
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
  });
  it("a clip dragged into a sequence during the project save leaves its file on the original", async () => {
    let saved = false;
    const { deps, log } = fake({ readUsage: async () => [saved ? used("1") : idle("1")] });
    deps.saveProject = async (id) => { log.push("save " + id); saved = true; };
    const out = await runConformJob({ plans: one(false), ...input, includeInUse: false }, deps, () => {});
    expect(out.statuses[0].state).toBe("converted");
    expect(out.statuses[0].detail).toMatch(/^Now used in a sequence/);
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
  });
  it("when the last usage look fails, the file is left on the original with a plain line", async () => {
    let calls = 0;
    const { deps, log } = fake({ readUsage: async () => { if (++calls > 1) throw new Error("no answer"); return [idle("1")]; } });
    const out = await runConformJob({ plans: one(false), ...input, includeInUse: false }, deps, () => {});
    expect(out.statuses[0].detail).toMatch(/^Couldn't check whether this file went into a sequence/);
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
  });
});

describe("the relinks record follows a project copy", () => {
  const source = JSON.stringify({ version: 1, project: "/p/Show.prproj", original: "/p/Show.prproj", runs: [{ made: "2026-11-29T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/old.mp4", to: "/c/old.mov", clips: ["9"] }] }], putBack: [] });
  const plans = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  const DUP = "/p/Show_linked to CFR media.prproj";
  it("a Save As that fails but opens the duplicate still gets the record beside the duplicate", async () => {
    const writes: Record<string, string> = {};
    const { deps, log } = fake({
      readRecord: (p) => (p === "/p/Show VFR Fixer relinks.json" ? source : null),
      writeRecord: (p, t) => { writes[p] = t; },
      saveProjectAs: async () => { throw new Error("Premiere reported a problem saving the copy."); },
      switchedTo: () => DUP,
    });
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {})).rejects.toThrow(/reported a problem/);
    const rec = JSON.parse(writes["/p/Show_linked to CFR media VFR Fixer relinks.json"]);
    expect(rec.project).toBe(DUP);
    expect(rec.runs[0].relinks[0].from).toBe("/m/old.mp4");
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
  });
  it("a Save As that fails and stays on the original writes no record", async () => {
    const writes: Record<string, string> = {};
    const { deps } = fake({
      readRecord: (p) => (p === "/p/Show VFR Fixer relinks.json" ? source : null),
      writeRecord: (p, t) => { writes[p] = t; },
      saveProjectAs: async () => { throw new Error("no"); },
      switchedTo: () => null,
    });
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {})).rejects.toThrow("no");
    expect(Object.keys(writes)).toEqual([]);
  });
  it("an in-place backup gets a copy of the record, named for the backup project", async () => {
    const writes: Record<string, string> = {};
    const { deps } = fake({
      readRecord: (p) => (p === "/p/Show VFR Fixer relinks.json" ? source : null),
      writeRecord: (p, t) => { writes[p] = t; },
    });
    const out = await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    const rec = JSON.parse(writes["/p/Show_link to original VFR VFR Fixer relinks.json"]);
    expect(rec.project).toBe("/p/Show_link to original VFR.prproj");
    expect(rec.runs).toHaveLength(1);
    // The project's own record still gets the new run.
    expect(JSON.parse(writes["/p/Show VFR Fixer relinks.json"]).runs).toHaveLength(2);
    expect(out.backup).toBe("/p/Show_link to original VFR.prproj");
  });
  it("no earlier record, no copy for the backup", async () => {
    const writes: string[] = [];
    const { deps } = fake({ writeRecord: (p) => { writes.push(p); } });
    await runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(writes).toEqual(["/p/Show VFR Fixer relinks.json"]);
  });
  it("a backup record that can't be written stops before the relink and says so", async () => {
    const { deps, log } = fake({
      readRecord: (p) => (p === "/p/Show VFR Fixer relinks.json" ? source : null),
      writeRecord: (p) => { if (p.includes("link to original")) throw new Error("disk full"); },
    });
    await expect(runConformJob({ plans: plans(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {})).rejects.toThrow(/disk full.*Nothing was relinked/);
    expect(log.some((l) => l.startsWith("relink"))).toBe(false);
  });
});

describe("Put Back relinks only the clips that were recorded", () => {
  const record = (relinks: any[], extra: any[] = []) => JSON.stringify({ version: 1, project: "/p/Show.prproj", original: "/p/Show.prproj", runs: [...extra, { made: "2026-12-01T05:00:00Z", mode: "in-place", relinks }], putBack: [] });
  const A = "/c/a CFR 30.mov";
  function put(written: { text: string }, state: Record<string, string>) {
    return runPutBack("/p/Show.prproj", "/p/Show.prproj", {
      readRecord: () => written.text,
      writeRecord: (_p, t) => { written.text = t; },
      exists: () => true,
      relink: async (_id, pairs) => Object.fromEntries(pairs.map((p) => { let n = 0; for (const k of Object.keys(state)) if (state[k] === p.from && (!p.ids || p.ids.indexOf(k) >= 0)) { state[k] = p.to; n++; } return [p.from, { relinked: n, failed: 0, errors: [] }]; })),
      readSourceItems: async (_id, paths) => Object.fromEntries(paths.map((x) => [x, Object.keys(state).filter((k) => state[k] === x)])),
      saveProject: async () => {},
      now: () => new Date("2026-12-02T07:00:00Z"),
    });
  }
  it("leaves another item on the copy where it is, says so, and still finishes the original", async () => {
    const written = { text: record([{ from: "/m/a.mp4", to: A, clips: ["1"] }]) };
    const state: Record<string, string> = { "1": A, "3": A };
    const r = await put(written, state);
    expect(state).toEqual({ "1": "/m/a.mp4", "3": A });
    expect(r.line).toMatch(/1 other clip still uses a CFR 30\.mov\. The panel didn't relink it, so it was left alone\./);
    expect(r.line).not.toMatch(/button stays/);
    expect(JSON.parse(written.text).putBack[0].restored).toEqual(["/m/a.mp4"]);
    expect(r.isError).toBe(false);
  });
  it("a copy reused by a later original takes only that original's clips back", async () => {
    const written = { text: record([{ from: "/m/b.mp4", to: A, clips: ["2"] }], [{ made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: A, clips: ["1"] }] }]) };
    const state: Record<string, string> = { "2": A };
    await put(written, state);
    expect(state).toEqual({ "2": "/m/b.mp4" });
  });
});

describe("the record names the items that moved, not just the scanned ones", () => {
  const plans1 = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  const COPY = "/Volumes/Media/CFR/a CFR 30.mov";
  it("includes a clip that was imported during the encode and moved with the rest", async () => {
    let written = "";
    const moved = { v: false };
    const { deps } = fake({ writeRecord: (_p, t) => (written = t) });
    deps.relink = async (_id, pairs) => { moved.v = true; return { [pairs[0].from]: { relinked: 2, failed: 0, errors: [] } }; };
    deps.readSourceItems = async (_id, paths) => Object.fromEntries(paths.map((x) => [x, x === COPY ? (moved.v ? ["1", "99"] : []) : x === "/m/a.mp4" ? (moved.v ? [] : ["1", "99"]) : []]));
    await runConformJob({ plans: plans1(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(JSON.parse(written).runs[0].relinks[0].clips.sort()).toEqual(["1", "99"]);
  });
  it("leaves out an item that already pointed at the copy before the relink", async () => {
    let written = "";
    const moved = { v: false };
    const { deps } = fake({ writeRecord: (_p, t) => (written = t) });
    deps.relink = async (_id, pairs) => { moved.v = true; return { [pairs[0].from]: { relinked: 1, failed: 0, errors: [] } }; };
    deps.readSourceItems = async (_id, paths) => Object.fromEntries(paths.map((x) => [x, x === COPY ? (moved.v ? ["7", "1"] : ["7"]) : x === "/m/a.mp4" ? (moved.v ? [] : ["1"]) : []]));
    await runConformJob({ plans: plans1(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
    expect(JSON.parse(written).runs[0].relinks[0].clips).toEqual(["1"]);
  });
});

describe("a leftover sidecar at a new duplicate's path", () => {
  const DUP = "/p/Show_linked to CFR media.prproj";
  const SIDE = "/p/Show_linked to CFR media VFR Fixer relinks.json";
  const plans1 = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
  it("is copied aside before the duplicate's record is written, and the record replaces it", async () => {
    const { deps, log, files } = fake({ writeRecord: (p) => log.push("record " + p) });
    files.add(SIDE);
    deps.remove = (p) => { files.delete(p); log.push("remove " + p); };
    await runConformJob({ plans: plans1(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    const copy = log.findIndex((l) => l.startsWith(`copy ${SIDE} -> `) && l.includes("damaged"));
    expect(copy).toBeGreaterThan(-1);
    expect(copy).toBeLessThan(log.indexOf("record " + SIDE));
    expect(log).toContain("saveAs " + DUP);
  });
  it("is not left in place when the run writes nothing", async () => {
    const { deps, log, files, world } = fake();
    files.add(SIDE);
    deps.remove = (p) => { files.delete(p); log.push("remove " + p); };
    world.refuse.add("/m/a.mp4");
    await runConformJob({ plans: plans1(), projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, deps, () => {});
    expect(files.has(SIDE)).toBe(false);
    expect(log.some((l) => l.startsWith(`copy ${SIDE} -> `))).toBe(true);
  });
});

describe("the audio check when FFmpeg and MediaInfo disagree", () => {
  const plansWith = (audio: number) => buildPlan({ results: [row("1", "/m/a.mp4", md({ audioTracks: audio }))], usage: [], settings, probe: M1_MAX });
  const job = (plans: any, deps: any) => runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, () => {});
  it("fails when FFmpeg undercounts the source and the copy has fewer sounds than MediaInfo sees in the source", async () => {
    const { deps } = fake({ audioCount: async () => 1 });
    const out = await job(plansWith(2), deps);
    expect(out.statuses[0].state).toBe("failed");
    expect(out.statuses[0].detail).toContain("the sound did not come through: it has 1 audio track and the original has 2");
  });
  it("fails when MediaInfo sees fewer sounds in the copy than FFmpeg does and the source has more", async () => {
    const { deps } = fake({ audioCount: async () => 2, readDetails: async () => ({ ...goodOut, audioTracks: 1 }) });
    const out = await job(plansWith(2), deps);
    expect(out.statuses[0].state).toBe("failed");
  });
  it("passes when both agree on the same count", async () => {
    const { deps } = fake({ audioCount: async () => 2, readDetails: async () => ({ ...goodOut, audioTracks: 2 }) });
    const out = await job(plansWith(2), deps);
    expect(out.statuses[0].state).toBe("relinked");
  });
});

describe("a file whose project items are only partly ticked", () => {
  const A = "/m/a.mp4";
  /** Three items on a.mp4 (1, 2, 3); the relink moves the items a pair names, or all of them without names. */
  function world() {
    const state: Record<string, string> = { "1": A, "2": A, "3": A };
    const seenPairs: any[] = [];
    const over: Partial<RunDeps> = {
      relink: async (_id, pairs) => { seenPairs.push(...pairs); return Object.fromEntries(pairs.map((p) => { let n = 0; for (const k of Object.keys(state)) if (state[k] === p.from && (!p.ids || p.ids.indexOf(k) >= 0)) { state[k] = p.to; n++; } return [p.from, { relinked: n, failed: 0, errors: [] }]; })); },
      readSourceItems: async (_id, paths) => Object.fromEntries(paths.map((x) => [x, Object.keys(state).filter((k) => state[k] === x)])),
    };
    return { state, seenPairs, over };
  }
  it("relinks the ticked items only, leaves the unticked one on the original, and says so", async () => {
    const w = world();
    const plans = buildPlan({ results: [row("1", A), row("3", A)], usage: [], settings, probe: M1_MAX, heldBack: { [A]: ["2"] } });
    const { deps } = fake(w.over);
    let last: FileStatus[] = [];
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(w.seenPairs[0].ids).toEqual(["1", "3"]);
    expect(w.state["2"]).toBe(A);
    expect(w.state["1"]).not.toBe(A);
    expect(last[0]).toMatchObject({ state: "relinked", partial: false, heldBack: ["2"], relinkedIds: ["1", "3"] });
    expect(last[0].detail).toBe("2 clips relinked. 1 unchosen clip stays on the original.");
    expect(finishedSources(last)).toEqual([]);
  });
  it("a file whose ticked clips have all left it, with only unticked ones on it, is skipped and stays in the list", async () => {
    const w = world();
    w.state["1"] = "/elsewhere.mov";
    w.state["3"] = "/elsewhere.mov";
    const plans = buildPlan({ results: [row("1", A), row("3", A)], usage: [], settings, probe: M1_MAX, heldBack: { [A]: ["2"] } });
    const { deps } = fake(w.over);
    let last: FileStatus[] = [];
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(last[0].state).toBe("skipped");
    expect(finishedSources(last)).toEqual([]);
  });
  it("an unticked clip in a sequence doesn't stop the ticked ones being fixed", async () => {
    const w = world();
    const plans = buildPlan({ results: [row("1", A), row("3", A)], usage: [], settings: { ...settings, includeInUse: false }, probe: M1_MAX, heldBack: { [A]: ["2"] } });
    const busy = (id: string) => ({ nodeId: id, trackItems: id === "2" ? 4 : 0, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false });
    const { deps } = fake({ ...w.over, readUsage: async (_p, ids) => ids.map(busy) });
    let last: FileStatus[] = [];
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, deps, (s) => (last = s));
    expect(last[0].state).toBe("relinked");
    expect(w.state["2"]).toBe(A);
  });
});
