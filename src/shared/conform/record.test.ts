import { describe, it, expect } from "vitest";
import { pathWideAllowed, recordStatus, readRecordText, recordSummary, readRecord, DAMAGED_RECORD_LINE, parseRecord, addRun, putBackPairs, outstandingClipIds, markPutBack, filesSincePutBack, recordPath, recordFiles, hasRecord, readRecordFiles, mergeRecords, damagedAsidePath } from "./record";

const old = JSON.stringify({ made: "2026-11-30T05:22:40Z", project: "/p/S.prproj", original: "/p/S.prproj", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1"] }] });

describe("the relinks record", () => {
  it("lives next to the project", () => {
    expect(recordPath("/p/Show.prproj", () => false)).toBe("/p/Show VFR Fixer relinks.json");
  });
  it("reads the first build's shape and keeps it when a run is added", () => {
    const r = addRun(old, "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T06:00:00Z", mode: "in-place", relinks: [{ from: "/m/b.mp4", to: "/c/b CFR 30.mov", clips: ["2"] }] });
    expect(r.runs).toHaveLength(2);
    expect(filesSincePutBack(r)).toBe(2);
  });
  it("puts back every outstanding copy of each original, and lists originals that are gone", () => {
    let r = parseRecord(old)!;
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T06:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a CFR 30 (2).mov", clips: ["1"] }, { from: "/m/gone.mp4", to: "/c/g.mov", clips: ["3"] }] });
    const p = putBackPairs(r, (f) => f !== "/m/gone.mp4");
    expect(p.pairs).toEqual([{ from: "/c/a CFR 30.mov", to: "/m/a.mp4" }, { from: "/c/a CFR 30 (2).mov", to: "/m/a.mp4" }]);
    expect(p.missing).toEqual(["/m/gone.mp4"]);
  });
  it("after a put-back, nothing is waiting", () => {
    const r = markPutBack(parseRecord(old)!, "2026-11-30T07:00:00Z", 1);
    expect(filesSincePutBack(r)).toBe(0);
  });
  it("ignores text that isn't a record", () => {
    expect(parseRecord("nope")).toBeNull();
    expect(parseRecord(null)).toBeNull();
  });
  it("a partial put-back leaves the unfinished files waiting", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }, { from: "/m/b.mp4", to: "/c/b.mov", clips: ["2"] }] });
    r = markPutBack(r, "2026-11-30T07:00:00Z", 1, ["/m/a.mp4"]);
    expect(filesSincePutBack(r)).toBe(1);
    expect(putBackPairs(r, () => true).pairs).toEqual([{ from: "/c/b.mov", to: "/m/b.mp4" }]);
    r = markPutBack(r, "2026-11-30T08:00:00Z", 1, ["/m/b.mp4"]);
    expect(filesSincePutBack(r)).toBe(0);
  });
  it("a missing original stays waiting after a put-back of the others", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }, { from: "/m/gone.mp4", to: "/c/g.mov", clips: ["2"] }] });
    r = markPutBack(r, "2026-11-30T07:00:00Z", 1, ["/m/a.mp4"]);
    expect(filesSincePutBack(r)).toBe(1);
    expect(putBackPairs(r, (f) => f !== "/m/gone.mp4")).toEqual({ pairs: [], missing: ["/m/gone.mp4"], changed: [] });
    // The drive comes back: it can be put back now.
    expect(putBackPairs(r, () => true).pairs).toEqual([{ from: "/c/g.mov", to: "/m/gone.mp4" }]);
  });
  it("a file conformed again after its put-back is waiting again", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }] });
    r = markPutBack(r, "2026-11-30T07:00:00Z", 1, ["/m/a.mp4"]);
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T09:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a 2.mov", clips: ["1"] }] });
    expect(filesSincePutBack(r)).toBe(1);
  });
  it("an original relinked to two copies across runs has both outstanding, and is restored only when both went back", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }] });
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T06:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a 2.mov", clips: ["2"] }] });
    expect(putBackPairs(r, () => true).pairs).toEqual([{ from: "/c/a.mov", to: "/m/a.mp4" }, { from: "/c/a 2.mov", to: "/m/a.mp4" }]);
    expect(filesSincePutBack(r)).toBe(1);
    r = markPutBack(r, "2026-11-30T07:00:00Z", 2, ["/m/a.mp4"]);
    expect(filesSincePutBack(r)).toBe(0);
    expect(putBackPairs(r, () => true).pairs).toEqual([]);
  });
  it("copies made before an original's last put-back are not outstanding", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }] });
    r = markPutBack(r, "2026-11-30T07:00:00Z", 1, ["/m/a.mp4"]);
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", { made: "2026-11-30T09:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a 2.mov", clips: ["1"] }] });
    expect(putBackPairs(r, () => true).pairs).toEqual([{ from: "/c/a 2.mov", to: "/m/a.mp4" }]);
  });
});

