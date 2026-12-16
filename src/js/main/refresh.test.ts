import { describe, it, expect } from "vitest";
import { refreshSources, refreshWithMemory, applyRefined, CHANGED_LINE, NOT_VFR_LINE } from "./refresh";
import { emptyProbes, withProbe } from "./probe-cache";
import type { MediaDetails, ScanResult } from "../../shared/types";

const details = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: null, transfer: null, matrix: null, hdrFormat: null,
  frameRate: 30, frameRateOriginal: null, frameRateMin: 20, frameRateMax: 30, frameRateMode: "VFR", frameCount: 100, durationSec: 3.3,
  rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (id: string, path: string): ScanResult => ({ id, name: path, binPath: "P", mediaKind: "movie", frameRate: "30", reason: "", tagged: true, selected: true, projectId: "p", path, media: details() });
const good = { alpha: false, audioCodecs: ["aac"] };

describe("refreshing the sources when a run starts", () => {
  it("leaves unchanged files alone and probes nothing", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const asked: string[] = [];
    const r = await refreshSources([row("1", "/m/a.mp4")], probes, { stampOf: () => "10:1", probeSource: async (p) => { asked.push(p); return good; }, readDetails: async () => details() });
    expect(asked).toEqual([]);
    expect(r.changed).toEqual([]);
    expect(r.probes).toBe(probes);
    expect(r.stamps).toEqual({ "/m/a.mp4": "10:1" });
  });
  it("probes and reads again a file replaced since, and keeps the new stamp with the answer", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const alpha = { alpha: true, audioCodecs: [] };
    const r = await refreshSources([row("1", "/m/a.mp4"), row("2", "/m/a.mp4")], probes, { stampOf: () => "99:7", probeSource: async () => alpha, readDetails: async () => details({ frameRate: 24, durationSec: 9 }) });
    expect(r.changed).toEqual(["/m/a.mp4"]);
    expect(r.probes.good["/m/a.mp4"]).toBe(alpha);
    expect(r.probes.stamps["/m/a.mp4"]).toBe("99:7");
    expect(r.rows.map((x) => x.media!.frameRate)).toEqual([24, 24]);
  });
  it("a changed file whose probe fails is left unchecked, and one MediaInfo can't read is listed as unreadable", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const r = await refreshSources([row("1", "/m/a.mp4")], probes, { stampOf: () => "99:7", probeSource: async () => { throw new Error("x"); }, readDetails: async () => undefined });
    expect("/m/a.mp4" in r.probes.good).toBe(false);
    expect(r.probes.failed.has("/m/a.mp4")).toBe(true);
    expect(r.unreadable).toEqual({ "/m/a.mp4": CHANGED_LINE });
    expect(r.rows[0].media!.frameRate).toBe(30);
  });
  it("a file that can't be looked at now counts as changed", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const r = await refreshSources([row("1", "/m/a.mp4")], probes, { stampOf: () => null, probeSource: async () => ({ alpha: false, audioCodecs: null, failed: true }), readDetails: async () => undefined });
    expect(r.changed).toEqual(["/m/a.mp4"]);
  });
});

describe("a refreshed file that is no longer variable frame rate", () => {
  it("is listed as not VFR with a plain line, and its details are still refreshed", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const r = await refreshSources([row("1", "/m/a.mp4")], probes, { stampOf: () => "99:7", probeSource: async () => good, readDetails: async () => details(), readScan: async () => ({ details: details({ frameRateMode: "CFR", frameRate: 30 }), isVfr: false }) });
    expect(r.notVfr).toEqual({ "/m/a.mp4": NOT_VFR_LINE });
    expect(NOT_VFR_LINE).toBe("It is no longer variable frame rate, so it was left alone.");
    expect(r.rows[0].media!.frameRateMode).toBe("CFR");
  });
  it("stays in the run when it is still VFR, and an unchanged file is not read at all", async () => {
    const probes = withProbe(withProbe(emptyProbes(), "/m/a.mp4", good, "10:1"), "/m/b.mp4", good, "20:1");
    const read: string[] = [];
    const r = await refreshSources([row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], probes, { stampOf: (p) => (p === "/m/a.mp4" ? "99:7" : "20:1"), probeSource: async () => good, readDetails: async () => details(), readScan: async (p) => { read.push(p); return { details: details(), isVfr: true }; } });
    expect(r.notVfr).toEqual({});
    expect(read).toEqual(["/m/a.mp4"]);
  });
});

