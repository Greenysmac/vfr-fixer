import { describe, it, expect } from "vitest";
import { chosenRows, heldBackByPath } from "./selection";
import { buildPlan, totalBytes } from "./plan";
import { finishedSources, finishedClips, addFinished, rowsLeft, isFinishedRow, finishedClipKey, finishedKey } from "./finished";
import { M1_MAX } from "./fixtures";
import type { MediaDetails, ScanResult } from "../types";

const md = (): MediaDetails => ({ width: 1920, height: 1080, durationSec: 10, frameRate: 29.97, frameRateMode: "VFR", frameRateMin: 20, frameRateMax: 30, bitDepth: 8, chroma: "4:2:0", format: "AVC" } as MediaDetails);
const row = (id: string, path: string, selected = true): ScanResult => ({ id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: false, selected, projectId: "P", path, media: md() });
const settings = { codec: "prores" as const, destination: "/out", layout: "flat" as const, includeInUse: true };

describe("only ticked rows are fixed", () => {
  const rows = [row("1", "/m/a.mp4"), row("2", "/m/b.mp4", false), row("3", "/m/c.mp4")];
  it("the plan, and so its size, covers the ticked rows only", () => {
    const all = buildPlan({ results: rows, usage: [], settings, probe: M1_MAX });
    const some = buildPlan({ results: chosenRows(rows), usage: [], settings, probe: M1_MAX });
    expect(some.map((p) => p.source)).toEqual(["/m/a.mp4", "/m/c.mp4"]);
    expect(totalBytes(some)).toBeLessThan(totalBytes(all));
  });
  it("a file with no ticked row is not held back: it isn't fixed at all", () => {
    expect(heldBackByPath(rows)).toEqual({});
  });
});

describe("one file used by several project items, only some ticked", () => {
  const rows = [row("1", "/m/a.mp4"), row("2", "/m/a.mp4", false), row("3", "/m/a.mp4")];
  it("is made once, for the ticked items, and the unticked one is held back", () => {
    const held = heldBackByPath(rows);
    expect(Object.values(held)).toEqual([["2"]]);
    const [p] = buildPlan({ results: chosenRows(rows), usage: [], settings, probe: M1_MAX, heldBack: held });
    expect(p.clipIds).toEqual(["1", "3"]);
    expect(p.heldBack).toEqual(["2"]);
  });
  it("a file with every row ticked holds nothing back", () => {
    const [p] = buildPlan({ results: rows.map((r) => ({ ...r, selected: true })), usage: [], settings, probe: M1_MAX, heldBack: heldBackByPath(rows.map((r) => ({ ...r, selected: true }))) });
    expect(p.heldBack).toBeUndefined();
  });
  it("a clip in a sequence that is not ticked doesn't make the file count as in use", () => {
    const usage = [{ nodeId: "2", trackItems: 3, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false }];
    const [p] = buildPlan({ results: chosenRows(rows), usage, settings: { ...settings, includeInUse: false }, probe: M1_MAX, heldBack: heldBackByPath(rows) });
    expect(p.inUse).toBe(false);
    expect(p.skip).toBeNull();
  });
  it("after the run the file isn't finished; its ticked clips are, and the unticked row stays in the list", () => {
    const st = { source: "/m/a.mp4", state: "relinked", detail: "", heldBack: ["2"], relinkedIds: ["1", "3"] };
    expect(finishedSources([st])).toEqual([]);
    expect(finishedClips([st])).toEqual([{ source: "/m/a.mp4", ids: ["1", "3"] }]);
    const done = addFinished(new Set(), "P", [], null, finishedClips([st]));
    expect(rowsLeft(rows, "P", done).map((r) => r.id)).toEqual(["2"]);
    expect(isFinishedRow(done, rows[0])).toBe(true);
    expect(isFinishedRow(done, rows[1])).toBe(false);
  });
  it("clip keys follow the project when Premiere moves to a copy", () => {
    const before = new Set([finishedClipKey("P", "/m/a.mp4", "1"), finishedKey("P", "/m/b.mp4")]);
    const after = addFinished(before, "P2", [], "P");
    expect(Array.from(after).sort()).toEqual([finishedClipKey("P2", "/m/a.mp4", "1"), finishedKey("P2", "/m/b.mp4")].sort());
  });
  it("re-ticking the held-back row later plans the file again for it alone", () => {
    const done = addFinished(new Set(), "P", [], null, [{ source: "/m/a.mp4", ids: ["1", "3"] }]);
    const left = rowsLeft(rows, "P", done).map((r) => ({ ...r, selected: true }));
    const [p] = buildPlan({ results: chosenRows(left), usage: [], settings, probe: M1_MAX, heldBack: heldBackByPath(left) });
    expect(p.clipIds).toEqual(["2"]);
    expect(p.heldBack).toBeUndefined();
  });
});