describe("the record matches paths the way the relink does", () => {
  it("an original put back under another slash style and case is not waiting again", () => {
    const r = parseRecord(JSON.stringify({ version: 1, project: "C:\\P\\S.prproj", original: "C:\\P\\S.prproj",
      runs: [{ made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "C:\\Media\\a.mov", to: "D:\\CFR\\a.mov", clips: [] }] }],
      putBack: [{ made: "2026-11-30T06:00:00Z", files: 1, restored: ["c:/media/a.mov"] }] }))!;
    expect(filesSincePutBack(r)).toBe(0);
  });
  it("one original written two ways is one file with one copy to put back", () => {
    const r = parseRecord(JSON.stringify({ version: 1, project: "C:\\P\\S.prproj", original: "C:\\P\\S.prproj", putBack: [],
      runs: [{ made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "C:\\Media\\a.mov", to: "D:\\CFR\\a.mov", clips: [] }] },
        { made: "2026-11-30T06:00:00Z", mode: "in-place", relinks: [{ from: "c:/media/a.mov", to: "d:/cfr/a.mov", clips: [] }] }] }))!;
    expect(filesSincePutBack(r)).toBe(1);
    expect(putBackPairs(r, () => true).pairs).toEqual([{ from: "D:\\CFR\\a.mov", to: "C:\\Media\\a.mov" }]);
  });
});

describe("a record with malformed entries", () => {
  const good = { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }] };
  it("drops malformed runs and reports damage, and counting never throws", () => {
    const text = JSON.stringify({ runs: [{}, null, 5, good, { made: "2026-11-30T06:00:00Z", relinks: "no" }], putBack: [] });
    const { record, damaged } = readRecord(text);
    expect(damaged).toBe(true);
    expect(record!.runs).toHaveLength(1);
    expect(() => filesSincePutBack(record!)).not.toThrow();
    expect(filesSincePutBack(record!)).toBe(1);
    expect(DAMAGED_RECORD_LINE).toBe("Part of the record couldn't be read.");
  });
  it("a record whose runs are [{}] counts nothing instead of throwing", () => {
    const r = parseRecord('{"runs":[{}],"putBack":[]}')!;
    expect(() => filesSincePutBack(r)).not.toThrow();
    expect(filesSincePutBack(r)).toBe(0);
    expect(() => putBackPairs(r, () => true)).not.toThrow();
  });
  it("drops malformed relinks inside a good run, and malformed put-back entries", () => {
    const text = JSON.stringify({ runs: [{ ...good, relinks: [good.relinks[0], { from: "/m/b.mp4" }, "x"] }], putBack: [{}, { made: "2026-11-30T07:00:00Z", files: 1, restored: "no" }] });
    const { record, damaged } = readRecord(text);
    expect(damaged).toBe(true);
    expect(record!.runs[0].relinks).toHaveLength(1);
    expect(record!.putBack).toEqual([]);
  });
  it("a clean record is not damaged, and addRun does not keep malformed entries", () => {
    expect(readRecord(JSON.stringify({ runs: [good], putBack: [] })).damaged).toBe(false);
    const r = addRun(JSON.stringify({ runs: [{}, good], putBack: [] }), "/p/S.prproj", "/p/S.prproj", { ...good, made: "2026-11-30T09:00:00Z" });
    expect(r.runs).toHaveLength(2);
  });
});

