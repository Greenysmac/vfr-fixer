/**
 * Tags on relinked clips (C1 to C4): a conform takes the panel's own tag off the clips it relinked, notes what came off
 * in the record, and Put the originals back writes it back. Run against stand-ins for Premiere and the run's deps.
 */
import { describe, it, expect, afterEach } from "vitest";
import * as fc from "fast-check";
import { runConformJob, runPutBack, RunDeps, PutBackDeps, FileStatus, tagsBackLine } from "./conform-run";
import { finishedCard, tagsRow } from "./guide";
import { tagLabelsFor } from "./ConformPanel";
import { buildPlan } from "../../shared/conform/plan";
import { M1_MAX } from "../../shared/conform/fixtures";
import { readRecord, outstandingTags } from "../../shared/conform/record";
import type { RemovedTag } from "../../shared/conform/record";
import { formatVfrTag, removeVfrTag, restoreVfrTag } from "../../shared/utils";
import { applyVfrTags, removePanelTags, restorePanelTags } from "../../jsx/ppro/ppro";
import type { MediaDetails, ScanResult, UndoBatch } from "../../shared/types";

const TAG = "[VFR] [PremiereVFRScannerTag]";

// --- The run ---

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const goodOut = md({ frameRateMode: "CFR", frameRate: 30, frameRateMin: null, frameRateMax: null, durationSec: 6.9, bitDepth: 10, chroma: "4:2:2", format: "ProRes" });
const row = (id: string, path: string): ScanResult => ({ id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "/p/Show.prproj", path, media: md() });
const settings = { codec: "prores" as const, destination: "/Volumes/Media/CFR", layout: "flat" as const, includeInUse: true };

/** Clips by ID and the path each one plays. Relink moves every clip on `from` to `to`, except the refused files. */
function world(clips: Record<string, string>, refuse: string[] = []) {
  const log: string[] = [];
  const files = new Set<string>(["/p/Show.prproj"]);
  const state: Record<string, string> = { ...clips };
  let written = "";
  const deps: RunDeps = {
    encode: async (_p, out) => { files.add(out); return null; },
    readDetails: async () => goodOut,
    addMetadata: null,
    exists: (p) => files.has(p),
    moveIntoPlace: (a, b) => { files.delete(a); files.add(b); return { ok: true }; },
    saveProject: async (id) => { log.push("save " + id); },
    copyFile: (a, b) => { files.add(b); },
    saveProjectAs: async (_id, p) => { log.push("saveAs " + p); return { projectId: p, name: "dup" }; },
    relink: async (id, pairs) => {
      log.push("relink " + id);
      const out: Record<string, { relinked: number; failed: number; errors: string[] }> = {};
      for (const x of pairs) {
        out[x.from] = { relinked: 0, failed: 0, errors: [] };
        for (const c of Object.keys(state)) {
          if (state[c] !== x.from) continue;
          if (refuse.indexOf(x.from) >= 0) out[x.from].failed++;
          else { state[c] = x.to; out[x.from].relinked++; }
        }
      }
      return out;
    },
    readSourceItems: async (_id, paths) => Object.fromEntries(paths.map((x) => [x, Object.keys(state).filter((c) => state[c] === x)])),
    readRecord: () => null,
    writeRecord: (p, t) => { log.push("record " + p); written = t; },
    now: () => new Date("2026-12-12T05:00:00Z"),
  };
  return { deps, log, state, written: () => written };
}

const tagOf = (clip: string, labelBefore = 4, labelAfter = 4, field = "comment"): RemovedTag => ({ clip, field, tag: TAG + " ", labelBefore, labelAfter });

