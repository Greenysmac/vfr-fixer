import { describe, it, expect } from "vitest";
import { nowInUseSources } from "./usage";
import type { ClipUsage, FilePlan } from "./plan";

const plan = (source: string, clipIds: string[]) => ({ source, clipIds } as unknown as FilePlan);
const use = (nodeId: string, o: Partial<ClipUsage> = {}): ClipUsage => ({ nodeId, trackItems: 0, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false, ...o });

describe("nowInUseSources", () => {
  const plans = [plan("/a.mp4", ["1", "2"]), plan("/b.mp4", ["3"])];
  it("drops a file when any of its clips is now in a sequence", () => {
    expect(nowInUseSources(plans, [use("1"), use("2", { trackItems: 1 }), use("3")], false)).toEqual(["/a.mp4"]);
  });
  it("counts multicam and merged use", () => {
    expect(nowInUseSources(plans, [use("1", { inMulticam: true }), use("3", { inMerged: true })], false)).toEqual(["/a.mp4", "/b.mp4"]);
  });
  it("drops nothing when clips in use are included", () => {
    expect(nowInUseSources(plans, [use("1", { trackItems: 3 })], true)).toEqual([]);
  });
  it("drops nothing when no clip is used or usage is missing", () => {
    expect(nowInUseSources(plans, [use("1")], false)).toEqual([]);
    expect(nowInUseSources(plans, [], false)).toEqual([]);
  });
});