describe("Stop during the refresh", () => {
  it("probes no more files once Stop was clicked, and says so", async () => {
    const probes = withProbe(withProbe(emptyProbes(), "/m/a.mp4", good, "10:1"), "/m/b.mp4", good, "20:1");
    const asked: string[] = [];
    let stop = false;
    const r = await refreshSources([row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], probes, {
      stampOf: () => "99:7", probeSource: async (p) => { asked.push(p); stop = true; return good; }, readDetails: async () => details(), isCancelled: () => stop,
    });
    expect(asked).toEqual(["/m/a.mp4"]);
    expect(r.cancelled).toBe(true);
  });
  it("is not cancelled when Stop was never clicked", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const r = await refreshSources([row("1", "/m/a.mp4")], probes, { stampOf: () => "99:7", probeSource: async () => good, readDetails: async () => details(), isCancelled: () => false });
    expect(r.cancelled).toBe(false);
  });
});

describe("a second attempt after a refresh found a changed file", () => {
  const first = async (readScan: any, refined = {}) => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const deps = { stampOf: () => "99:7", probeSource: async () => good, readDetails: async () => undefined, readScan };
    const a = await refreshWithMemory([row("1", "/m/a.mp4")], probes, refined, deps);
    // What the panel keeps between attempts: the new probes and what was learned.
    const b = await refreshWithMemory([row("1", "/m/a.mp4")], a.refreshed.probes, a.refined, { ...deps, readScan: async () => { throw new Error("must not read again"); } });
    return { a, b };
  };
  it("still skips a file that became constant frame rate, and plans from its refreshed details", async () => {
    const { a, b } = await first(async () => ({ details: details({ frameRateMode: "CFR", frameRate: 30 }), isVfr: false }));
    expect(a.refreshed.notVfr).toEqual({ "/m/a.mp4": NOT_VFR_LINE });
    expect(b.refreshed.changed).toEqual([]);
    expect(b.refreshed.notVfr).toEqual({ "/m/a.mp4": NOT_VFR_LINE });
    expect(b.refreshed.rows[0].media!.frameRateMode).toBe("CFR");
  });
  it("still skips a changed file that could not be read", async () => {
    const { b } = await first(async () => ({ details: undefined, isVfr: true }));
    expect(b.refreshed.unreadable).toEqual({ "/m/a.mp4": CHANGED_LINE });
    expect(b.refreshed.rows[0].media!.frameRateMode).toBe("VFR");
  });
  it("uses the refreshed details of a file that is still VFR", async () => {
    const { b } = await first(async () => ({ details: details({ frameRate: 24, durationSec: 9 }), isVfr: true }));
    expect(b.refreshed.notVfr).toEqual({});
    expect(b.refreshed.rows[0].media!.frameRate).toBe(24);
  });
  it("forgets what it learned once the file changes again", () => {
    const refined = { "/m/a.mp4": { stamp: "99:7", kind: "notVfr" as const, details: details({ frameRate: 24 }) } };
    const out = applyRefined([row("1", "/m/a.mp4")], refined, { "/m/a.mp4": "100:1" });
    expect(out.notVfr).toEqual({});
    expect(out.rows[0].media!.frameRate).toBe(30);
  });
});

describe("details from the scan carry the stamp they were read at", () => {
  const scanned = (id: string, path: string, stamp: string | null): ScanResult => ({ ...row(id, path), mediaStamp: stamp });
  it("reads MediaInfo again when the file changed since the scan, though the probe's stamp matches", async () => {
    // The probe was taken after the file was replaced, so it matches now; the scan's details are from the old file.
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "99:7");
    const read: string[] = [];
    const r = await refreshSources([scanned("1", "/m/a.mp4", "10:1")], probes, { stampOf: () => "99:7", probeSource: async () => good, readDetails: async (p) => { read.push(p); return details({ frameRate: 24 }); } });
    expect(read).toEqual(["/m/a.mp4"]);
    expect(r.changed).toEqual(["/m/a.mp4"]);
    expect(r.rows[0].media!.frameRate).toBe(24);
    expect(r.rows[0].mediaStamp).toBe("99:7");
  });
  it("leaves a file alone when it still has the stamp from the scan", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "10:1");
    const read: string[] = [];
    const r = await refreshSources([scanned("1", "/m/a.mp4", "10:1")], probes, { stampOf: () => "10:1", probeSource: async () => good, readDetails: async (p) => { read.push(p); return details(); } });
    expect(read).toEqual([]);
    expect(r.changed).toEqual([]);
  });
  it("a second attempt at the same stamp doesn't read it again", async () => {
    const probes = withProbe(emptyProbes(), "/m/a.mp4", good, "99:7");
    let reads = 0;
    const d = { stampOf: () => "99:7", probeSource: async () => good, readDetails: async () => { reads++; return details({ frameRate: 24 }); } };
    const first = await refreshWithMemory([scanned("1", "/m/a.mp4", "10:1")], probes, {}, d);
    const second = await refreshWithMemory([scanned("1", "/m/a.mp4", "10:1")], first.refreshed.probes, first.refined, d);
    expect(reads).toBe(1);
    expect(second.refreshed.rows[0].media!.frameRate).toBe(24);
  });
});
