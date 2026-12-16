/**
 * Putting the originals back, against a stand-in project (clip id to media path). What counts as
 * put back is read from the project after the relink, so a retry after a partial put-back finishes.
 */
import { describe, it, expect } from "vitest";
import { runPutBack, PutBackDeps, AFTER_RELINK_TIMEOUT_MS } from "./conform-run";
import { parseRecord, filesSincePutBack, UNREADABLE_RECORD_LINE } from "../../shared/conform/record";

type Results = Record<string, { relinked: number; failed: number; errors: string[] }>;

/** A project whose clips sit on the given paths. relink moves every clip on `from` to `to`, except the stuck ones. */
function project(clips: Record<string, string>, stuck: string[] = []) {
  const state: Record<string, string> = { ...clips };
  const relink = async (_id: string, pairs: Array<{ from: string; to: string }>): Promise<Results> => {
    const out: Results = {};
    for (const p of pairs) {
      const r = { relinked: 0, failed: 0, errors: [] as string[] };
      for (const id of Object.keys(state)) {
        if (state[id] !== p.from) continue;
        if (stuck.indexOf(id) >= 0) {
          r.failed++;
          r.errors.push(`${id}: no`);
        } else {
          state[id] = p.to;
          r.relinked++;
        }
      }
      out[p.from] = r;
    }
    return out;
  };
  const readSourceItems = async (_id: string, paths: string[]) => Object.fromEntries(paths.map((x) => [x, Object.keys(state).filter((id) => state[id] === x)]));
  return { state, relink, readSourceItems };
}

const run1 = (relinks: Array<{ from: string; to: string; clips: string[] }>, made = "2026-11-30T05:00:00Z") => ({ made, mode: "in-place", relinks });
const recordOf = (...runs: any[]) => JSON.stringify({ version: 1, project: "/p/S.prproj", original: "/p/S.prproj", putBack: [], runs });

function deps(record: string, p: ReturnType<typeof project>, over: Partial<PutBackDeps> = {}) {
  const out = { written: "", saves: 0 };
  const d: PutBackDeps = {
    readRecord: () => record,
    writeRecord: (_p, t) => (out.written = t),
    exists: () => true,
    relink: p.relink,
    readSourceItems: p.readSourceItems,
    saveProject: async () => { out.saves++; },
    now: () => new Date("2026-11-30T07:00:00Z"),
    ...over,
  };
  return { d, out };
}

describe("putting the originals back", () => {
  it("relinks each copy to its original, saves, and notes it in the record", async () => {
    const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1", "2"] }]));
    const p = project({ 1: "/c/a CFR 30.mov", 2: "/c/a CFR 30.mov" });
    const asked: string[] = [];
    const { d, out } = deps(record, p, { relink: async (id, pairs) => { asked.push(JSON.stringify(pairs)); return p.relink(id, pairs); } });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(asked).toEqual(['[{"from":"/c/a CFR 30.mov","to":"/m/a.mp4","ids":["1","2"]}]']);
    expect(out.saves).toBe(1);
    expect(r.line).toBe("Put back. 2 clips play the original files again. The new file is still on disk.");
    expect(JSON.parse(out.written).putBack).toEqual([{ made: "2026-11-30T07:00:00.000Z", files: 1, restored: ["/m/a.mp4"], copies: [{ from: "/m/a.mp4", to: "/c/a CFR 30.mov" }] }]);
  });
  it("two files put back speak of the copies in the plural", async () => {
    const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1"] }, { from: "/m/b.mp4", to: "/c/b CFR 30.mov", clips: ["2"] }]));
    const p = project({ 1: "/c/a CFR 30.mov", 2: "/c/b CFR 30.mov" });
    const { d } = deps(record, p);
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(r.line).toBe("Put back. 2 clips play the original files again. The new files are still on disk.");
    // The new files left on disk, for Show them.
    expect(r.kept).toEqual(["/c/a CFR 30.mov", "/c/b CFR 30.mov"]);
  });
  it("a copy skipped because its original was replaced stays outstanding, and the button stays", async () => {
    const record = recordOf(
      { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a A.mov", clips: ["1"], stamp: "old" }] },
      { made: "2026-11-30T06:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a B.mov", clips: ["2"], stamp: "new" }] },
    );
    const p = project({ 1: "/c/a A.mov", 2: "/c/a B.mov" });
    const { d, out } = deps(record, p, { stampOf: () => "new" });
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(JSON.parse(out.written).putBack[0].copies).toEqual([{ from: "/m/a.mp4", to: "/c/a B.mov" }]);
    expect(filesSincePutBack(parseRecord(out.written)!)).toBe(1);
  });
  it("says so when there's no record", async () => {
    const { d } = deps("", project({}), { readRecord: () => null });
    expect((await runPutBack("x", "/p/S.prproj", d)).isError).toBe(true);
  });
});

