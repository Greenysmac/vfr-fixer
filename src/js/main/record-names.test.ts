/**
 * The relinks record after the rename to VFR Fixer (0.70): a record made by an earlier build ("<project> VFR Scanner
 * relinks.json") keeps working, a new one is "<project> VFR Fixer relinks.json", and a project never gets a second one.
 * Each case runs a conform and then Put the originals back against the same files on disk.
 */
import { describe, it, expect } from "vitest";
import { runConformJob, runPutBack, RunDeps, PutBackDeps } from "./conform-run";
import { buildPlan } from "../../shared/conform/plan";
import { M1_MAX } from "../../shared/conform/fixtures";
import { parseRecord, recordStatus } from "../../shared/conform/record";
import type { MediaDetails, ScanResult } from "../../shared/types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const goodOut = md({ frameRateMode: "CFR", frameRate: 30, frameRateMin: null, frameRateMax: null, durationSec: 6.9, bitDepth: 10, chroma: "4:2:2", format: "ProRes" });
const row = (id: string, path: string): ScanResult => ({ id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "/p/Show.prproj", path, media: md() });
const settings = { codec: "prores" as const, destination: "/Volumes/Media/CFR", layout: "flat" as const, includeInUse: true };
const plans = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });

const SHOW = "/p/Show.prproj";
const DUP = "/p/Show_linked to CFR media.prproj";
const BACKUP = "/p/Show_link to original VFR.prproj";
const OLD = (project: string) => project.replace(/\.prproj$/, "") + " VFR Scanner relinks.json";
const NEW = (project: string) => project.replace(/\.prproj$/, "") + " VFR Fixer relinks.json";
const COPY = "/Volumes/Media/CFR/a CFR 30.mov";

/** A record from an earlier run: /m/old.mp4 on /c/old.mov, clip 9. */
const earlier = (project: string) => JSON.stringify({ version: 1, project, original: SHOW, runs: [{ made: "2026-11-29T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/old.mp4", to: "/c/old.mov", clips: ["9"] }] }], putBack: [] });

/** Files on disk and a project (clip id to path) shared by the conform and the put-back. */
function world(start: Record<string, string>) {
  const disk = new Map<string, string>(Object.entries(start));
  for (const f of [SHOW, "/m/a.mp4", "/m/old.mp4", "/c/old.mov"]) if (!disk.has(f)) disk.set(f, "");
  const clips: Record<string, string> = { 1: "/m/a.mp4", 2: "/m/a.mp4", 9: "/c/old.mov" };
  const exists = (p: string) => disk.has(p);
  const readRecord = (p: string) => (p.endsWith(".json") && disk.has(p) ? disk.get(p)! : null);
  const writeRecord = (p: string, t: string) => { disk.set(p, t); };
  const relink = async (_id: string, pairs: Array<{ from: string; to: string; ids?: string[] }>) => {
    const out: Record<string, { relinked: number; failed: number; errors: string[] }> = {};
    for (const x of pairs) {
      let n = 0;
      for (const id of Object.keys(clips)) if (clips[id] === x.from && (!x.ids || x.ids.indexOf(id) >= 0)) { clips[id] = x.to; n++; }
      out[x.from] = { relinked: n, failed: 0, errors: [] };
    }
    return out;
  };
  const readSourceItems = async (_id: string, paths: string[]) => Object.fromEntries(paths.map((x) => [x, Object.keys(clips).filter((id) => clips[id] === x)]));
  const conformDeps = (over: Partial<RunDeps> = {}): RunDeps => ({
    encode: async (_p, out, f) => { f(1); disk.set(out, ""); return null; },
    readDetails: async () => goodOut,
    addMetadata: null,
    exists,
    moveIntoPlace: (a, b) => { if (disk.has(b)) return { ok: false, taken: true, error: "taken" }; disk.set(b, disk.get(a) || ""); disk.delete(a); return { ok: true }; },
    saveProject: async () => {},
    copyFile: (a, b) => { disk.set(b, disk.get(a) || ""); },
    saveProjectAs: async (_id, p) => { disk.set(p, ""); return { projectId: p, name: "dup" }; },
    relink,
    readSourceItems,
    readRecord,
    writeRecord,
    remove: (p) => { disk.delete(p); },
    now: () => new Date("2026-12-15T05:00:00Z"),
    ...over,
  });
  const putBackDeps: PutBackDeps = {
    readRecord, writeRecord, exists, relink, readSourceItems,
    copyFile: (a, b) => { disk.set(b, disk.get(a) || ""); },
    saveProject: async () => {},
    now: () => new Date("2026-12-15T06:00:00Z"),
  };
  const fsLike = { readFileSync: (p: string) => { if (!disk.has(p)) throw Object.assign(new Error("ENOENT: none"), { code: "ENOENT" }); return disk.get(p)!; } };
  const records = () => [...disk.keys()].filter((k) => / relinks\.json$/.test(k)).sort();
  return { disk, clips, conformDeps, putBackDeps, fsLike, records };
}

