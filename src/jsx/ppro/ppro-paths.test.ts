/**
 * The ExtendScript relink and read-back, run against a stand-in Premiere: a path Premiere reports
 * in another slash style or case (Windows only) is the same file as the one the panel asked for.
 */
import { describe, it, expect, afterEach } from "vitest";
import { relinkMedia, getItemsByMediaPath, saveProjectAs, getOpenProjects, getProjectItems } from "./ppro";

/** A Windows path to Premiere: a drive letter or a network prefix, in either slash style. */
const windowsPath = (p: string) => /^[A-Za-z]:/.test(p) || /^[\\/]{2}[^\\/]/.test(p);

/**
 * What Premiere on Windows does with a path it is handed (seen on Windows, Premiere 2027): a forward slash fails
 * ("The importer reported a generic error", changeMediaPath returns false) and nothing changes. A backslash path is
 * taken, and Premiere then reports it with the drive letter in capitals. A Mac path is taken as it is.
 */
function premiereTakes(to: string): string | null {
  if (!windowsPath(to)) return to;
  if (to.indexOf("/") >= 0) return null;
  return to.replace(/^([a-z]):/, (_m, d) => d.toUpperCase() + ":");
}

/** The clips of one stand-in project, at the given media paths. */
function clipsAt(paths: string[]) {
  return paths.map((p, i) => {
    let media = p;
    return {
      type: 1, name: `clip ${i}`, nodeId: `n${i}`,
      isSequence: () => false,
      getMediaPath: () => media,
      canChangeMediaPath: () => true,
      changeMediaPath: (to: string) => {
        const taken = premiereTakes(to);
        if (taken === null) return false;
        media = taken;
        return true;
      },
    };
  });
}

interface StandIn {
  /** The clips of each project, in the order given. */
  items: ReturnType<typeof clipsAt>[];
  /** The project objects as first handed out (one goes stale after a Save As with others open). */
  objects: any[];
  /** How many times the script waited ($.sleep). */
  sleeps: () => number;
}

/**
 * Several open projects, each at its path holding clips at the given media paths. What Premiere 2027 does on Save As
 * (seen on Windows): with one project open, the project object moves to the new path. With two or
 * more open, the save works and the list shows the saved project, but the object saveAs was called on reads empty
 * (path "" and name ""), so reading the result from it says the save failed. `listAfterSleeps` keeps the saved
 * project out of the list until the script has waited that many times. `refuse` makes every Save As fail.
 */
function premiereProjects(specs: Array<{ path: string; paths?: string[] }>, opts: { listAfterSleeps?: number; refuse?: boolean } = {}): StandIn {
  let sleeps = 0;
  const list: any[] = [];
  const hidden: Array<{ at: number; project: any; showAt: number }> = [];
  const make = (path: string, items: any[]) => {
    const children: any = { numItems: items.length };
    items.forEach((it, i) => (children[i] = it));
    const project: any = { path, name: path.split(/[\\/]/).pop(), rootItem: { children } };
    project.saveAs = (to: string) => {
      if (opts.refuse) return false;
      const taken = premiereTakes(to);
      if (taken === null) return false;
      if (list.length === 1) {
        project.path = taken;
        project.name = taken.split(/[\\/]/).pop();
        return true;
      }
      // The saved project comes back as a new object; the old one no longer reads.
      const at = list.indexOf(project);
      const fresh = make(taken, items);
      project.path = "";
      project.name = "";
      const wait = opts.listAfterSleeps || 0;
      if (wait > 0) {
        list.splice(at, 1);
        hidden.push({ at, project: fresh, showAt: sleeps + wait });
      } else list[at] = fresh;
      return true;
    };
    return project;
  };
  const items = specs.map((s) => clipsAt(s.paths || []));
  specs.forEach((s, i) => list.push(make(s.path, items[i])));
  const objects = list.slice();
  const projects: any = {};
  Object.defineProperty(projects, "numProjects", { get: () => list.length });
  for (let i = 0; i < 8; i++) Object.defineProperty(projects, i, { get: () => list[i] });
  (globalThis as any).app = { projects };
  (globalThis as any).$ = {
    sleep: () => {
      sleeps++;
      for (let h = hidden.length - 1; h >= 0; h--) {
        if (sleeps >= hidden[h].showAt) { list.splice(hidden[h].at, 0, hidden[h].project); hidden.splice(h, 1); }
      }
    },
  };
  return { items, objects, sleeps: () => sleeps };
}