describe("a partial put-back", () => {
  const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }, { from: "/m/b.mp4", to: "/c/b.mov", clips: ["2"] }, { from: "/m/c.mp4", to: "/c/c.mov", clips: ["3"] }]));
  it("marks only the files that fully went back, and keeps the rest waiting", async () => {
    // Clip 4 is recorded for b and won't move, so b is not back. (An unrecorded clip on a copy would be left alone instead.)
    const withFour = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }, { from: "/m/b.mp4", to: "/c/b.mov", clips: ["2", "4"] }, { from: "/m/c.mp4", to: "/c/c.mov", clips: ["3"] }]));
    const p = project({ 1: "/c/a.mov", 2: "/c/b.mov", 4: "/c/b.mov", 3: "/c/c.mov" }, ["4"]);
    const { d, out } = deps(withFour, p, { exists: (x) => x !== "/m/c.mp4" });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(JSON.parse(out.written).putBack).toEqual([{ made: "2026-11-30T07:00:00.000Z", files: 2, restored: ["/m/a.mp4"], copies: [{ from: "/m/a.mp4", to: "/c/a.mov" }] }]);
    expect(filesSincePutBack(parseRecord(out.written)!)).toBe(2);
    expect(r.line).toContain("still on the copy");
  });
  it("writes nothing when no file finished", async () => {
    const { d, out } = deps(record, project({ 1: "/c/a.mov" }, ["1"]));
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(out.written).toBe("");
  });
});

describe("put-back with two copies of one original", () => {
  const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }]), run1([{ from: "/m/a.mp4", to: "/c/a 2.mov", clips: ["2"] }], "2026-11-30T06:00:00Z"));
  it("lists the original as restored when both copies relinked", async () => {
    const { d, out } = deps(record, project({ 1: "/c/a.mov", 2: "/c/a 2.mov" }));
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(JSON.parse(out.written).putBack[0].restored).toEqual(["/m/a.mp4"]);
  });
  it("does not list it when one copy failed", async () => {
    const { d, out } = deps(record, project({ 1: "/c/a.mov", 2: "/c/a 2.mov" }, ["2"]));
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(out.written).toBe("");
    expect(r.line).toContain("still on the copy");
  });
  it("a retry after one copy failed finishes it, though the copy already put back relinks nothing", async () => {
    const p = project({ 1: "/c/a.mov", 2: "/c/a 2.mov" }, ["2"]);
    const first = deps(record, p);
    await runPutBack("/p/S.prproj", "/p/S.prproj", first.d);
    expect(first.out.written).toBe("");
    expect(p.state).toEqual({ 1: "/m/a.mp4", 2: "/c/a 2.mov" });
    // Clip 2 can be relinked now; clip 1 is already on the original, so its copy reports 0 relinked and 0 failed.
    const retry = deps(record, project(p.state));
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", retry.d);
    expect(JSON.parse(retry.out.written).putBack[0].restored).toEqual(["/m/a.mp4"]);
    expect(filesSincePutBack(parseRecord(retry.out.written)!)).toBe(0);
    expect(r.isError).toBe(false);
    expect(r.line).not.toContain("still on the copy");
  });
});

describe("put-back when the project save fails", () => {
  it("leaves the record untouched and still asks the user to save", async () => {
    const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }]));
    const { d, out } = deps(record, project({ 1: "/c/a.mov" }), { saveProject: async () => { throw new Error("no save."); } });
    await expect(runPutBack("/p/S.prproj", "/p/S.prproj", d)).rejects.toThrow("Save the project yourself.");
    expect(out.written).toBe("");
  });
});

