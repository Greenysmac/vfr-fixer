import { describe, it, expect } from "vitest";
import { settleSearchBins, searchBinLine, SearchBinStatus } from "./search-bin";

/**
 * A stand-in for Premiere 26.5.3's search bin, as measured: the bin
 * only changes when it hears about a clip's metadata, it missed most clips
 * tagged in one quick run, and it holds the latest changes until another one
 * arrives.
 */
function fakePremiere(tagged: string[], listedAtStart: string[], held = 3) {
  const listed = new Set(listedAtStart);
  const isTagged = new Set(tagged);
  let pending: string[] = [];
  const saves: string[] = [];
  return {
    saves,
    listed,
    untag(id: string) {
      isTagged.delete(id);
    },
    deps: {
      status: async (projectIds: string[]): Promise<SearchBinStatus[]> =>
        projectIds.map((projectId) => ({
          projectId,
          hasBin: true,
          taggedCount: isTagged.size,
          listedCount: listed.size,
          missing: [...isTagged].filter((id) => !listed.has(id)),
          stale: [...listed].filter((id) => !isTagged.has(id)),
          flushNodeId: [...listed][0] || null,
        })),
      resave: async (_projectId: string, nodeId: string) => {
        saves.push(nodeId);
        pending.push(nodeId);
        while (pending.length > held) {
          const id = pending.shift()!;
          if (isTagged.has(id)) listed.add(id);
          else listed.delete(id);
        }
      },
      wait: async () => {},
    },
  };
}

const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => "c" + (i + from));

describe("settling the search bin", () => {
  it("gets a bin that missed 13 of 23 marked clips to all 23", async () => {
    const p = fakePremiere(ids(23), ids(10));
    const [s] = await settleSearchBins(["proj"], p.deps);
    expect(s.missing).toEqual([]);
    expect(p.listed.size).toBe(23);
  });

  it("drops clips Undo took the tag off", async () => {
    const p = fakePremiere(ids(23), ids(23));
    for (const id of ids(5)) p.untag(id);
    const [s] = await settleSearchBins(["proj"], p.deps);
    expect(s.stale).toEqual([]);
    expect(p.listed.size).toBe(18);
  });

  it("touches nothing when the bin is already right", async () => {
    const p = fakePremiere(ids(4), ids(4));
    await settleSearchBins(["proj"], p.deps);
    expect(p.saves).toEqual([]);
  });

  it("skips projects without the bin", async () => {
    const saves: string[] = [];
    const out = await settleSearchBins(["proj"], {
      status: async () => [
        { projectId: "proj", hasBin: false, taggedCount: 3, listedCount: 0, missing: [], stale: [], flushNodeId: null },
      ],
      resave: async (_p, n) => {
        saves.push(n);
      },
      wait: async () => {},
    });
    expect(saves).toEqual([]);
    expect(out[0].hasBin).toBe(false);
  });

  it("stops after its rounds and reports what is still missing", async () => {
    // A bin that never updates.
    const out = await settleSearchBins(
      ["proj"],
      {
        status: async () => [
          { projectId: "proj", hasBin: true, taggedCount: 3, listedCount: 1, missing: ["a", "b"], stale: [], flushNodeId: "z" },
        ],
        resave: async () => {},
        wait: async () => {},
      },
      2
    );
    expect(out[0].missing).toEqual(["a", "b"]);
  });
});

describe("the search bin line", () => {
  const s = (taggedCount: number, missing: number, hasBin = true): SearchBinStatus => ({
    projectId: "p",
    hasBin,
    taggedCount,
    listedCount: taggedCount - missing,
    missing: ids(missing),
    stale: [],
    flushNodeId: null,
  });

  it("says the bin lists every marked clip", () => {
    expect(searchBinLine([s(23, 0)])).toBe("The VFR Fixer bin lists all 23 marked clips.");
  });

  it("says how many Premiere hasn't listed", () => {
    expect(searchBinLine([s(23, 3)])).toBe(
      "The VFR Fixer bin lists 20 of 23 marked clips; Premiere hasn't listed the other 3 yet."
    );
  });

  it("says when the bin is empty", () => {
    expect(searchBinLine([s(0, 0)])).toBe("The VFR Fixer bin is empty; no clips carry the mark.");
  });

  it("names an earlier version's VFR Scanner bin when that is the project's bin", () => {
    expect(searchBinLine([{ ...s(4, 0), binName: "VFR Scanner" }])).toBe("The VFR Scanner bin lists all 4 marked clips.");
    expect(searchBinLine([{ ...s(4, 0), binName: "VFR Scanner" }, { ...s(2, 0), binName: "VFR Fixer" }])).toBe("The VFR Fixer bin lists all 6 marked clips.");
  });

  it("says nothing when no project has the bin", () => {
    expect(searchBinLine([s(5, 0, false)])).toBe("");
  });
});