/** One project at `projectPath` holding clips at the given media paths. */
function premiere(projectPath: string, paths: string[]) {
  return premiereProjects([{ path: projectPath, paths }]).items[0];
}
afterEach(() => { delete (globalThis as any).app; delete (globalThis as any).$; });

describe("relink and read-back match paths the way Premiere reports them", () => {
  it("relinks a clip at C:\\Media\\a.mov when c:/media/a.mov was asked for, keyed by the asked path", () => {
    const items = premiere("C:\\P\\Show.prproj", ["C:\\Media\\a.mov"]);
    const r = JSON.parse(relinkMedia("C:\\P\\Show.prproj", JSON.stringify([{ from: "c:/media/a.mov", to: "d:/cfr/a CFR 30.mov" }]))).results;
    expect(r).toEqual({ "c:/media/a.mov": { relinked: 1, failed: 0, errors: [] } });
    expect(items[0].getMediaPath()).toBe("D:\\cfr\\a CFR 30.mov");
  });
  it("finds the items on a path asked for in another slash style and case", () => {
    premiere("C:\\P\\Show.prproj", ["D:\\CFR\\a CFR 30.mov", "C:\\Media\\b.mov"]);
    const out = JSON.parse(getItemsByMediaPath("C:\\P\\Show.prproj", JSON.stringify(["d:/cfr/a cfr 30.mov", "C:\\Media\\b.mov"]))).items;
    expect(out).toEqual({ "d:/cfr/a cfr 30.mov": ["n0"], "C:\\Media\\b.mov": ["n1"] });
  });
  it("keeps case on Mac paths", () => {
    premiere("/p/Show.prproj", ["/Volumes/Media/A.mov"]);
    expect(JSON.parse(getItemsByMediaPath("/p/Show.prproj", JSON.stringify(["/Volumes/Media/a.mov"]))).items).toEqual({ "/Volumes/Media/a.mov": [] });
    const r = JSON.parse(relinkMedia("/p/Show.prproj", JSON.stringify([{ from: "/Volumes/Media/a.mov", to: "/c/a.mov" }]))).results;
    expect(r["/Volumes/Media/a.mov"].relinked).toBe(0);
    expect(JSON.parse(getItemsByMediaPath("/p/Show.prproj", JSON.stringify(["/Volumes//Media/A.mov/"]))).items["/Volumes//Media/A.mov/"]).toEqual(["n0"]);
  });
});

describe("relink by node ID", () => {
  it("leaves items on the path that are not listed alone", () => {
    const items = premiere("/p/Show.prproj", ["/c/a CFR.mov", "/c/a CFR.mov", "/c/a CFR.mov"]);
    const r = JSON.parse(relinkMedia("/p/Show.prproj", JSON.stringify([{ from: "/c/a CFR.mov", to: "/m/a.mp4", ids: ["n0", "n2"] }]))).results;
    expect(r["/c/a CFR.mov"].relinked).toBe(2);
    expect(items.map((i) => i.getMediaPath())).toEqual(["/m/a.mp4", "/c/a CFR.mov", "/m/a.mp4"]);
  });
  it("without ids relinks every item on the path, as before", () => {
    const items = premiere("/p/Show.prproj", ["/c/a.mov", "/c/a.mov"]);
    JSON.parse(relinkMedia("/p/Show.prproj", JSON.stringify([{ from: "/c/a.mov", to: "/m/a.mp4" }])));
    expect(items.map((i) => i.getMediaPath())).toEqual(["/m/a.mp4", "/m/a.mp4"]);
  });
  it("one path can have several pairs, each taking its own items", () => {
    const items = premiere("/p/Show.prproj", ["/m/a.mp4", "/m/a.mp4"]);
    const r = JSON.parse(relinkMedia("/p/Show.prproj", JSON.stringify([
      { from: "/m/a.mp4", to: "/c/one.mov", ids: ["n0"] },
      { from: "/m/a.mp4", to: "/c/two.mov", ids: ["n1"] },
    ]))).results;
    expect(items.map((i) => i.getMediaPath())).toEqual(["/c/one.mov", "/c/two.mov"]);
    expect(r["/m/a.mp4"].relinked).toBe(2);
  });
});

