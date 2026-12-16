import { describe, it, expect } from "vitest";
import { decodePaths, encodePaths, probeAll, scanKey, emptyProbes, forgetFailed, freshProbes, pathsToProbe, stillChecking, withProbe } from "./probe-cache";

const ok = { alpha: false, audioCodecs: ["aac"] };
const bad = { alpha: false, audioCodecs: null, failed: true };

describe("the source probes", () => {
  it("a failed probe is not kept, so the next scan asks again", () => {
    let s = withProbe(emptyProbes(), "/m/a.mp4", bad);
    expect(s.good).toEqual({});
    expect(s.failed.has("/m/a.mp4")).toBe(true);
    expect(pathsToProbe(["/m/a.mp4"], s)).toEqual(["/m/a.mp4"]);
    s = forgetFailed(s);
    expect(s.failed.size).toBe(0);
    expect(stillChecking(["/m/a.mp4"], s)).toBe(true);
  });
  it("a good answer is kept and not asked again", () => {
    const s = withProbe(emptyProbes(), "/m/a.mp4", ok);
    expect(pathsToProbe(["/m/a.mp4", "/m/b.mp4"], s)).toEqual(["/m/b.mp4"]);
  });
  it("is still checking until each path has an answer, good or failed", () => {
    let s = emptyProbes();
    expect(stillChecking(["/m/a.mp4", "/m/b.mp4"], s)).toBe(true);
    s = withProbe(s, "/m/a.mp4", bad);
    expect(stillChecking(["/m/a.mp4", "/m/b.mp4"], s)).toBe(true);
    s = withProbe(s, "/m/b.mp4", ok);
    expect(stillChecking(["/m/a.mp4", "/m/b.mp4"], s)).toBe(false);
  });
  it("a retry that works clears the failure", () => {
    const s = withProbe(withProbe(emptyProbes(), "/m/a.mp4", bad), "/m/a.mp4", ok);
    expect(s.failed.size).toBe(0);
    expect(s.good["/m/a.mp4"]).toEqual(ok);
  });
  it("a replaced file (new size or time) is asked again; an unchanged one is not", () => {
    const s = withProbe(withProbe(emptyProbes(), "/m/a.mov", ok, "100:1"), "/m/b.mov", ok, "200:5");
    const stamps: Record<string, string | null> = { "/m/a.mov": "900:2", "/m/b.mov": "200:5" };
    const fresh = freshProbes(s, (p) => stamps[p]);
    expect(pathsToProbe(["/m/a.mov", "/m/b.mov"], fresh)).toEqual(["/m/a.mov"]);
    expect(stillChecking(["/m/a.mov"], fresh)).toBe(true);
  });
  it("a file that can't be read now is asked again", () => {
    const s = withProbe(emptyProbes(), "/m/a.mov", ok, "100:1");
    expect(pathsToProbe(["/m/a.mov"], freshProbes(s, () => null))).toEqual(["/m/a.mov"]);
  });
});

describe("keys for a scan", () => {
  const a = { id: "1", path: "/m/a.mov", media: { frameRate: 30 } };
  it("changes when a rescan returns the same number of clips but other ones", () => {
    expect(scanKey([a])).not.toBe(scanKey([{ ...a, id: "2", path: "/m/b.mov" }]));
    expect(scanKey([a])).not.toBe(scanKey([{ ...a, media: { frameRate: 24 } }]));
    expect(scanKey([a])).toBe(scanKey([{ ...a }]));
  });
  it("round-trips a path with a newline in it", () => {
    const paths = ["/Media/shot\n2.mov", "/Media/b.mov"];
    expect(decodePaths(encodePaths(paths))).toEqual(paths);
  });
});

describe("probing every path", () => {
  it("reports a failed answer for a probe that throws, so nothing is left checking", async () => {
    const paths = ["/Media/shot\n2.mov", "/m/b.mov"];
    let s = emptyProbes();
    await probeAll(paths, async (p) => { if (p.includes("\n")) throw new Error("boom"); return ok; }, () => "1:1", (p, f, st) => { s = withProbe(s, p, f, st); }, () => true);
    expect(stillChecking(paths, s)).toBe(false);
    expect(s.failed.has("/Media/shot\n2.mov")).toBe(true);
    expect(s.good["/m/b.mov"]).toEqual(ok);
  });
});

describe("a source that changes while it is being probed", () => {
  it("is probed again, and the kept answer carries the stamp it was taken at", async () => {
    // The file changes during the first probe: its stamp is 1:1 before it and 2:2 after, then stays 2:2.
    let tick = 0;
    const stampOf = () => (tick < 2 ? (tick++, tick === 1 ? "1:1" : "2:2") : "2:2");
    let probes = 0;
    let s = emptyProbes();
    await probeAll(["/m/a.mp4"], async () => { probes++; return ok; }, stampOf, (p, f, st) => { s = withProbe(s, p, f, st); }, () => true);
    expect(probes).toBe(2);
    expect(s.stamps["/m/a.mp4"]).toBe("2:2");
    // The answer is still fresh against the file as it is now, so the panel isn't left on "Checking".
    expect(Object.keys(freshProbes(s, () => "2:2").good)).toEqual(["/m/a.mp4"]);
    expect(stillChecking(["/m/a.mp4"], freshProbes(s, () => "2:2"))).toBe(false);
  });
  it("counts the check as failed when the file keeps changing", async () => {
    let n = 0;
    let probes = 0;
    let s = emptyProbes();
    await probeAll(["/m/a.mp4"], async () => { probes++; return ok; }, () => `${n++}:1`, (p, f, st) => { s = withProbe(s, p, f, st); }, () => true);
    expect(probes).toBe(3);
    expect(s.failed.has("/m/a.mp4")).toBe(true);
    expect(stillChecking(["/m/a.mp4"], s)).toBe(false);
  });
});