describe("recordSummary", () => {
  it("never throws and says when part of the record was dropped", () => {
    expect(recordSummary('{"runs":[{}],"putBack":[]}')).toEqual({ waiting: 0, damaged: true });
    expect(recordSummary("nope")).toEqual({ waiting: 0, damaged: true });
    expect(recordSummary(null)).toEqual({ waiting: 0, damaged: false });
    expect(recordSummary(old)).toEqual({ waiting: 1, damaged: false });
  });
});

describe("a record that can't be read at all", () => {
  it("is damaged, not absent, for bad JSON, an empty file and a wrong top-level shape", () => {
    for (const t of ["{not json", "", "   ", "[]", "42", "null", '{"version":1}', '{"runs":"x"}']) {
      expect(readRecord(t), t).toEqual({ record: null, damaged: true });
    }
    expect(readRecord(null)).toEqual({ record: null, damaged: false });
  });
  it("is reported damaged by the summary", () => {
    expect(recordSummary("{not json")).toEqual({ waiting: 0, damaged: true });
  });
  it("is set aside under a name with the time, and never over a name already used", () => {
    const f = "/p/Show VFR Fixer relinks.json";
    const now = new Date("2026-12-07T20:46:27.123Z");
    expect(damagedAsidePath(f, now, () => false)).toBe("/p/Show VFR Fixer relinks damaged 2026-12-07T20-46-27Z.json");
    const first = "/p/Show VFR Fixer relinks damaged 2026-12-07T20-46-27Z.json";
    expect(damagedAsidePath(f, now, (p) => p === first)).toBe("/p/Show VFR Fixer relinks damaged 2026-12-07T20-46-27Z (2).json");
  });
});

describe("a record file that can't be opened", () => {
  const failing = (code: string) => ({ readFileSync: () => { const e: any = new Error(`${code}: nope`); e.code = code; throw e; } });
  it("only a file that does not exist means no record", () => {
    expect(readRecordText(failing("ENOENT"), "/p/S VFR Fixer relinks.json")).toBeNull();
    expect(() => readRecordText(failing("EACCES"), "/p/S VFR Fixer relinks.json")).toThrow(/EACCES/);
    expect(readRecordText({ readFileSync: () => "{}" }, "/p/x")).toBe("{}");
  });
  it("shows as unreadable for Put Back, naming the file, instead of as no record", () => {
    const none = recordStatus(failing("ENOENT"), "/p/S.prproj");
    expect(none).toEqual({ waiting: 0, damaged: false, unopenable: null });
    const locked = recordStatus(failing("EACCES"), "/p/S.prproj");
    expect(locked.unopenable).toMatch(/S VFR Fixer relinks\.json.*can't be opened.*EACCES/);
  });
});

describe("put back matches each copy's stamp on its own", () => {
  const run = (made: string, to: string, stamp?: string) => ({ made, mode: "in-place" as const, relinks: [{ from: "/m/a.mp4", to, clips: ["1"], ...(stamp ? { stamp } : {}) }] });
  const twoGenerations = () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", run("2026-11-30T05:00:00Z", "/c/a CFR A.mov", "100:1"));
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", run("2026-12-01T05:00:00Z", "/c/a CFR B.mov", "200:2"));
    return r;
  };
  it("puts back the copy made from the file now at the original path, and leaves the stale one", () => {
    const p = putBackPairs(twoGenerations(), () => true, () => "200:2");
    expect(p.pairs).toEqual([{ from: "/c/a CFR B.mov", to: "/m/a.mp4" }]);
    expect(p.changed).toEqual(["/m/a.mp4"]);
  });
  it("leaves every copy when none matches, as before", () => {
    const p = putBackPairs(twoGenerations(), () => true, () => "300:3");
    expect(p.pairs).toEqual([]);
    expect(p.changed).toEqual(["/m/a.mp4"]);
  });
  it("a copy with no recorded stamp is still put back", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", run("2026-11-30T05:00:00Z", "/c/a CFR A.mov"));
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", run("2026-12-01T05:00:00Z", "/c/a CFR B.mov", "200:2"));
    expect(putBackPairs(r, () => true, () => "999:9").pairs).toEqual([{ from: "/c/a CFR A.mov", to: "/m/a.mp4" }]);
  });
  it("all copies go back when they all match", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", run("2026-11-30T05:00:00Z", "/c/a CFR A.mov", "200:2"));
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", run("2026-12-01T05:00:00Z", "/c/a CFR B.mov", "200:2"));
    const p = putBackPairs(r, () => true, () => "200:2");
    expect(p.pairs).toHaveLength(2);
    expect(p.changed).toEqual([]);
  });
});