describe("paths handed to Premiere on Windows get backslashes", () => {
  it("the stand-in refuses a forward-slash Windows path, as Premiere does", () => {
    const items = premiere("C:\\P\\Show.prproj", ["C:\\Media\\a.mov"]);
    expect(items[0].changeMediaPath("D:/folder/out/a.mov")).toBe(false);
    expect(items[0].getMediaPath()).toBe("C:\\Media\\a.mov");
  });
  it("relinks to the One folder I choose output, which the folder picker gives with forward slashes", () => {
    const items = premiere("C:\\P\\Show.prproj", ["C:\\Media\\a.mov", "C:\\Media\\b.mov"]);
    const r = JSON.parse(relinkMedia("C:\\P\\Show.prproj", JSON.stringify([
      { from: "C:\\Media\\a.mov", to: "D:/folder/out/a CFR 30.mov" },
      { from: "C:\\Media\\b.mov", to: "d:/folder/out/b CFR 30.mov" },
    ]))).results;
    expect(r["C:\\Media\\a.mov"]).toEqual({ relinked: 1, failed: 0, errors: [] });
    expect(r["C:\\Media\\b.mov"]).toEqual({ relinked: 1, failed: 0, errors: [] });
    expect(items.map((i) => i.getMediaPath())).toEqual(["D:\\folder\\out\\a CFR 30.mov", "D:\\folder\\out\\b CFR 30.mov"]);
  });
  it("Put back restores the original when the record holds the copy with forward slashes", () => {
    const items = premiere("C:\\P\\Show.prproj", ["D:\\folder\\out\\a CFR 30.mov"]);
    const r = JSON.parse(relinkMedia("C:\\P\\Show.prproj", JSON.stringify([{ from: "D:/folder/out/a CFR 30.mov", to: "c:/Media/a.mov" }]))).results;
    expect(r["D:/folder/out/a CFR 30.mov"]).toEqual({ relinked: 1, failed: 0, errors: [] });
    expect(items[0].getMediaPath()).toBe("C:\\Media\\a.mov");
  });
  it("keeps the two slashes of a network path", () => {
    const items = premiere("C:\\P\\Show.prproj", ["\\\\nas\\share\\a.mov"]);
    const r = JSON.parse(relinkMedia("C:\\P\\Show.prproj", JSON.stringify([{ from: "//nas/share/a.mov", to: "//nas/share/out/a CFR.mov" }]))).results;
    expect(r["//nas/share/a.mov"].relinked).toBe(1);
    expect(items[0].getMediaPath()).toBe("\\\\nas\\share\\out\\a CFR.mov");
  });
  it("evens out mixed and doubled slashes, and a drive root", () => {
    const items = premiere("C:\\P\\Show.prproj", ["C:\\Media\\a.mov", "C:\\Media\\b.mov"]);
    JSON.parse(relinkMedia("C:\\P\\Show.prproj", JSON.stringify([
      { from: "C:\\Media\\a.mov", to: "D:\\folder/out//a.mov" },
      { from: "C:\\Media\\b.mov", to: "E:/b.mov" },
    ])));
    expect(items.map((i) => i.getMediaPath())).toEqual(["D:\\folder\\out\\a.mov", "E:\\b.mov"]);
  });
  it("leaves a Mac path with a backslash in a file name alone", () => {
    const items = premiere("/p/Show.prproj", ["/Volumes/Media/a.mov"]);
    const r = JSON.parse(relinkMedia("/p/Show.prproj", JSON.stringify([{ from: "/Volumes/Media/a.mov", to: "/Volumes/Out/a\\b CFR.mov" }]))).results;
    expect(r["/Volumes/Media/a.mov"].relinked).toBe(1);
    expect(items[0].getMediaPath()).toBe("/Volumes/Out/a\\b CFR.mov");
  });
  it("saves the project copy to a forward-slash Windows path", () => {
    premiere("C:\\P\\Show.prproj", []);
    const r = JSON.parse(saveProjectAs("C:\\P\\Show.prproj", "D:/folder/Show CFR.prproj"));
    expect(r).toEqual({ ok: true, path: "D:\\folder\\Show CFR.prproj", name: "Show CFR.prproj" });
  });
  it("finds the project when asked for it in another slash style and case", () => {
    premiere("C:\\P\\Show.prproj", ["C:\\Media\\a.mov"]);
    expect(JSON.parse(getItemsByMediaPath("c:/p/Show.prproj", JSON.stringify(["C:\\Media\\a.mov"]))).items).toEqual({ "C:\\Media\\a.mov": ["n0"] });
  });
});