describe("put-back counts only originals the project now points at", () => {
  const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1"] }]));
  it("nothing on the copy or the original is not restored, is named, and stays pending", async () => {
    const { d, out } = deps(record, project({ 1: "/x/relinked by hand.mov" }));
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(out.written).toBe("");
    expect(r.line).toContain("a CFR 30.mov has no clips pointing at it any more (moved or relinked by hand), so it was left alone.");
    expect(r.line).toContain("still on the copy");
    expect(r.isError).toBe(true);
  });
  it("a relink call that says nothing and a project that didn't change is not restored either", async () => {
    const p = project({ 1: "/c/a CFR 30.mov" });
    const { d, out } = deps(record, p, { relink: async () => ({}) });
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(out.written).toBe("");
  });
  it("a copy that relinked at least one clip with no failure is restored", async () => {
    const { d, out } = deps(record, project({ 1: "/c/a CFR 30.mov", 2: "/c/a CFR 30.mov", 3: "/c/a CFR 30.mov" }));
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(JSON.parse(out.written).putBack[0].restored).toEqual(["/m/a.mp4"]);
  });
  it("marks nothing when the look at the project fails, and says why", async () => {
    const { d, out } = deps(record, project({ 1: "/c/a CFR 30.mov" }), { readSourceItems: async () => { throw new Error("no answer"); } });
    await expect(runPutBack("/p/S.prproj", "/p/S.prproj", d)).rejects.toThrow(/didn't answer when the panel checked the project afterwards.*The project was not saved and nothing was marked as put back/);
    expect(out.written).toBe("");
    expect(out.saves).toBe(0);
  });
});

describe("a put-back relink that times out or is refused", () => {
  const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }, { from: "/m/b.mp4", to: "/c/b.mov", clips: ["2"] }]));
  const timeout = new Error("Premiere could not relink the clips: ExtendScript call timed out after 600000ms");
  it("reads back what went back with the long wait, records it, saves, then reports a plain error", async () => {
    // Premiere finished a.mp4 after the call gave up, and never got to b.mp4.
    const p = project({ 1: "/m/a.mp4", 2: "/c/b.mov" });
    const waits: Array<number | undefined> = [];
    const order: string[] = [];
    const { d, out } = deps(record, p, {
      relink: async () => { throw timeout; },
      readSourceItems: async (id, paths, t) => { waits.push(t); order.push("look"); return p.readSourceItems(id, paths); },
      saveProject: async () => { order.push("save"); },
      writeRecord: (_p, t) => { order.push("record"); out.written = t; },
    });
    await expect(runPutBack("/p/S.prproj", "/p/S.prproj", d)).rejects.toThrow("Premiere's put-back didn't finish cleanly (Premiere could not relink the clips: ExtendScript call timed out after 600000ms). The project was saved. 1 of 2 originals are back in place and noted, so the button stays only for the rest.");
    expect(waits).toEqual([AFTER_RELINK_TIMEOUT_MS]);
    expect(order).toEqual(["look", "save", "record"]);
    expect(JSON.parse(out.written).putBack[0].restored).toEqual(["/m/a.mp4"]);
  });
  it("with the read-back failing too, does not save, marks nothing and says to check the clips", async () => {
    const { d, out } = deps(record, project({}), { relink: async () => { throw timeout; }, readSourceItems: async () => { throw new Error("no answer"); } });
    await expect(runPutBack("/p/S.prproj", "/p/S.prproj", d)).rejects.toThrow(/The project was not saved and nothing was marked as put back\. Check the clips in the project\. If they use the originals, save the project; if not, close it without saving/);
    expect(out.saves).toBe(0);
    expect(out.written).toBe("");
  });
  it("a record that can't be written is reported and the button stays", async () => {
    const { d } = deps(record, project({ "1": "/c/a.mov" }), { writeRecord: () => { throw new Error("disk full"); } });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(r.isError).toBe(true);
    expect(r.line).toContain("couldn't be updated (disk full)");
  });
});