describe("a copy path reused for another original", () => {
  const run = (made: string, from: string, to: string, clips: string[]) => ({ made, mode: "in-place", relinks: [{ from, to, clips }] });
  it("puts a reused copy back to the original of the latest run only", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", run("2026-12-01T05:00:00Z", "/m/a.mp4", "/c/copy.mov", ["1"]));
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", run("2026-12-02T05:00:00Z", "/m/b.mp4", "/c/copy.mov", ["2"]));
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", run("2026-12-03T05:00:00Z", "/m/a.mp4", "/c/copy.mov", ["3"]));
    expect(putBackPairs(r, () => true).pairs).toEqual([{ from: "/c/copy.mov", to: "/m/a.mp4" }]);
    expect(filesSincePutBack(r)).toBe(1);
    expect(outstandingClipIds(r, "/m/b.mp4", "/c/copy.mov")).toEqual([]);
  });
  it("keeps the earlier original when the later run is the one that made another copy", () => {
    let r = addRun(null, "/p/S.prproj", "/p/S.prproj", run("2026-12-01T05:00:00Z", "/m/a.mp4", "/c/one.mov", ["1"]));
    r = addRun(JSON.stringify(r), "/p/S.prproj", "/p/S.prproj", run("2026-12-02T05:00:00Z", "/m/b.mp4", "/c/two.mov", ["2"]));
    expect(putBackPairs(r, () => true).pairs).toEqual([{ from: "/c/one.mov", to: "/m/a.mp4" }, { from: "/c/two.mov", to: "/m/b.mp4" }]);
  });
});