describe("Save As with other projects open finds the saved project by its new path", () => {
  const A = "D:\\VFR\\Show A.prproj";
  const B = "D:\\VFR\\Show B.prproj";
  const C = "/Volumes/Work/Show C.prproj";
  const copyOf = (p: string) => p.replace(/\.prproj$/, "_linked to CFR media.prproj");
  const names = () => JSON.parse(getOpenProjects()).map((p: any) => p.path);

  it("the stand-in reproduces Premiere: with two open, the object saveAs was called on reads empty afterwards", () => {
    const s = premiereProjects([{ path: A }, { path: B }]);
    expect(s.objects[0].saveAs(copyOf(A))).toBe(true);
    expect(s.objects[0].path).toBe("");
    expect(names()).toEqual([copyOf(A), B]);
  });
  it("one project open still works as before", () => {
    premiereProjects([{ path: A }]);
    expect(JSON.parse(saveProjectAs(A, copyOf(A)))).toEqual({ ok: true, path: copyOf(A), name: "Show A_linked to CFR media.prproj" });
  });
  it("two open, the first chosen: reports the save and the relink goes to the copy", () => {
    const s = premiereProjects([{ path: A, paths: ["D:\\m\\a.mp4"] }, { path: B, paths: ["D:\\m\\b.mp4"] }]);
    expect(JSON.parse(saveProjectAs(A, copyOf(A)))).toEqual({ ok: true, path: copyOf(A), name: "Show A_linked to CFR media.prproj" });
    const r = JSON.parse(relinkMedia(copyOf(A), JSON.stringify([{ from: "D:\\m\\a.mp4", to: "D:/out/a CFR 30.mov" }]))).results;
    expect(r["D:\\m\\a.mp4"].relinked).toBe(1);
    expect(s.items[0][0].getMediaPath()).toBe("D:\\out\\a CFR 30.mov");
    expect(s.items[1][0].getMediaPath()).toBe("D:\\m\\b.mp4");
    expect(names()).toEqual([copyOf(A), B]);
  });
  it("two open, the second chosen", () => {
    premiereProjects([{ path: A }, { path: B }]);
    expect(JSON.parse(saveProjectAs(B, copyOf(B))).ok).toBe(true);
    expect(names()).toEqual([A, copyOf(B)]);
  });
  it("two open, both chosen one after the other, each saved copy is found", () => {
    premiereProjects([{ path: A }, { path: B }]);
    expect(JSON.parse(saveProjectAs(A, copyOf(A))).path).toBe(copyOf(A));
    expect(JSON.parse(saveProjectAs(B, copyOf(B))).path).toBe(copyOf(B));
    expect(names()).toEqual([copyOf(A), copyOf(B)]);
  });
  it("three open, the first, the second, and then both", () => {
    premiereProjects([{ path: A }, { path: B }, { path: C }]);
    expect(JSON.parse(saveProjectAs(A, copyOf(A))).ok).toBe(true);
    premiereProjects([{ path: A }, { path: B }, { path: C }]);
    expect(JSON.parse(saveProjectAs(B, copyOf(B))).ok).toBe(true);
    expect(names()).toEqual([A, copyOf(B), C]);
    premiereProjects([{ path: A }, { path: B }, { path: C }]);
    expect(JSON.parse(saveProjectAs(A, copyOf(A))).ok).toBe(true);
    expect(JSON.parse(saveProjectAs(C, copyOf(C))).ok).toBe(true);
    expect(names()).toEqual([copyOf(A), B, copyOf(C)]);
  });
  it("finds the copy asked for with forward slashes and another drive-letter case", () => {
    premiereProjects([{ path: A }, { path: B }]);
    const r = JSON.parse(saveProjectAs(A, "d:/VFR/Show A_linked to CFR media.prproj"));
    expect(r).toEqual({ ok: true, path: "D:\\VFR\\Show A_linked to CFR media.prproj", name: "Show A_linked to CFR media.prproj" });
  });
  it("a Mac path matches exactly: case counts", () => {
    premiereProjects([{ path: C }, { path: "/Volumes/Work/Other.prproj" }]);
    expect(JSON.parse(saveProjectAs(C, copyOf(C))).ok).toBe(true);
  });
  it("waits a moment when Premiere lists the saved project late", () => {
    const s = premiereProjects([{ path: A }, { path: B }], { listAfterSleeps: 3 });
    expect(JSON.parse(saveProjectAs(A, copyOf(A))).ok).toBe(true);
    expect(s.sleeps()).toBe(3);
  });
  it("gives up after two seconds of waiting, and reports the failure", () => {
    const s = premiereProjects([{ path: A }, { path: B }], { listAfterSleeps: 100 });
    expect(JSON.parse(saveProjectAs(A, copyOf(A))).ok).toBe(false);
    expect(s.sleeps()).toBe(20);
  });
  it("a Save As that truly failed still reports the failure and where the project is", () => {
    premiereProjects([{ path: A }, { path: B }], { refuse: true });
    expect(JSON.parse(saveProjectAs(A, copyOf(A)))).toEqual({ ok: false, path: A, name: "Show A.prproj" });
  });
});