describe("a record with malformed entries", () => {
  it("is put back from the readable part, and the line says part of it couldn't be read", async () => {
    const good = run1([{ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1"] }]);
    const p = project({ "1": "/c/a CFR 30.mov" });
    const { d } = deps(recordOf({}, good), p);
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(p.state["1"]).toBe("/m/a.mp4");
    expect(r.line).toContain("Part of the record couldn't be read.");
  });
  it("a record with nothing readable says so instead of throwing", async () => {
    const p = project({});
    const { d } = deps(recordOf({}), p);
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(r.isError).toBe(true);
    expect(r.line).toContain("Part of the record couldn't be read.");
  });
});

describe("a damaged record", () => {
  it("is reported as damaged, not as no record, and nothing is relinked or written", async () => {
    const { d, out } = deps("{not json", project({}));
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(r).toEqual({ line: UNREADABLE_RECORD_LINE, isError: true });
    expect(out.saves).toBe(0);
    expect(out.written).toBe("");
  });
  it("a record with unreadable parts has a copy kept aside before the put-back is written over it", async () => {
    const good = run1([{ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1"] }]);
    const text = JSON.stringify({ version: 1, project: "/p/S.prproj", original: "/p/S.prproj", putBack: [], runs: [good, { nope: true }] });
    const order: string[] = [];
    // The default fake says every path exists, which would leave no free name for the aside file.
    const { d } = deps(text, project({ 1: "/c/a CFR 30.mov" }), {
      exists: (x) => !x.includes(" damaged "),
      copyFile: (a, b) => { order.push(`copy ${a} -> ${b}`); },
      writeRecord: (p) => { order.push("write " + p); },
    });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(order).toEqual(["copy /p/S VFR Fixer relinks.json -> /p/S VFR Fixer relinks damaged 2026-11-30T07-00-00Z.json", "write /p/S VFR Fixer relinks.json"]);
    expect(r.line).toContain("A copy of the damaged record was kept as S VFR Fixer relinks damaged 2026-11-30T07-00-00Z.json.");
  });
});

describe("a record that exists but can't be read", () => {
  it("is reported by name and is not taken for no record", async () => {
    const { deps } = (() => { const pr = project({}); return { deps: { readRecord: () => { throw new Error("EACCES: permission denied"); }, writeRecord: () => {}, exists: () => true, relink: pr.relink, readSourceItems: async () => ({}), saveProject: async () => {}, now: () => new Date() } as PutBackDeps }; })();
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", deps);
    expect(r.isError).toBe(true);
    expect(r.line).toContain("S VFR Fixer relinks.json");
    expect(r.line).toContain("EACCES");
    expect(r.line).not.toMatch(/no record/);
  });
});

describe("an original that is no longer the file that was conformed", () => {
  const entry = { from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"], stamp: "100:1" };
  const record = recordOf(run1([entry as any]));
  it("leaves the clips on the copy and says the original was changed or replaced", async () => {
    const p = project({ 1: "/c/a.mov" });
    const { d, out } = deps(record, p, { stampOf: () => "999:2" });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(p.state[1]).toBe("/c/a.mov");
    expect(out.saves).toBe(0);
    expect(out.written).toBe("");
    expect(r.isError).toBe(true);
    expect(r.line).toBe("The original a.mp4 was changed or replaced after the conform, so its clips were left on the copy. Nothing was put back.");
  });
  it("puts back the files that still match and leaves the changed one", async () => {
    const two = recordOf(run1([entry as any, { from: "/m/b.mp4", to: "/c/b.mov", clips: ["2"], stamp: "200:1" } as any]));
    const p = project({ 1: "/c/a.mov", 2: "/c/b.mov" });
    const { d } = deps(two, p, { stampOf: (x) => (x === "/m/a.mp4" ? "999:2" : "200:1") });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(p.state).toEqual({ 1: "/c/a.mov", 2: "/m/b.mp4" });
    expect(r.line).toContain("The original a.mp4 was changed or replaced");
  });
  it("puts back when the stamp is unchanged", async () => {
    const p = project({ 1: "/c/a.mov" });
    const { d } = deps(record, p, { stampOf: () => "100:1" });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(p.state[1]).toBe("/m/a.mp4");
    expect(r.isError).toBe(false);
  });
  it("keeps today's behaviour for a record with no stamps", async () => {
    const old = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }]));
    const p = project({ 1: "/c/a.mov" });
    const { d } = deps(old, p, { stampOf: () => "999:2" });
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(p.state[1]).toBe("/m/a.mp4");
  });
});

describe("put-back matches the recorded clips, not the counts", () => {
  const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1", "2"] }]));
  it("a recorded clip moved to a third file by hand keeps the original outstanding", async () => {
    // Clip 1 is on the copy and goes back. Clip 2 was moved to other media. Clip 9 was never recorded and already sits on the original.
    const { d, out } = deps(record, project({ 1: "/c/a.mov", 2: "/x/other.mov", 9: "/m/a.mp4" }));
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(out.written).toBe("");
    expect(r.line).toContain("1 clip of a.mp4 moved to other media by hand and was left alone.");
    expect(r.line).toContain("still on the copy");
  });
  it("is restored once every recorded clip is on the original", async () => {
    const { d, out } = deps(record, project({ 1: "/c/a.mov", 2: "/c/a.mov" }));
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(JSON.parse(out.written).putBack[0].restored).toEqual(["/m/a.mp4"]);
  });
  it("an older record with no clip IDs still goes by the counts", async () => {
    const old = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov" } as any]));
    const { d, out } = deps(old, project({ 1: "/c/a.mov" }));
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(JSON.parse(out.written).putBack[0].restored).toEqual(["/m/a.mp4"]);
  });
  it("an entry whose clip IDs were all invalid is not put back by path, and the record is called damaged", async () => {
    const bad = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: [12] as any }]));
    const p = project({ 1: "/c/a.mov", 2: "/c/a.mov" });
    let asked = 0;
    const { d, out } = deps(bad, p, { relink: async (id, pairs) => { asked += pairs.length; return p.relink(id, pairs); } });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(asked).toBe(0);
    expect(p.state).toEqual({ 1: "/c/a.mov", 2: "/c/a.mov" });
    expect(r.isError).toBe(true);
    expect(r.line).toContain("Part of the record couldn't be read.");
    expect(out.written).toBe("");
  });
});