describe("a record from before the rename", () => {
  it("relinked in place: the old record keeps growing, the backup's copy of it is new, and Put Back finds both", async () => {
    const w = world({ [OLD(SHOW)]: earlier(SHOW) });
    const out = await runConformJob({ plans: plans(), projectId: SHOW, projectPath: SHOW, mode: "in-place" }, w.conformDeps(), () => {});
    expect(out.record).toBe(OLD(SHOW));
    expect(parseRecord(w.disk.get(OLD(SHOW))!)!.runs).toHaveLength(2);
    // The backup is a new project: its copy of the earlier record has the new name.
    expect(out.backup).toBe(BACKUP);
    expect(w.records()).toEqual([NEW(BACKUP), OLD(SHOW)].sort());
    expect(recordStatus(w.fsLike, SHOW).waiting).toBe(2);
    expect(recordStatus(w.fsLike, BACKUP).waiting).toBe(1);
    const r = await runPutBack(SHOW, SHOW, w.putBackDeps);
    expect(r.isError).toBe(false);
    expect(w.clips).toEqual({ 1: "/m/a.mp4", 2: "/m/a.mp4", 9: "/m/old.mp4" });
    // Put Back wrote to the old file and made no second record.
    expect(w.records()).toEqual([NEW(BACKUP), OLD(SHOW)].sort());
    expect(recordStatus(w.fsLike, SHOW).waiting).toBe(0);
  });
  it("a new project linked to the new media gets a new record next to it, and Put Back there finds every relink", async () => {
    const w = world({ [OLD(SHOW)]: earlier(SHOW) });
    const out = await runConformJob({ plans: plans(), projectId: SHOW, projectPath: SHOW, mode: "duplicate" }, w.conformDeps(), () => {});
    expect(out.relinkedProjectPath).toBe(DUP);
    expect(out.record).toBe(NEW(DUP));
    expect(parseRecord(w.disk.get(NEW(DUP))!)!.runs.map((x) => x.relinks[0].from)).toEqual(["/m/old.mp4", "/m/a.mp4"]);
    // The source project's old record is left as it was.
    expect(w.disk.get(OLD(SHOW))).toBe(earlier(SHOW));
    const r = await runPutBack(DUP, DUP, w.putBackDeps);
    expect(r.isError).toBe(false);
    expect(w.clips[1]).toBe("/m/a.mp4");
    expect(w.clips[9]).toBe("/m/old.mp4");
    expect(recordStatus(w.fsLike, DUP).waiting).toBe(0);
  });
  it("a Save As that fails but leaves Premiere on the new project still gets the record there, under the new name", async () => {
    const w = world({ [OLD(SHOW)]: earlier(SHOW) });
    const deps = w.conformDeps({ saveProjectAs: async () => { w.disk.set(DUP, ""); throw new Error("Premiere reported a problem saving the copy."); }, switchedTo: () => DUP });
    await expect(runConformJob({ plans: plans(), projectId: SHOW, projectPath: SHOW, mode: "duplicate" }, deps, () => {})).rejects.toThrow(/reported a problem/);
    expect(w.records()).toEqual([NEW(DUP), OLD(SHOW)].sort());
    expect(recordStatus(w.fsLike, DUP).waiting).toBe(1);
  });
  it("a conformed copy with an old record is still taken for the copy: it relinks in place and its old record grows", async () => {
    const w = world({ [DUP]: "", [OLD(DUP)]: earlier(DUP) });
    const { projectMode } = await import("../../shared/conform/project");
    const mode = projectMode(false, DUP, (p) => w.disk.has(p));
    expect(mode).toBe("in-place");
    const out = await runConformJob({ plans: plans(), projectId: DUP, projectPath: DUP, mode }, w.conformDeps(), () => {});
    expect(out.record).toBe(OLD(DUP));
    expect(w.disk.has(NEW(DUP))).toBe(false);
  });
  it("an old leftover record at the new project's path is set aside and removed, so the new project starts clean", async () => {
    const stale = JSON.stringify({ version: 1, project: "/p/Gone.prproj", original: "/p/Gone.prproj", runs: [{ made: "2026-01-01T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/stale.mp4", to: "/c/stale.mov", clips: ["7"] }] }], putBack: [] });
    const w = world({ [OLD(DUP)]: stale });
    await runConformJob({ plans: plans(), projectId: SHOW, projectPath: SHOW, mode: "duplicate" }, w.conformDeps(), () => {});
    expect(w.disk.has(OLD(DUP))).toBe(false);
    expect([...w.disk.keys()].some((k) => k.startsWith("/p/Show_linked to CFR media VFR Scanner relinks damaged "))).toBe(true);
    expect(parseRecord(w.disk.get(NEW(DUP))!)!.runs.map((x) => x.relinks[0].from)).toEqual(["/m/a.mp4"]);
  });
});

