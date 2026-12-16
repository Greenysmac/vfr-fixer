import { describe, it, expect } from "vitest";
import { qualityChoices, sizeLine, sizeVerdict, sourceTotal, statSize } from "./quality-choice";
import type { FilePlan } from "../../shared/conform/plan";

const plan = (source: string, estimateBytes: number, over: Partial<FilePlan> = {}) => ({ source, estimateBytes, skip: null, decision: null, choice: null, ...over }) as FilePlan;

describe("the size verdict", () => {
  it("not big up to a quarter over the originals, bigger below 3 times, very big from 3 times", () => {
    expect(sizeVerdict(82e6, 80e6)).toBe("not-big");
    expect(sizeVerdict(100e6, 80e6)).toBe("not-big");
    expect(sizeVerdict(101e6, 80e6)).toBe("bigger");
    expect(sizeVerdict(240e6, 80e6)).toBe("very-big");
    expect(sizeVerdict(82e6, null)).toBe("unknown");
    expect(sizeVerdict(null, 80e6)).toBe("unknown");
  });
  it("says it plainly", () => {
    expect(sizeLine("hevc", 82e6, 90e6)).toBe("About 82 MB.");
    expect(sizeLine("prores", 3.2e9, 80e6)).toBe("About 3.2 GB, 40 times your originals.");
    expect(sizeLine("hevc", 160e6, 80e6)).toBe("About 160 MB. Bigger than your originals, 2 times their size.");
    expect(sizeLine("prores", 200e6, 80e6)).toBe("About 200 MB, 2.5 times your originals.");
    expect(sizeLine("hevc", 82e6, null)).toBe("About 82 MB.");
    expect(sizeLine("hevc", null, 80e6)).toBe("Size not known yet.");
  });
});

describe("the originals' size", () => {
  it("counts each file once, and is unknown when one can't be read", () => {
    const sizes: Record<string, number> = { "/m/a.mp4": 10, "/m/b.mp4": 20 };
    expect(sourceTotal([plan("/m/a.mp4", 1), plan("/m/b.mp4", 1), plan("/m/a.mp4", 1)], (p) => sizes[p] ?? null)).toBe(30);
    expect(sourceTotal([plan("/m/a.mp4", 1), plan("/m/c.mp4", 1)], (p) => sizes[p] ?? null)).toBeNull();
  });
  it("reads sizes by fs stat", () => {
    const req = () => ({ statSync: (p: string) => { if (p === "/x") return { size: 42 }; throw new Error("no"); } });
    expect(statSize(req)("/x")).toBe(42);
    expect(statSize(req)("/y")).toBeNull();
    expect(statSize(null)("/x")).toBeNull();
  });
});

describe("the two quality choices", () => {
  const sizeOf = (p: string) => ({ "/m/a.mp4": 40e6, "/m/b.mp4": 40e6 } as Record<string, number>)[p] ?? null;
  it("HEVC not big and ProRes very big", () => {
    const v = qualityChoices({ byCodec: { hevc: [plan("/m/a.mp4", 41e6), plan("/m/b.mp4", 41e6)], prores: [plan("/m/a.mp4", 1.6e9), plan("/m/b.mp4", 1.6e9)] }, sizeOf, chosen: "hevc" });
    expect(v.map((x) => [x.name, x.tag, x.sub, x.chosen])).toEqual([
      ["Small files (HEVC)", "Not big", "Looks like the original. About 82 MB.", true],
      ["Editing files (ProRes 422)", "Very big files", "For heavy color work. About 3.2 GB, 40 times your originals.", false],
    ]);
  });
  it("the tags follow the numbers: HEVC bigger than tiny originals, ProRes not very big for big ones", () => {
    const small = (p: string) => ({ "/m/a.mp4": 20e6 } as Record<string, number>)[p] ?? null;
    const v = qualityChoices({ byCodec: { hevc: [plan("/m/a.mp4", 50e6)], prores: [plan("/m/a.mp4", 22e6)] }, sizeOf: small, chosen: "prores" });
    expect(v[0].tag).toBe("Bigger");
    expect(v[0].sizeLine).toBe("About 50 MB. Bigger than your originals, 2.5 times their size.");
    expect(v[1].tag).toBe("Not big");
  });
  it("files left alone or waiting for an answer are not counted", () => {
    const v = qualityChoices({ byCodec: { hevc: [plan("/m/a.mp4", 41e6), plan("/m/b.mp4", 9e9, { skip: "left" })], prores: [] }, sizeOf, chosen: "hevc" });
    expect(v[0].estimateBytes).toBe(41e6);
    expect(v[0].sourceBytes).toBe(40e6);
    expect(v[1]).toMatchObject({ tag: null, sizeLine: "Size not known yet.", verdict: "unknown" });
  });
  it("sizes unknown, or still being worked out, give no tag", () => {
    const v = qualityChoices({ byCodec: { hevc: [plan("/m/a.mp4", 41e6)], prores: [plan("/m/a.mp4", 1.6e9)] }, sizeOf: () => null, chosen: "hevc" });
    expect(v.map((x) => [x.tag, x.sizeLine])).toEqual([[null, "About 41 MB."], [null, "About 1.6 GB."]]);
    const w = qualityChoices({ byCodec: { hevc: [plan("/m/a.mp4", 41e6)], prores: [plan("/m/a.mp4", 1.6e9)] }, sizeOf, chosen: "hevc", detailsLoading: true });
    expect(w[0]).toMatchObject({ tag: null, sizeLine: "Working out the size." });
  });
});