describe("a copy path made again from another file", () => {
  it("only the latest run's stamp lets the copy go back", async () => {
    const record = recordOf(
      { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a CFR.mov", clips: ["1"], stamp: "A" }] },
      { made: "2026-11-30T06:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a CFR.mov", clips: ["1"], stamp: "B" }] },
    );
    // The original was replaced with the older file (stamp A) after the second copy was made from B.
    const p = project({ 1: "/c/a CFR.mov" });
    const { d, out } = deps(record, p, { stampOf: () => "A" });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(p.state[1]).toBe("/c/a CFR.mov");
    expect(out.written).toBe("");
    expect(r.line).toContain("changed or replaced");
  });
  it("still goes back when the original matches the latest stamp", async () => {
    const record = recordOf(
      { made: "2026-11-30T05:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a CFR.mov", clips: ["1"], stamp: "A" }] },
      { made: "2026-11-30T06:00:00Z", mode: "in-place", relinks: [{ from: "/m/a.mp4", to: "/c/a CFR.mov", clips: ["1"], stamp: "B" }] },
    );
    const p = project({ 1: "/c/a CFR.mov" });
    const { d } = deps(record, p, { stampOf: () => "B" });
    await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(p.state[1]).toBe("/m/a.mp4");
  });
});

describe("put-back reports what the project shows, not what Premiere's call said", () => {
  it("is an error, not a success, when Premiere says clips moved but they are still on the copy", async () => {
    const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }]));
    const p = project({ 1: "/c/a.mov" });
    // The call answers "1 relinked" but changes nothing.
    const { d, out } = deps(record, p, { relink: async () => ({ "/c/a.mov": { relinked: 1, failed: 0, errors: [] } }) });
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(r.isError).toBe(true);
    expect(r.line).not.toContain("Put back 1 file");
    expect(r.line).toContain("still on the copy");
    expect(out.written).toBe("");
  });
  it("is an error when only some files are back", async () => {
    const record = recordOf(run1([{ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }, { from: "/m/b.mp4", to: "/c/b.mov", clips: ["2"] }]));
    const { d } = deps(record, project({ 1: "/c/a.mov", 2: "/c/b.mov" }, ["2"]));
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", d);
    expect(r.isError).toBe(true);
    expect(r.line).toContain("Put back. 1 clip plays the original files again.");
  });
});