describe("a project with no record", () => {
  it("gets a new record, and Put Back uses it", async () => {
    const w = world({});
    const out = await runConformJob({ plans: plans(), projectId: SHOW, projectPath: SHOW, mode: "in-place" }, w.conformDeps(), () => {});
    expect(out.record).toBe(NEW(SHOW));
    expect(w.records()).toEqual([NEW(SHOW)]);
    expect((await runPutBack(SHOW, SHOW, w.putBackDeps)).isError).toBe(false);
    expect(w.clips[1]).toBe("/m/a.mp4");
    expect(w.records()).toEqual([NEW(SHOW)]);
  });
});

describe("a project with both records (an earlier build wrote to the old one after this one wrote the new one)", () => {
  it("reads both, writes the new one, leaves the old one alone, and counts nothing twice", async () => {
    const newer = JSON.stringify({ version: 1, project: SHOW, original: SHOW, runs: [{ made: "2026-12-01T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/b.mp4", to: "/c/b.mov", clips: ["5"] }] }], putBack: [] });
    const w = world({ [OLD(SHOW)]: earlier(SHOW), [NEW(SHOW)]: newer, "/m/b.mp4": "", "/c/b.mov": "" });
    w.clips[5] = "/c/b.mov";
    expect(recordStatus(w.fsLike, SHOW).waiting).toBe(2);
    const out = await runConformJob({ plans: plans(), projectId: SHOW, projectPath: SHOW, mode: "in-place" }, w.conformDeps(), () => {});
    expect(out.record).toBe(NEW(SHOW));
    expect(w.disk.get(OLD(SHOW))).toBe(earlier(SHOW));
    const runs = parseRecord(w.disk.get(NEW(SHOW))!)!.runs;
    expect(runs.map((x) => x.made)).toEqual(["2026-11-29T05:00:00Z", "2026-12-01T05:00:00Z", "2026-12-15T05:00:00.000Z"]);
    // Read together again, the old file's run that the new one now holds counts once.
    expect(recordStatus(w.fsLike, SHOW).waiting).toBe(3);
    const r = await runPutBack(SHOW, SHOW, w.putBackDeps);
    expect(r.isError).toBe(false);
    expect(w.clips).toEqual({ 1: "/m/a.mp4", 2: "/m/a.mp4", 5: "/m/b.mp4", 9: "/m/old.mp4" });
    expect(w.disk.get(OLD(SHOW))).toBe(earlier(SHOW));
    expect(recordStatus(w.fsLike, SHOW).waiting).toBe(0);
  });
  it("a damaged new record is copied aside before Put Back writes over it, and the old one is not", async () => {
    const w = world({ [OLD(SHOW)]: earlier(SHOW), [NEW(SHOW)]: "{not json" });
    w.clips[9] = "/c/old.mov";
    expect(recordStatus(w.fsLike, SHOW)).toMatchObject({ waiting: 1, damaged: true });
    const r = await runPutBack(SHOW, SHOW, w.putBackDeps);
    expect(r.line).toContain("A copy of the damaged record was kept as Show VFR Fixer relinks damaged ");
    expect(w.clips[9]).toBe("/m/old.mp4");
    expect(w.disk.get(OLD(SHOW))).toBe(earlier(SHOW));
    expect(recordStatus(w.fsLike, SHOW)).toEqual({ waiting: 0, damaged: false, unopenable: null });
  });
});