describe("a conform takes the panel's tag off the clips it relinked", () => {
  it("asks only for the relinked clips, after the relink and before the save, and records what came off", async () => {
    const plans = buildPlan({ results: [row("n1", "/m/a.mp4"), row("n2", "/m/a.mp4"), row("n3", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
    const w = world({ n1: "/m/a.mp4", n2: "/m/a.mp4", n3: "/m/b.mp4" }, ["/m/b.mp4"]);
    const asked: string[][] = [];
    w.deps.removeTags = async (_id, items) => {
      w.log.push("untag");
      asked.push(items.map((i) => i.nodeId));
      return [tagOf("n1"), { ...tagOf("n2"), tag: TAG }];
    };
    let last: FileStatus[] = [];
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, w.deps, (s) => (last = s));
    // n3 stayed on its VFR file (its relink was refused), so it keeps its tag.
    expect(asked).toEqual([["n1", "n2"]]);
    const i = w.log.indexOf("untag");
    expect(w.log.indexOf("relink /p/Show.prproj")).toBeLessThan(i);
    expect(i).toBeLessThan(w.log.lastIndexOf("save /p/Show.prproj"));
    expect(i).toBeLessThan(w.log.findIndex((l) => l.startsWith("record")));
    // One save before the backup, one after the relink: no save was added.
    expect(w.log.filter((l) => l.startsWith("save")).length).toBe(2);
    expect(out.tagsRemoved).toBe(2);
    const entry = JSON.parse(w.written()).runs[0].relinks[0];
    expect(entry.clips).toEqual(["n1", "n2"]);
    expect(entry.tags).toEqual([tagOf("n1"), { ...tagOf("n2"), tag: TAG }]);
    expect(last.find((s) => s.source === "/m/a.mp4")!.detail).toBe("2 clips relinked.");
  });

  it("passes a label record only for a clip in the panel's undo record, and none for the others", async () => {
    const plans = buildPlan({ results: [row("n1", "/m/a.mp4"), row("n2", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const w = world({ n1: "/m/a.mp4", n2: "/m/a.mp4" });
    let got: Array<{ nodeId: string; label?: { original: number; applied: number } }> = [];
    w.deps.removeTags = async (_id, items) => { got = items; return []; };
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", tagLabels: { n1: { original: 0, applied: 6 } } }, w.deps, () => {});
    expect(got).toEqual([{ nodeId: "n1", label: { original: 0, applied: 6 } }, { nodeId: "n2" }]);
  });

  it("a clip that moved but wasn't in the scan gets no label record, even under the same ID", async () => {
    const plans = buildPlan({ results: [row("n1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const w = world({ n1: "/m/a.mp4", n9: "/m/a.mp4" });
    let got: Array<{ nodeId: string; label?: { original: number; applied: number } }> = [];
    w.deps.removeTags = async (_id, items) => { got = items; return []; };
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place", tagLabels: { n9: { original: 0, applied: 6 } } }, w.deps, () => {});
    expect(got).toEqual([{ nodeId: "n1" }, { nodeId: "n9" }]);
  });

  it("duplicate mode: the tags come off in the new project only", async () => {
    const plans = buildPlan({ results: [row("n1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const w = world({ n1: "/m/a.mp4" });
    const where: string[] = [];
    w.deps.removeTags = async (id) => { where.push(id); return [tagOf("n1")]; };
    await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "duplicate" }, w.deps, () => {});
    expect(where).toEqual(["/p/Show_linked to CFR media.prproj"]);
  });

  it("a failed removal doesn't fail the run: the files are relinked, saved and recorded, with no tags", async () => {
    const plans = buildPlan({ results: [row("n1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const w = world({ n1: "/m/a.mp4" });
    w.deps.removeTags = async () => { throw new Error("Premiere could not take the tags off the relinked clips: timed out"); };
    let last: FileStatus[] = [];
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, w.deps, (s) => (last = s));
    expect(last[0].state).toBe("relinked");
    expect(last[0].detail).toBe("1 clip relinked.");
    expect(out.tagsRemoved).toBe(0);
    expect(w.log.filter((l) => l.startsWith("save")).length).toBe(2);
    expect(JSON.parse(w.written()).runs[0].relinks[0].tags).toBeUndefined();
  });

  it("with no tags taken off, the record entry has no tags and the count is 0", async () => {
    const plans = buildPlan({ results: [row("n1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
    const w = world({ n1: "/m/a.mp4" });
    w.deps.removeTags = async () => [];
    const out = await runConformJob({ plans, projectId: "/p/Show.prproj", projectPath: "/p/Show.prproj", mode: "in-place" }, w.deps, () => {});
    expect(out.tagsRemoved).toBe(0);
    expect("tags" in JSON.parse(w.written()).runs[0].relinks[0]).toBe(false);
  });
});

describe("the undo record's labels", () => {
  const batch: UndoBatch = {
    timestamp: 1,
    items: [
      { id: "n1", nodeId: "n1", projectId: "/p/Show.prproj", metadataField: "comment", originalValue: "", labelApplied: true, originalLabel: 2, appliedLabel: 6 },
      { id: "n2", nodeId: "n2", projectId: "/p/Show.prproj", metadataField: "comment", originalValue: "", labelApplied: false, originalLabel: -1 },
      { id: "n3", nodeId: "n3", projectId: "/p/Other.prproj", metadataField: "comment", originalValue: "", labelApplied: true, originalLabel: 1, appliedLabel: 6 },
      { id: "n4", nodeId: "n4", projectId: "/p/Show.prproj", metadataField: "comment", originalValue: "", labelApplied: true, originalLabel: -1, appliedLabel: 6 },
      { id: "n5", nodeId: "n5", projectId: "/p/Show.prproj", metadataField: "comment", originalValue: "", labelApplied: true, originalLabel: 3 },
    ],
  };
  it("are only those of the project, with a label known from before and the label Tag set", () => {
    expect(tagLabelsFor(batch, "/p/Show.prproj")).toEqual({ n1: { original: 2, applied: 6 } });
  });
  it("are none without an undo record", () => {
    expect(tagLabelsFor(null, "/p/Show.prproj")).toEqual({});
  });
});

// --- Put back ---

const recordWith = (entry: any) => JSON.stringify({ version: 1, project: "/p/S.prproj", original: "/p/S.prproj", putBack: [], runs: [{ made: "2026-12-12T05:00:00Z", mode: "in-place", relinks: [entry] }] });

function putBackWorld(record: string, clips: Record<string, string>, over: Partial<PutBackDeps> = {}) {
  const state: Record<string, string> = { ...clips };
  const log: string[] = [];
  const d: PutBackDeps = {
    readRecord: () => record,
    writeRecord: () => log.push("record"),
    exists: () => true,
    relink: async (_id, pairs) => {
      const out: Record<string, { relinked: number; failed: number; errors: string[] }> = {};
      for (const p of pairs) {
        out[p.from] = { relinked: 0, failed: 0, errors: [] };
        for (const c of Object.keys(state)) if (state[c] === p.from && (!p.ids || p.ids.indexOf(c) >= 0)) { state[c] = p.to; out[p.from].relinked++; }
      }
      return out;
    },
    readSourceItems: async (_id, paths) => Object.fromEntries(paths.map((x) => [x, Object.keys(state).filter((c) => state[c] === x)])),
    saveProject: async () => { log.push("save"); },
    now: () => new Date("2026-12-12T07:00:00Z"),
    ...over,
  };
  return { d, log, state };
}

describe("Put the originals back writes the tags back", () => {
  it("on the clips it relinked to the VFR file, before the save, and says so", async () => {
    const record = recordWith({ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1", "2"], tags: [tagOf("1", 4, 0), tagOf("2")] });
    const w = putBackWorld(record, { 1: "/c/a CFR 30.mov", 2: "/c/a CFR 30.mov" });
    let given: RemovedTag[] = [];
    w.d.restoreTags = async (_id, tags) => { w.log.push("tags"); given = tags; return 2; };
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", w.d);
    expect(given).toEqual([tagOf("1", 4, 0), tagOf("2")]);
    expect(w.log).toEqual(["tags", "save", "record"]);
    expect(r.line).toBe("Put back. 2 clips play the original files again. The new file is still on disk. The [VFR] mark is back on 2 clips.");
    expect(r.isError).toBe(false);
  });

  it("not on a clip that stayed on the copy", async () => {
    const record = recordWith({ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1"], tags: [tagOf("1"), tagOf("7")] });
    const w = putBackWorld(record, { 1: "/c/a CFR 30.mov", 7: "/c/a CFR 30.mov" });
    let given: RemovedTag[] = [];
    w.d.restoreTags = async (_id, tags) => { given = tags; return tags.length; };
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", w.d);
    expect(given.map((t) => t.clip)).toEqual(["1"]);
    expect(r.line).toContain("The [VFR] mark is back on 1 clip.");
  });

  it("an older record without tags restores no tags, and the line is as before", async () => {
    const record = recordWith({ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1", "2"] });
    const w = putBackWorld(record, { 1: "/c/a CFR 30.mov", 2: "/c/a CFR 30.mov" });
    let called = false;
    w.d.restoreTags = async () => { called = true; return 5; };
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", w.d);
    expect(called).toBe(false);
    expect(r.line).toBe("Put back. 2 clips play the original files again. The new file is still on disk.");
  });

  it("a failed restore doesn't fail the put-back", async () => {
    const record = recordWith({ from: "/m/a.mp4", to: "/c/a CFR 30.mov", clips: ["1"], tags: [tagOf("1")] });
    const w = putBackWorld(record, { 1: "/c/a CFR 30.mov" });
    w.d.restoreTags = async () => { throw new Error("timed out"); };
    const r = await runPutBack("/p/S.prproj", "/p/S.prproj", w.d);
    expect(r.isError).toBe(false);
    expect(r.line).not.toContain("tag");
    expect(w.log).toEqual(["save", "record"]);
  });

  it("the sentence counts one clip and many", () => {
    expect(tagsBackLine(1)).toBe("The [VFR] mark is back on 1 clip.");
    expect(tagsBackLine(3)).toBe("The [VFR] mark is back on 3 clips.");
  });
});

// --- The record ---

describe("the record keeps the removed tags", () => {
  it("reads them back, drops ones it can't read without calling the record damaged", () => {
    const text = recordWith({ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"], tags: [tagOf("1", 4, 0), { clip: "2", field: "nowhere", tag: TAG }, { clip: "3", field: "logNote", tag: TAG, labelBefore: "x" }, null] });
    const { record, damaged } = readRecord(text);
    expect(damaged).toBe(false);
    expect(record!.runs[0].relinks[0].tags).toEqual([tagOf("1", 4, 0), { clip: "3", field: "logNote", tag: TAG, labelBefore: -1, labelAfter: -1 }]);
    expect(outstandingTags(record!, "/m/a.mp4", "/c/a.mov").map((t) => t.clip)).toEqual(["1", "3"]);
  });
  it("an older record has none", () => {
    const { record } = readRecord(recordWith({ from: "/m/a.mp4", to: "/c/a.mov", clips: ["1"] }));
    expect(record!.runs[0].relinks[0].tags).toBeUndefined();
    expect(outstandingTags(record!, "/m/a.mp4", "/c/a.mov")).toEqual([]);
  });
});

// --- The card ---

describe("the card's Tags row", () => {
  const base = { mode: "in-place" as const, done: 1, partly: 0, failed: 0, openPath: "/p/S.prproj", otherPath: "/p/S_link to original VFR.prproj", layout: "flat" as const, folders: [] };
  it("names the count, singular and plural", () => {
    expect(tagsRow(1)!.text).toBe("The [VFR] mark was taken off the 1 relinked clip.");
    expect(tagsRow(5)!.text).toBe("The [VFR] mark was taken off the 5 relinked clips.");
    expect(finishedCard({ ...base, tagsRemoved: 5 }).rows.find((r) => r.label === "Tags")!.text).toBe("The [VFR] mark was taken off the 5 relinked clips.");
  });
  it("is left out when no tag came off", () => {
    expect(tagsRow(0)).toBeNull();
    expect(finishedCard(base).rows.some((r) => r.label === "Tags")).toBe(false);
    expect(finishedCard({ ...base, tagsRemoved: 0 }).rows.some((r) => r.label === "Tags")).toBe(false);
  });
  it("has no dash used as punctuation", () => {
    expect(tagsRow(2)!.text).not.toMatch(/ [-–—] /);
    expect(tagsBackLine(2)).not.toMatch(/ [-–—] /);
  });
});

// --- The text: one parser, both ways ---

describe("putting a removed tag back", () => {
  it("removeVfrTag undoes restoreVfrTag for the tag text it removed", () => {
    fc.assert(fc.property(fc.string(), (content) => {
      const tagged = restoreVfrTag(formatVfrTag() + " ", content);
      expect(removeVfrTag(tagged)).toBe(content);
      const tag = tagged.substring(0, tagged.length - content.length);
      expect(restoreVfrTag(tag, content)).toBe(tagged);
    }));
  });
});

// --- The ExtendScript side, against a stand-in Premiere ---

const NS = "http://ns.adobe.com/premierePrivateProjectMetaData/1.0/";
const COMMENT = "Column.PropertyText.Comment";
const LOG = "Column.Intrinsic.LogNote";

/** A stand-in Premiere: one project, clips with metadata columns and a label. Every metadata write is logged. */
function premiere(clips: Array<{ id: string; fields: Record<string, string>; label: number }>) {
  const writes: string[] = [];
  const items = clips.map((c) => {
    let meta = JSON.stringify(c.fields);
    let label = c.label;
    return {
      type: 1, name: `clip ${c.id}`, nodeId: c.id,
      getProjectMetadata: () => meta,
      setProjectMetadata: (m: string) => { writes.push(c.id); meta = m; },
      getColorLabel: () => label,
      setColorLabel: (n: number) => { label = n; },
      fields: () => JSON.parse(meta) as Record<string, string>,
      label: () => label,
    };
  });
  const children: any = { numItems: items.length };
  items.forEach((it, i) => (children[i] = it));
  (globalThis as any).app = { projects: { numProjects: 1, 0: { path: "/p/S.prproj", name: "S", rootItem: { children } } } };
  (globalThis as any).ExternalObject = { AdobeXMPScript: {} };
  (globalThis as any).XMPMeta = class {
    f: Record<string, string>;
    constructor(m: string) { this.f = JSON.parse(m); }
    doesPropertyExist(ns: string, k: string) { return ns === NS && k in this.f; }
    getProperty(_ns: string, k: string) { return { value: this.f[k] }; }
    setProperty(_ns: string, k: string, v: string) { this.f[k] = v; }
    deleteProperty(_ns: string, k: string) { delete this.f[k]; }
    serialize() { return JSON.stringify(this.f); }
  };
  return { items, writes };
}
afterEach(() => { delete (globalThis as any).app; delete (globalThis as any).ExternalObject; delete (globalThis as any).XMPMeta; });

describe("removePanelTags", () => {
  it("takes only the panel's tag off and keeps the user's text exactly", () => {
    const p = premiere([
      { id: "a", fields: { [COMMENT]: `${TAG} shot on the pier  ` }, label: 4 },
      { id: "b", fields: { [LOG]: TAG }, label: 4 },
      { id: "c", fields: { [COMMENT]: "user text [VFR] [PremiereVFRScannerTag]" }, label: 4 },
      { id: "d", fields: { [COMMENT]: "no tag here" }, label: 4 },
    ]);
    const r = JSON.parse(removePanelTags("/p/S.prproj", JSON.stringify([{ nodeId: "a" }, { nodeId: "b" }, { nodeId: "c" }, { nodeId: "d" }])));
    expect(p.items[0].fields()).toEqual({ [COMMENT]: "shot on the pier  " });
    expect(p.items[1].fields()).toEqual({});
    // A tag the user moved inside their text, and a clip with no tag, are not touched at all.
    expect(p.items[2].fields()).toEqual({ [COMMENT]: "user text [VFR] [PremiereVFRScannerTag]" });
    expect(p.writes).toEqual(["a", "b"]);
    expect(r.removed).toEqual([
      { clip: "a", field: "comment", tag: TAG + " ", labelBefore: 4, labelAfter: 4 },
      { clip: "b", field: "logNote", tag: TAG, labelBefore: 4, labelAfter: 4 },
    ]);
    expect(r.errors).toEqual([]);
  });
  it("an older tag with a rate comes off too", () => {
    const p = premiere([{ id: "a", fields: { [COMMENT]: "[VFR 29.938] [PremiereVFRScannerTag] keep" }, label: 0 }]);
    const r = JSON.parse(removePanelTags("/p/S.prproj", JSON.stringify([{ nodeId: "a" }])));
    expect(p.items[0].fields()[COMMENT]).toBe("keep");
    expect(r.removed[0].tag).toBe("[VFR 29.938] [PremiereVFRScannerTag] ");
  });
  it("with no label record the label is left alone", () => {
    const p = premiere([{ id: "a", fields: { [COMMENT]: TAG }, label: 6 }]);
    const r = JSON.parse(removePanelTags("/p/S.prproj", JSON.stringify([{ nodeId: "a" }])));
    expect(p.items[0].label()).toBe(6);
    expect(r.removed[0]).toMatchObject({ labelBefore: 6, labelAfter: 6 });
  });
  it("with a label record, the label goes back only when the clip still has the one Tag set", () => {
    const p = premiere([{ id: "a", fields: { [COMMENT]: TAG }, label: 6 }, { id: "b", fields: { [COMMENT]: TAG }, label: 3 }]);
    const r = JSON.parse(removePanelTags("/p/S.prproj", JSON.stringify([{ nodeId: "a", label: { original: 2, applied: 6 } }, { nodeId: "b", label: { original: 2, applied: 6 } }])));
    expect(p.items[0].label()).toBe(2);
    expect(p.items[1].label()).toBe(3);
    expect(r.removed.map((t: RemovedTag) => [t.labelBefore, t.labelAfter])).toEqual([[6, 2], [3, 3]]);
  });
  it("a clip with no panel tag keeps its label even with a label record", () => {
    const p = premiere([{ id: "a", fields: { [COMMENT]: "mine" }, label: 6 }]);
    const r = JSON.parse(removePanelTags("/p/S.prproj", JSON.stringify([{ nodeId: "a", label: { original: 2, applied: 6 } }])));
    expect(p.items[0].label()).toBe(6);
    expect(r.removed).toEqual([]);
  });
});

describe("restorePanelTags", () => {
  it("writes the same tag back before the user's text and sets the label back when it is still the one the conform left", () => {
    const p = premiere([{ id: "a", fields: { [COMMENT]: "shot on the pier" }, label: 2 }, { id: "b", fields: {}, label: 5 }]);
    const r = JSON.parse(restorePanelTags("/p/S.prproj", JSON.stringify([tagOf("a", 6, 2), { ...tagOf("b", 6, 2), tag: TAG, field: "logNote" }])));
    expect(p.items[0].fields()[COMMENT]).toBe(`${TAG} shot on the pier`);
    expect(p.items[0].label()).toBe(6);
    expect(p.items[1].fields()[LOG]).toBe(TAG);
    // The user changed b's label after the conform, so it stays.
    expect(p.items[1].label()).toBe(5);
    expect(r.restored).toBe(2);
  });
  it("leaves a column that has a panel tag already, and never writes text that isn't the panel's tag", () => {
    const p = premiere([{ id: "a", fields: { [COMMENT]: `${TAG} x` }, label: 0 }, { id: "b", fields: {}, label: 0 }]);
    const r = JSON.parse(restorePanelTags("/p/S.prproj", JSON.stringify([tagOf("a"), { ...tagOf("b"), tag: "something else" }])));
    expect(p.writes).toEqual([]);
    expect(r.restored).toBe(0);
  });
  it("puts back what removePanelTags took off", () => {
    const p = premiere([{ id: "a", fields: { [COMMENT]: `${TAG} notes`, [LOG]: TAG }, label: 6 }]);
    const before = p.items[0].fields();
    const { removed } = JSON.parse(removePanelTags("/p/S.prproj", JSON.stringify([{ nodeId: "a", label: { original: 1, applied: 6 } }])));
    expect(p.items[0].label()).toBe(1);
    restorePanelTags("/p/S.prproj", JSON.stringify(removed));
    expect(p.items[0].fields()).toEqual(before);
    expect(p.items[0].label()).toBe(6);
  });
});

// --- Rounds: Tag, then conform and Put back again and again, through the run, the record and the stand-in Premiere ---

describe("conform and Put back rounds", () => {
  const P = "/p/S.prproj";
  const YELLOW = 15;

  /** Tags the clip as the panel does, then runs conform and Put back in turn, all on one record and one stand-in Premiere. */
  function rounds(start: { fields: Record<string, string>; label: number }) {
    const p = premiere([{ id: "n1", fields: { ...start.fields }, label: start.label }]);
    const tagged = JSON.parse(applyVfrTags(JSON.stringify([{ id: "n1", nodeId: "n1", projectId: P, frameRate: "28.5" }]), JSON.stringify({ metadataField: "comment", applyColorLabel: true, labelIndex: YELLOW, createSearchBin: false })));
    // The panel's undo record after Tag; the panel clears it once a conform has taken the tags off.
    let undo: UndoBatch | null = { timestamp: 1, items: tagged.taggedItems.map((i: any) => ({ ...i, appliedLabel: YELLOW })) };
    let record: string | null = null;
    let clock = Date.parse("2026-12-13T01:00:00Z");
    const tick = () => new Date((clock += 60_000));
    const w = world({ n1: "/m/a.mp4" });
    w.deps.readRecord = () => record;
    w.deps.writeRecord = (_p, t) => { record = t; };
    w.deps.now = tick;
    w.deps.removeTags = async (id, items) => JSON.parse(removePanelTags(id, JSON.stringify(items))).removed;
    const conform = async () => {
      const r = { ...row("n1", "/m/a.mp4"), projectId: P };
      const plans = buildPlan({ results: [r], usage: [], settings, probe: M1_MAX });
      const out = await runConformJob({ plans, projectId: P, projectPath: P, mode: "in-place", tagLabels: tagLabelsFor(undo, P) }, w.deps, () => {});
      expect(out.tagsRemoved).toBe(1);
      undo = null;
    };
    const putBack = async () => {
      const b = putBackWorld(record!, w.state, {
        readRecord: () => record,
        writeRecord: (_p, t) => { record = t; },
        now: tick,
        restoreTags: async (id, tags) => JSON.parse(restorePanelTags(id, JSON.stringify(tags))).restored,
      });
      const r = await runPutBack(P, P, b.d);
      expect(r.isError).toBe(false);
      Object.assign(w.state, b.state);
    };
    const comment = () => p.items[0].fields()[COMMENT] ?? "";
    const label = () => p.items[0].label();
    return { conform, putBack, comment, label };
  }

  it("tag, conform, Put back, conform, Put back, conform: the clip is as it was after each conform and tagged after each Put back", async () => {
    const r = await rounds({ fields: {}, label: 1 });
    expect([r.comment(), r.label()]).toEqual([TAG, YELLOW]);
    for (let i = 0; i < 3; i++) {
      await r.conform();
      expect([r.comment(), r.label()]).toEqual(["", 1]);
      if (i === 2) break;
      await r.putBack();
      expect([r.comment(), r.label()]).toEqual([TAG, YELLOW]);
    }
  });

  it("a clip with its own label and Comment text gets both back after every conform", async () => {
    const r = await rounds({ fields: { [COMMENT]: "pier, take 2" }, label: 3 });
    expect([r.comment(), r.label()]).toEqual([`${TAG} pier, take 2`, YELLOW]);
    for (let i = 0; i < 3; i++) {
      await r.conform();
      expect([r.comment(), r.label()]).toEqual(["pier, take 2", 3]);
      if (i === 2) break;
      await r.putBack();
      expect([r.comment(), r.label()]).toEqual([`${TAG} pier, take 2`, YELLOW]);
    }
  });

  it("a label the user changed after Put back is left alone by the next conform", async () => {
    const r = await rounds({ fields: {}, label: 1 });
    await r.conform();
    await r.putBack();
    (globalThis as any).app.projects[0].rootItem.children[0].setColorLabel(7);
    await r.conform();
    expect([r.comment(), r.label()]).toEqual(["", 7]);
  });
});