describe("getOpenProjects marks Premiere's active project", () => {
  const A = "/Volumes/Work/Show A.prproj";
  const B = "/Volumes/Work/Show B.prproj";
  const read = () => JSON.parse(getOpenProjects()).map((p: any) => [p.path, p.active]);
  it("by path", () => {
    premiereProjects([{ path: A }, { path: B }]);
    (globalThis as any).app.project = { path: B };
    expect(read()).toEqual([[A, false], [B, true]]);
  });
  it("by documentID when the active project has no path yet", () => {
    const s = premiereProjects([{ path: A }, { path: B }]);
    s.objects[0].documentID = "doc-a";
    s.objects[1].documentID = "doc-b";
    (globalThis as any).app.project = { path: "", documentID: "doc-a" };
    expect(read()).toEqual([[A, true], [B, false]]);
  });
  it("none when app.project can't be read", () => {
    premiereProjects([{ path: A }]);
    Object.defineProperty((globalThis as any).app, "project", { get: () => { throw new Error("no"); } });
    expect(read()).toEqual([[A, false]]);
  });
});

describe("getProjectItems marks offline clips when asked", () => {
  it("left out by default, marked offline with reportOffline", () => {
    const items = [
      { nodeId: "1", name: "a.mp4", type: 1, isSequence: () => false, isOffline: () => false, getMediaPath: () => "/m/a.mp4" },
      { nodeId: "2", name: "b.mp4", type: 1, isSequence: () => false, isOffline: () => true, getMediaPath: () => "/m/b.mp4" },
    ];
    const children: any = { numItems: 2, 0: items[0], 1: items[1] };
    const project = { path: "/p/S.prproj", name: "S.prproj", rootItem: { children } };
    (globalThis as any).app = { projects: { numProjects: 1, 0: project } };
    expect(JSON.parse(getProjectItems(JSON.stringify(["/p/S.prproj"]), "{}")).map((i: any) => i.id)).toEqual(["1"]);
    const marked = JSON.parse(getProjectItems(JSON.stringify(["/p/S.prproj"]), JSON.stringify({ reportOffline: true })));
    expect(marked.map((i: any) => [i.id, !!i.offline])).toEqual([["1", false], ["2", true]]);
  });
});