describe("a clip ID that isn't text", () => {
  const text = (clips: any) => JSON.stringify({ version: 1, project: "/p/S.prproj", original: "/p/S.prproj", putBack: [], runs: [{ made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a.mov", clips }] }] });
  it("marks the record damaged, and keeps the IDs that are text", () => {
    const r = readRecord(text(["1", 12]));
    expect(r.damaged).toBe(true);
    expect(r.record!.runs[0].relinks[0].clips).toEqual(["1"]);
    expect(r.record!.runs[0].relinks[0].pathWide).toBeUndefined();
  });
  it("leaves a good list undamaged and not path-wide", () => {
    const r = readRecord(text(["1", "2"]));
    expect(r.damaged).toBe(false);
    expect(pathWideAllowed(r.record!, "/m/a.mp4", "/c/a.mov")).toBe(false);
  });
  it("allows path-wide relinking only for an entry that never had a clips field, and keeps that after a round trip", () => {
    const old = readRecord(text(undefined)).record!;
    expect(pathWideAllowed(old, "/m/a.mp4", "/c/a.mov")).toBe(true);
    const again = readRecord(JSON.stringify(old)).record!;
    expect(pathWideAllowed(again, "/m/a.mp4", "/c/a.mov")).toBe(true);
    expect(pathWideAllowed(readRecord(text([])).record!, "/m/a.mp4", "/c/a.mov")).toBe(false);
  });
});

describe("the record's name after the rename to VFR Fixer (0.70)", () => {
  const OLD = "/p/Show VFR Scanner relinks.json";
  const NEW = "/p/Show VFR Fixer relinks.json";
  const run = (made: string, from: string, to: string) => ({ made, mode: "in-place", relinks: [{ from, to, clips: ["1"] }] });
  const rec = (runs: any[], putBack: any[] = []) => JSON.stringify({ version: 1, project: "/p/Show.prproj", original: "/p/Show.prproj", runs, putBack });
  const reader = (files: Record<string, string>) => (f: string) => (f in files ? files[f] : null);

  it("a new record gets the new name", () => {
    expect(recordFiles("/p/Show.prproj", () => false)).toMatchObject({ write: NEW, read: [] });
    expect(hasRecord("/p/Show.prproj", () => false)).toBe(false);
  });
  it("a project with only an old record keeps using it, so it never gets a second one", () => {
    expect(recordFiles("/p/Show.prproj", (f) => f === OLD)).toMatchObject({ write: OLD, read: [OLD] });
    expect(hasRecord("/p/Show.prproj", (f) => f === OLD)).toBe(true);
    const r = readRecordFiles("/p/Show.prproj", reader({ [OLD]: rec([run("2026-12-01T00:00:00Z", "/m/a.mp4", "/c/a.mov")]) }));
    expect(r.file).toBe(OLD);
    expect(parseRecord(r.text)!.runs).toHaveLength(1);
  });
  it("on Windows the names follow the project's own path", () => {
    expect(recordFiles("C:\\Jobs\\Show.prproj", (f) => f === "C:\\Jobs\\Show VFR Scanner relinks.json").write).toBe("C:\\Jobs\\Show VFR Scanner relinks.json");
    expect(recordPath("C:\\Jobs\\Show.PRPROJ", () => false)).toBe("C:\\Jobs\\Show VFR Fixer relinks.json");
  });
  it("with both there, both are read as one, oldest first, each entry once, and the new one is written", () => {
    const a = run("2026-12-01T00:00:00Z", "/m/a.mp4", "/c/a.mov");
    const b = run("2026-12-02T00:00:00Z", "/m/b.mp4", "/c/b.mov");
    const c = run("2026-12-03T00:00:00Z", "/m/c.mp4", "/c/c.mov");
    // The new file already holds a (copied from the old one when it was first written) and c; an earlier build then added b to the old one.
    const r = readRecordFiles("/p/Show.prproj", reader({ [OLD]: rec([a, b]), [NEW]: rec([a, c], [{ made: "2026-12-03T01:00:00Z", files: 1, restored: ["/m/c.mp4"] }]) }));
    expect(r.file).toBe(NEW);
    expect(r.damaged).toEqual([]);
    const m = parseRecord(r.text)!;
    expect(m.runs.map((x) => x.made)).toEqual([a.made, b.made, c.made]);
    expect(m.putBack).toHaveLength(1);
    expect(putBackPairs(m, () => true).pairs.map((p) => p.from).sort()).toEqual(["/c/a.mov", "/c/b.mov"]);
  });
  it("merging what was merged before adds nothing", () => {
    const x = parseRecord(rec([run("2026-12-01T00:00:00Z", "/m/a.mp4", "/c/a.mov")]))!;
    const once = mergeRecords(x, x);
    expect(mergeRecords(once, x)).toEqual(once);
    expect(once.runs).toHaveLength(1);
  });
  it("with both there and one damaged, the other is the record and the damaged file is named", () => {
    const good = rec([run("2026-12-01T00:00:00Z", "/m/a.mp4", "/c/a.mov")]);
    const r = readRecordFiles("/p/Show.prproj", reader({ [OLD]: good, [NEW]: "{not json" }));
    expect(r.file).toBe(NEW);
    expect(r.damaged).toEqual([NEW]);
    expect(parseRecord(r.text)!.runs).toHaveLength(1);
  });
  it("Put Back's status counts an old record, a new one, and both", () => {
    const fsOf = (files: Record<string, string>) => ({ readFileSync: (f: string) => { if (f in files) return files[f]; const e: any = new Error("ENOENT: none"); e.code = "ENOENT"; throw e; } });
    const a = rec([run("2026-12-01T00:00:00Z", "/m/a.mp4", "/c/a.mov")]);
    const b = rec([run("2026-12-02T00:00:00Z", "/m/b.mp4", "/c/b.mov")]);
    expect(recordStatus(fsOf({ [OLD]: a }), "/p/Show.prproj").waiting).toBe(1);
    expect(recordStatus(fsOf({ [NEW]: b }), "/p/Show.prproj").waiting).toBe(1);
    expect(recordStatus(fsOf({ [OLD]: a, [NEW]: b }), "/p/Show.prproj")).toEqual({ waiting: 2, damaged: false, unopenable: null });
  });
});
