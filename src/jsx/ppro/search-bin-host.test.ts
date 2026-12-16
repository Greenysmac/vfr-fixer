/**
 * The search bin in the ExtendScript host, run against a stand-in Premiere: new bins are named "VFR Fixer", and a
 * "VFR Scanner" bin made by a build before 0.70 is found, checked and filled as the panel's bin, so a project tagged
 * by the older build gets one bin, not two.
 */
import { describe, it, expect, afterEach } from "vitest";
import { applyVfrTags, searchBinStatus, getProjectItems, getItemsByMediaPath } from "./ppro";
import { isSearchBinName, searchBinIndex, SEARCH_BIN_NAME } from "../../shared/search-bin-name";

const g = globalThis as any;
const MARKER = "PremiereVFRScannerTag";

function children(list: any[]) {
  const c: any = { numItems: list.length };
  list.forEach((x, i) => (c[i] = x));
  return c;
}

function clip(nodeId: string, media: string, tagged = false) {
  let meta = tagged ? `<x>[VFR] [${MARKER}]</x>` : "<x></x>";
  return {
    type: 1, name: nodeId, nodeId,
    isSequence: () => false, isOffline: () => false,
    getMediaPath: () => media,
    getProjectMetadata: () => meta,
    setProjectMetadata: (m: string) => { meta = m; },
    getColorLabel: () => 0, setColorLabel: () => {},
  };
}

/** A smart bin listing the clips that carry the marker. */
function smartBin(name: string, all: () => any[]) {
  return {
    type: 2, name, nodeId: "bin-" + name,
    get children() { return children(all().filter((c) => c.getProjectMetadata().indexOf(MARKER) >= 0)); },
  };
}

/** One open project at /p/Show.prproj with the given top-level items. createSmartBin adds a bin at the top. */
function project(top: any[]) {
  const root: any = { get children() { return children(top); } };
  const made: string[] = [];
  const clips = () => top.filter((x) => x.type === 1);
  root.createSmartBin = (name: string) => { made.push(name); top.push(smartBin(name, clips)); };
  const p = { path: "/p/Show.prproj", name: "Show.prproj", rootItem: root };
  g.app = { projects: { numProjects: 1, 0: p } };
  return { made, top, clips };
}

/** XMP stand-in: the project metadata string holds the one field's text. */
function xmp() {
  g.ExternalObject = function () {} as any;
  g.ExternalObject.AdobeXMPScript = {};
  g.XMPMeta = function (this: any, s: string) {
    let v = (s.match(/<x>(.*)<\/x>/) || ["", ""])[1];
    this.doesPropertyExist = () => v !== "";
    this.getProperty = () => ({ value: v });
    this.setProperty = (_ns: string, _f: string, val: string) => { v = val; };
    this.deleteProperty = () => { v = ""; };
    this.serialize = () => `<x>${v}</x>`;
  };
}

afterEach(() => { delete g.app; delete g.ExternalObject; delete g.XMPMeta; });

const tagOne = () => JSON.parse(applyVfrTags(
  JSON.stringify([{ id: "a", nodeId: "a", frameRate: 30, projectId: "/p/Show.prproj" }]),
  JSON.stringify({ metadataField: "comment", applyColorLabel: false, labelIndex: 0, createSearchBin: true }),
));

describe("the search bin's name", () => {
  it("is VFR Fixer now, and VFR Scanner counts as it", () => {
    expect(SEARCH_BIN_NAME).toBe("VFR Fixer");
    expect(isSearchBinName("VFR Fixer")).toBe(true);
    expect(isSearchBinName("VFR Scanner")).toBe(true);
    expect(isSearchBinName("VFR")).toBe(false);
    expect(searchBinIndex(["Footage", "VFR Scanner", "VFR Fixer"])).toBe(2);
    expect(searchBinIndex(["Footage", "VFR Scanner"])).toBe(1);
    expect(searchBinIndex(["Footage"])).toBe(-1);
  });
});

describe("tagging in the host", () => {
  it("adds a VFR Fixer bin to a project that has none", () => {
    xmp();
    const p = project([clip("a", "/m/a.mp4")]);
    const r = tagOne();
    expect(p.made).toEqual(["VFR Fixer"]);
    expect(r.searchBin).toEqual({ name: "VFR Fixer", createdCount: 1, skippedCount: 0 });
  });

  it("keeps a project's VFR Scanner bin from an earlier build and adds no second bin", () => {
    xmp();
    const top: any[] = [clip("a", "/m/a.mp4")];
    const p = project(top);
    top.push(smartBin("VFR Scanner", p.clips));
    const r = tagOne();
    expect(p.made).toEqual([]);
    expect(r.searchBin).toEqual({ name: "VFR Scanner", createdCount: 0, skippedCount: 1 });
  });
});

describe("checking and reading the project", () => {
  it("checks an old VFR Scanner bin against the tags and names it", () => {
    const top: any[] = [clip("a", "/m/a.mp4", true), clip("b", "/m/b.mp4", true)];
    const p = project(top);
    top.push(smartBin("VFR Scanner", p.clips));
    const [s] = JSON.parse(searchBinStatus(JSON.stringify(["/p/Show.prproj"])));
    expect(s).toMatchObject({ hasBin: true, binName: "VFR Scanner", taggedCount: 2, listedCount: 2, missing: [], stale: [] });
  });

  it("the scan and the relink read-back skip the clips listed in either bin", () => {
    const top: any[] = [clip("a", "/m/a.mp4", true)];
    const p = project(top);
    top.push(smartBin("VFR Scanner", p.clips));
    top.push(smartBin("VFR Fixer", p.clips));
    const items = JSON.parse(getProjectItems(JSON.stringify(["/p/Show.prproj"]), JSON.stringify({ includeOffline: false })));
    expect(items.map((x: any) => x.id)).toEqual(["a"]);
    expect(JSON.parse(getItemsByMediaPath("/p/Show.prproj", JSON.stringify(["/m/a.mp4"])))).toMatchObject({ items: { "/m/a.mp4": ["a"] } });
  });
});
