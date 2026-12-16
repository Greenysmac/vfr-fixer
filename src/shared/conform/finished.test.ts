import { describe, it, expect } from "vitest";
import { finishedAfterRun, finishedSources, rowsLeft, finishedKey, addFinished, NO_CLIP_LINE } from "./finished";

const st = (source: string, state: string, detail = "", partial?: boolean) => ({ source, state, detail, partial });

describe("finishedSources", () => {
  it("counts relinked files and files no clip uses any more, not failed or other skipped ones", () => {
    const f = finishedSources([
      st("/m/a.mp4", "relinked"), st("/m/b.mp4", "failed", "x"), st("/m/c.mp4", "skipped", "You chose to leave it as it is."),
      st("/m/d.mp4", "skipped", NO_CLIP_LINE), st("/m/e.mp4", "converted", "Now used in a sequence"),
    ]);
    expect(f).toEqual(["/m/a.mp4", "/m/d.mp4"]);
  });
});

describe("rowsLeft", () => {
  const rows = [
    { id: "1", projectId: "P", path: "/m/a.mp4" }, { id: "2", projectId: "P", path: "/m/a.mp4" },
    { id: "3", projectId: "P", path: "/m/b.mp4" }, { id: "4", projectId: "Q", path: "/m/c.mp4" },
  ];
  it("drops every clip of a finished file and keeps the others of that project", () => {
    expect(rowsLeft(rows, "P", new Set([finishedKey("P", "/m/a.mp4")])).map((r) => r.id)).toEqual(["3"]);
  });
  it("is empty when everything is finished", () => {
    expect(rowsLeft(rows, "P", new Set([finishedKey("P", "/m/a.mp4"), finishedKey("P", "/m/b.mp4")]))).toEqual([]);
  });
  it("keeps everything when nothing is finished", () => {
    expect(rowsLeft(rows, "P", new Set()).map((r) => r.id)).toEqual(["1", "2", "3"]);
  });
});

describe("a file with only some clips relinked", () => {
  it("is not finished, so it stays in the list", () => {
    expect(finishedSources([st("/m/a.mp4", "relinked", "1 clip relinked, 1 couldn't be", true), st("/m/b.mp4", "relinked")])).toEqual(["/m/b.mp4"]);
  });
});

describe("finished files are kept by project and path", () => {
  const rows = [{ id: "1", projectId: "P", path: "/m/a.mp4" }, { id: "2", projectId: "Q", path: "/m/a.mp4" }];
  it("a file conformed in one project still shows in another project that uses the same path", () => {
    const done = addFinished(new Set(), "P", ["/m/a.mp4"]);
    expect(rowsLeft(rows, "P", done)).toEqual([]);
    expect(rowsLeft(rows, "Q", done).map((r) => r.id)).toEqual(["2"]);
  });
  it("when Premiere moves to a copy, what was finished follows the project", () => {
    const before = addFinished(new Set(), "P", ["/m/a.mp4"]);
    const after = addFinished(before, "P2", ["/m/b.mp4"], "P");
    const moved = [{ id: "1", projectId: "P2", path: "/m/a.mp4" }, { id: "3", projectId: "P2", path: "/m/b.mp4" }, { id: "4", projectId: "P2", path: "/m/c.mp4" }];
    expect(rowsLeft(moved, "P2", after).map((r) => r.id)).toEqual(["4"]);
  });
});

describe("finishedAfterRun", () => {
  const list = [st("/m/a.mp4", "relinked"), st("/m/b.mp4", "failed", "x")];
  it("finishes the relinked files of a run that completed with the project saved", () => {
    expect(finishedAfterRun(list, true)).toEqual(["/m/a.mp4"]);
  });
  it("finishes nothing when the run ended in an error, so the files stay in the list", () => {
    expect(finishedAfterRun(list, false)).toEqual([]);
  });
});
