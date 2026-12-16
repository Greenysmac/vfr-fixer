import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Flow, FlowProps } from "./App";
import { runScan, OFFLINE_LINE } from "./useScan";
import {
  undoResultLine,
  chunk,
  mergeApplyResults,
  tagProgressLine,
  defaultSelection,
  parseRange,
  shortRate,
  tagPreviewLine,
  tagResultLine,
  undoExplainLine,
  exportExplainLine,
  tagButtonLabel,
  savedListLine,
  replaceProjectId,
  moveRowsToProject,
  withTagStatuses,
  nextProjectState,
  sameProjects,
  undoBatchWithTagsLeft,
  LOOKING_FOR_PROJECTS_LINE,
} from "./flow";
import { HOST_UPDATE_LINE } from "../lib/host-check";
import { finishedKey } from "../../shared/conform/finished";
import { putBackAside, putBackConfirm } from "./PutBackPanel";
import type { ScanResult } from "../../shared/types";
import { DEFAULT_SETTINGS } from "../lib/settings";

const row = (id: string, extra: Partial<ScanResult> = {}): ScanResult => ({
  id,
  name: `${id}.mp4`,
  binPath: "Test.prproj/Footage",
  mediaKind: "movie",
  frameRate: "29.938",
  reason: "FrameRate range: 18.394-30",
  tagged: false,
  selected: true,
  projectId: "0",
  path: `/media/${id}.mp4`,
  ...extra,
});

const base: FlowProps = {
  isCepMode: true,
  engineReady: true,
  engineError: null,
  projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }],
  projectsError: null,
  selectedProjectIds: ["0"],
  onProjectsChange: () => {},
  onRefreshProjects: () => {},
  scanning: false,
  progress: null,
  summary: null,
  unreadable: [],
  scanError: null,
  onScan: () => {},
  results: [],
  onToggleSelect: () => {},
  onSetAll: () => {},
  choice: { field: "comment", label: false, labelIndex: 7, searchBin: true },
  onChoiceChange: () => {},
  tagging: false,
  tagProgress: null,
  onTag: () => {},
  tagOutcome: null,
  undoBatch: null,
  onUndo: () => {},
};

const render = (p: Partial<FlowProps>) => renderToStaticMarkup(<Flow {...base} {...p} />);
// 0.70: the main button of a screen is the blue .btn; the earlier screens kept inside (Tag, the file list) use theirs.
const primaries = (html: string) => (html.match(/class="(btn|primary-button)"/g) || []).length;
const dis = (html: string, label: string) => new RegExp(`<button[^>]*disabled=""[^>]*>${label}<`).test(html);

describe("the panel flow, state by state", () => {
  it("before a scan: Scan this project is the one main button and says nothing changes until you choose to fix", () => {
    const html = render({});
    expect(primaries(html)).toBe(1);
    expect(html).toMatch(/class="btn"[^>]*>Scan this project</);
    expect(html).toContain("Nothing changes until you choose to fix.");
  });

  it("with no project open, the start card says what to do", () => {
    const html = render({ projects: [], selectedProjectIds: [] });
    expect(html).toContain("No project open");
    expect(html).toContain("Open a project in Premiere, then scan it here.");
    expect(html).toContain("Refresh the list");
  });

  it("after a scan: Next is the main button, Scan again goes secondary, all rows chosen, Tag and the file list under More", () => {
    const results = [row("a"), row("b")];
    const html = render({
      results,
      summary: { totalVfr: 2, uniquePaths: 2, candidatesVisited: 5, alreadyTagged: 0, errors: 0 },
    });
    expect(html).toMatch(/class="btn"[^>]*>Next: fix 2 clips</);
    expect(html).toMatch(/class="btn2"[^>]*>Scan again</);
    expect(html).toContain("2 clips may drift out of sync");
    expect(html).toContain("2 of 2 chosen");
    expect(html).toContain("<summary>More with these clips</summary>");
    // 0.70: Mark them in the project, Save a list of the files, Send to Media Encoder instead.
    expect(html.indexOf("More with these clips")).toBeLessThan(html.indexOf("Adds [VFR] to each clip&#x27;s Comment, so you can find them later."));
    expect(html).toMatch(/class="btn2"[^>]*>Mark them in the project</);
    expect(html.indexOf(">Mark them in the project<")).toBeLessThan(html.indexOf(">Save a list of the files<"));
    expect(html.indexOf(">Save a list of the files<")).toBeLessThan(html.indexOf(">Send to Media Encoder instead<"));
    // The Fix step's panel is mounted from the first results on, hidden on Scan (it draws nothing there).
    expect(html).toContain('class="conform-slot"');
  });

  it("a failed scan shows the error, not a zero", () => {
    const html = render({
      scanError: "Scan stopped. Premiere could not list the project's clips: JSON.parse",
      summary: { totalVfr: 0, uniquePaths: 0, candidatesVisited: 0, alreadyTagged: 0, errors: 1 },
    });
    expect(html).toContain('class="say is-error"');
    expect(html).toContain("The scan didn&#x27;t finish.");
    expect(html).toContain("JSON.parse");
    expect(html).not.toContain("None of the");
  });

  it("after tagging: the outcome and Undo explain themselves under More", () => {
    const results = [row("a", { tagged: true }), row("b", { tagged: true })];
    const html = render({
      results,
      summary: { totalVfr: 2, uniquePaths: 2, candidatesVisited: 5, alreadyTagged: 0, errors: 0 },
      tagOutcome: { line: "Marked 2 clips: [VFR] in Comment.", isError: false },
      undoBatch: {
        timestamp: 1,
        items: ["a", "b"].map((id) => ({
          id, nodeId: id, projectId: "0", metadataField: "comment" as const,
          originalValue: "", labelApplied: true, originalLabel: 0,
        })),
      },
    });
    expect(html).not.toContain(">Tag 0 clips<");
    expect(html).not.toContain("Write [VFR] in");
    expect(html).toContain("Marked 2 clips: [VFR] in Comment.");
    expect(html).toMatch(/Marked 2 clips: \[VFR\] in Comment\. <button type="button" class="lnk">Undo</);
    expect(html).toContain("Undo puts back the Comment text and label these 2 clips had before.");
    expect(html).toContain("Save a list of the files");
  });
});

describe("0.70 layout", () => {
  it("the header has the name, How it works and Settings; the version sits at the bottom of Settings", () => {
    const html = render({});
    expect(html).toContain('<span class="name">VFR Fixer</span>');
    expect(html.indexOf('aria-label="How it works"')).toBeLessThan(html.indexOf('aria-label="Settings"'));
    expect(html.indexOf('aria-label="Settings"')).toBeLessThan(html.indexOf('class="projrow"'));
    const settings = render({ initialScreen: "settings", settings: { ...DEFAULT_SETTINGS, setupDone: true } });
    expect(settings).toMatch(/class="version">VFR Fixer \d/);
  });
  it("the first run opens on Let's test this computer, not the steps", () => {
    const html = render({ settings: { ...DEFAULT_SETTINGS } });
    expect(html).toContain("Let&#x27;s test this computer");
    expect(html).not.toContain('class="steps"');
    expect(html).not.toContain("Scan this project");
    expect(html).toContain("github.com");
  });
  it("Settings and How it works can't be opened while a fix runs, so the Fix step stays mounted", () => {
    const html = render({ conforming: true });
    expect(html).toMatch(/aria-label="How it works"[^>]*disabled=""/);
    expect(html).toMatch(/aria-label="Settings"[^>]*disabled=""/);
  });
  it("after a scan, the project is one line with Scan again, and the tag options are under More", () => {
    const html = render({ results: [row("a")], summary: { totalVfr: 1, uniquePaths: 1, candidatesVisited: 2, alreadyTagged: 0, errors: 0 } });
    expect(html).toContain('<span class="nm">Test</span>');
    expect(html).not.toContain("Refresh the list");
    expect(html).not.toContain("Write [VFR] in");
    expect(html).toContain("Adds [VFR] to each clip&#x27;s Comment, so you can find them later.");
  });
  it("the list shows the rate and how far it dips", () => {
    const media = { frameRate: 29.938, frameRateMax: 30, frameRateMin: 18.394, frameRateOriginal: null } as any;
    const html = render({ results: [row("a", { media })], summary: { totalVfr: 1, uniquePaths: 1, candidatesVisited: 2, alreadyTagged: 0, errors: 0 } });
    expect(html).toContain("30 fps, dips to 18");
  });
});

describe("the explanation lines", () => {
  it("the preview names the column, the label and the search bin", () => {
    const line = tagPreviewLine(
      [row("a"), row("b"), row("c", { tagged: true })],
      { field: "logNote", label: true, labelIndex: 7, searchBin: true },
      ["VFR CEP checker"]
    );
    expect(line).toBe(
      "Adds [VFR] to each clip's Log Note and labels it mango, so you can find them later. A search bin, VFR Fixer, at the top of VFR CEP checker lists them."
    );
  });

  it("the result line reports tags, labels, the bin and skips", () => {
    const line = tagResultLine(
      {
        taggedCount: 3, skippedAlreadyTagged: 1, skippedNoFrameRate: 0, labeledCount: 3,
        restorableCount: 3, errors: [], searchBin: { name: "VFR Fixer", createdCount: 1, skippedCount: 0 },
      },
      { field: "comment", label: true, labelIndex: 7, searchBin: true }
    );
    expect(line).toBe(
      "Marked 3 clips: [VFR] in Comment, mango label. Added the VFR Fixer search bin at the top of the project. 1 clip already had the mark and was left alone."
    );
  });

  it("a project tagged before 0.70 keeps its VFR Scanner bin, and the line names it", () => {
    const line = tagResultLine(
      {
        taggedCount: 1, skippedAlreadyTagged: 0, skippedNoFrameRate: 0, labeledCount: 0,
        restorableCount: 1, errors: [], searchBin: { name: "VFR Scanner", createdCount: 0, skippedCount: 1 },
      },
      { field: "comment", label: false, labelIndex: 7, searchBin: true }
    );
    expect(line).toBe("Marked 1 clip: [VFR] in Comment. The VFR Scanner search bin was already there.");
    const merged = mergeApplyResults([
      { taggedCount: 1, skippedAlreadyTagged: 0, skippedNoFrameRate: 0, restorableCount: 1, errors: [], searchBin: { name: "VFR Scanner", createdCount: 0, skippedCount: 1 } },
    ]);
    expect(merged.searchBin.name).toBe("VFR Scanner");
  });

  it("the result line says it for one clip and them for more; a partial label names its count", () => {
    const res = (taggedCount: number, labeledCount: number) => ({
      taggedCount, skippedAlreadyTagged: 0, skippedNoFrameRate: 0, labeledCount, restorableCount: taggedCount, errors: [], searchBin: null as any,
    });
    const choice = { field: "comment" as const, label: true, labelIndex: 15, searchBin: false };
    expect(tagResultLine(res(1, 1), choice)).toBe("Marked 1 clip: [VFR] in Comment, yellow label.");
    expect(tagResultLine(res(4, 4), choice)).toBe("Marked 4 clips: [VFR] in Comment, yellow label.");
    expect(tagResultLine(res(4, 3), choice)).toBe("Marked 4 clips: [VFR] in Comment, yellow label on 3 clips.");
    expect(tagResultLine({ ...res(0, 0), errors: ["Premiere said no."] }, choice)).toBe("Couldn't mark 1 clip: Premiere said no.");
  });

  it("with every clip already marked, Mark says so", () => {
    const all = [row("a", { tagged: true, selected: false })];
    expect(tagPreviewLine([], { field: "comment", label: false, labelIndex: 0, searchBin: true }, ["P"], all))
      .toBe("Every clip here is already marked.");
  });

  it("the file list counts files and clips apart", () => {
    expect(exportExplainLine(14, 23)).toBe("A text file next to the project, with the 14 files behind these 23 clips.");
    expect(exportExplainLine(2, 2)).toBe("A text file next to the project.");
    expect(savedListLine(14, "list.txt", "VFR CEP checker")).toBe("Saved list.txt next to VFR CEP checker.");
  });


  it("undo says what came back", () => {
    expect(undoResultLine({ restoredCount: 23, skippedCount: 0, errors: [] }, "comment", true))
      .toBe("Mark removed from 23 clips.");
  });

  it("undo explains what comes back", () => {
    expect(undoExplainLine(1, "description", false)).toContain("Undo puts back the Description text this clip had before.");
  });

  it("every clip starts chosen for fixing, tagged or not", () => {
    const out = defaultSelection([row("a"), row("b", { tagged: true })]);
    expect(out.map((r) => r.selected)).toEqual([true, true]);
  });


  it("ranges and rates read cleanly", () => {
    expect(parseRange("FrameRate range: 18.394-30")).toEqual({ min: 18.394, max: 30 });
    expect(parseRange("FrameRate_Mode: Variable")).toBeNull();
    expect(shortRate("29.938")).toBe("29.94");
    expect(shortRate("30.000")).toBe("30");
  });
});

describe("tagging in batches", () => {
  it("splits, counts and merges", () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7, 8, 9], 4).map((c) => c.length)).toEqual([4, 4, 1]);
    const part = (n: number, created: number, existed: number) => ({
      taggedCount: n, skippedAlreadyTagged: 0, skippedNoFrameRate: 0, labeledCount: n,
      restorableCount: n, errors: [], taggedItems: [],
      searchBin: { name: "VFR Fixer", createdCount: created, skippedCount: existed },
    });
    const m = mergeApplyResults([part(4, 1, 0), part(4, 0, 1), part(1, 0, 1)]);
    expect([m.taggedCount, m.labeledCount, m.searchBin.createdCount]).toEqual([9, 9, 1]);
    expect(tagProgressLine(4, 9, false)).toBe("Marking clip 5 of 9. Premiere takes a second or two per clip.");
  });

  it("while tagging, the panel shows the count instead of a result", () => {
    const html = render({
      results: [row("a")],
      summary: { totalVfr: 1, uniquePaths: 1, candidatesVisited: 1, alreadyTagged: 0, errors: 0 },
      tagging: true,
      tagProgress: { done: 0, total: 1, undoing: false },
    });
    expect(html).toContain("Marking clip 1 of 1.");
    expect(html).toContain(">Marking<");
  });
});

describe("runScan", () => {
  it("keeps VFR clips, marks the tagged ones, and counts unreadable files", async () => {
    const bridge: any = {
      getProjectItems: async () => [
        { id: "n1", name: "a.mp4", mediaPath: "/a.mp4", binPath: "P", projectId: "0" },
        { id: "n2", name: "b.mp4", mediaPath: "/b.mp4", binPath: "P", projectId: "0" },
        { id: "n3", name: "c.mov", mediaPath: "/c.mov", binPath: "P", projectId: "0" },
        { id: "n4", name: "a copy.mp4", mediaPath: "/a.mp4", binPath: "P/Bin", projectId: "0" },
      ],
      refreshTagStatuses: async (items: any[]) => items.map((i) => ({ nodeId: i.nodeId, tagged: i.nodeId === "n4" })),
    };
    const vfr = (p: string) => ({ path: p, isTargetType: true, mediaKind: "movie", isVfr: true, vfrReasons: ["FrameRate range: 15-60"], videoTrackCount: 1, audioTrackCount: 1, frameRate: "59.606" });
    const engine: any = {
      scanPaths: async (paths: string[], onProgress: any) => {
        const m = new Map();
        paths.forEach((p, i) => {
          if (p === "/a.mp4") m.set(p, vfr(p));
          else if (p === "/b.mp4") m.set(p, { ...vfr(p), isVfr: false, vfrReasons: [] });
          else m.set(p, { ...vfr(p), error: "ENOENT" });
          onProgress(i + 1, paths.length);
        });
        return m;
      },
    };
    const seen: any[] = [];
    const out = await runScan(bridge, engine, ["0"], (p) => seen.push(p));
    expect(out.results.map((r) => [r.id, r.tagged, r.selected])).toEqual([
      ["n1", false, true],
      ["n4", true, true],
    ]);
    expect(out.summary).toEqual({ totalVfr: 2, uniquePaths: 1, candidatesVisited: 4, alreadyTagged: 1, errors: 1 });
    expect(seen[seen.length - 1]).toEqual({ done: 3, total: 3 });
  });

  it("keeps each file's stamp, taken before MediaInfo reads it", async () => {
    const order: string[] = [];
    const bridge: any = {
      getProjectItems: async () => [{ id: "n1", name: "a.mp4", mediaPath: "/a.mp4", binPath: "P", projectId: "0" }],
      refreshTagStatuses: async (items: any[]) => items.map((i) => ({ nodeId: i.nodeId, tagged: false })),
    };
    const engine: any = {
      scanPaths: async (paths: string[]) => { order.push("read"); return new Map(paths.map((p) => [p, { path: p, isTargetType: true, mediaKind: "movie", isVfr: true, vfrReasons: [], frameRate: "30" }])); },
    };
    const out = await runScan(bridge, engine, ["0"], undefined, (p) => { order.push("stamp " + p); return "10:1"; });
    expect(order).toEqual(["stamp /a.mp4", "read"]);
    expect(out.results[0].mediaStamp).toBe("10:1");
  });

  it("an offline clip is listed under the files that couldn't be read, not dropped without a word, on Windows too", async () => {
    let asked: any = null;
    const bridge: any = {
      getProjectItems: async (_ids: string[], o: any) => { asked = o; return [
        { id: "n1", name: "a.mp4", mediaPath: "/a.mp4", binPath: "P", projectId: "0" },
        { id: "n2", name: "gone.mp4", mediaPath: "/gone.mp4", binPath: "P", projectId: "0", offline: true },
      ]; },
      refreshTagStatuses: async (items: any[]) => items.map((i) => ({ nodeId: i.nodeId, tagged: false })),
    };
    const read: string[] = [];
    const engine: any = { scanPaths: async (paths: string[]) => { read.push(...paths); return new Map(paths.map((p) => [p, { path: p, isTargetType: true, mediaKind: "movie", isVfr: true, vfrReasons: [], frameRate: "30" }])); } };
    const out = await runScan(bridge, engine, ["0"]);
    expect(asked.reportOffline).toBe(true);
    expect(read).toEqual(["/a.mp4"]);
    expect(out.unreadable).toEqual([{ path: "/gone.mp4", error: OFFLINE_LINE }]);
  });

  it("a Premiere failure rejects; the panel shows it", async () => {
    const bridge: any = { getProjectItems: async () => { throw new Error("JSON.parse"); } };
    await expect(runScan(bridge, {} as any, ["0"])).rejects.toThrow("JSON.parse");
  });
});

describe("while a fix runs", () => {
  const results = [row("a"), row("b")];
  const summary = { totalVfr: 2, uniquePaths: 2, candidatesVisited: 5, alreadyTagged: 0, errors: 0 };
  it("Settings, Scan again and the project choice are off", () => {
    const projects = [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }, { id: "1", name: "Other.prproj", path: "/p/Other.prproj" }];
    const html = render({ results, summary, conforming: true, projects });
    expect(html).toMatch(/aria-label="Settings"[^>]*disabled=""/);
    expect(dis(html, "Scan again")).toBe(true);
    expect(html).toMatch(/<button type="button" class="nm pick"[^>]*disabled=""/);
  });
  it("the project list's Refresh is off too", () => {
    const projects = [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }, { id: "1", name: "Other.prproj", path: "/p/Other.prproj" }];
    expect(dis(render({ conforming: true, projects, initialPickerOpen: true }), "Refresh the list")).toBe(true);
  });
  it("and are on again when it ends", () => {
    const html = render({ results, summary, conforming: false });
    expect(html).not.toMatch(/aria-label="Settings"[^>]*disabled=""/);
    const projects = [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }, { id: "1", name: "Other.prproj", path: "/p/Other.prproj" }];
    expect(dis(render({ conforming: false, projects, initialPickerOpen: true }), "Refresh the list")).toBe(false);
  });
  it("moving to the copy swaps the project id in the choice and the rows", () => {
    expect(replaceProjectId(["/p/A.prproj", "/p/B.prproj"], "/p/A.prproj", "/p/A_linked.prproj")).toEqual(["/p/A_linked.prproj", "/p/B.prproj"]);
    expect(replaceProjectId(["/p/A.prproj", "/p/A_linked.prproj"], "/p/A.prproj", "/p/A_linked.prproj")).toEqual(["/p/A_linked.prproj"]);
    const moved = moveRowsToProject([row("a", { projectId: "/p/A.prproj" }), row("b", { projectId: "/p/B.prproj" })], "/p/A.prproj", "/p/A_linked.prproj");
    expect(moved.map((r) => r.projectId)).toEqual(["/p/A_linked.prproj", "/p/B.prproj"]);
  });
});

describe("the Tagged chips follow Premiere after a conform or a Put back", () => {
  const A = "/p/A.prproj";
  const COPY = "/p/A_linked to CFR media.prproj";
  it("a conform that took the tag off the relinked clips clears their chips", () => {
    const rows = [row("a", { projectId: COPY, tagged: true }), row("b", { projectId: COPY, tagged: true })];
    const asked = rows.map((r) => ({ nodeId: r.id, projectId: r.projectId }));
    const out = withTagStatuses(rows, asked, [{ nodeId: "a", tagged: false }, { nodeId: "b", tagged: true }]);
    expect(out.map((r) => r.tagged)).toEqual([false, true]);
    expect(out[1]).toBe(rows[1]);
  });
  it("Put back that wrote the tags back shows the chips again", () => {
    const rows = [row("a", { projectId: COPY, tagged: false })];
    expect(withTagStatuses(rows, [{ nodeId: "a", projectId: COPY }], [{ nodeId: "a", tagged: true }])[0].tagged).toBe(true);
  });
  it("matches by project as well as clip, since a copy keeps the original's clip IDs", () => {
    const rows = [row("a", { projectId: A, tagged: true }), row("a", { projectId: COPY, tagged: true })];
    const out = withTagStatuses(rows, [{ nodeId: "a", projectId: COPY }], [{ nodeId: "a", tagged: false }]);
    expect(out.map((r) => r.tagged)).toEqual([true, false]);
  });
  it("a row with no answer keeps its chip", () => {
    const rows = [row("a", { projectId: COPY, tagged: true })];
    expect(withTagStatuses(rows, [{ nodeId: "a", projectId: COPY }], [])[0].tagged).toBe(true);
  });
  it("the clip list draws no Tagged chip for a clip whose tag came off", () => {
    const summary = { totalVfr: 1, uniquePaths: 1, candidatesVisited: 2, alreadyTagged: 0, errors: 0 };
    expect(render({ results: [row("a", { tagged: true })], summary })).toContain('<span class="chip">Marked</span>');
    expect(render({ results: [row("a", { tagged: false })], summary })).not.toContain('<span class="chip">Marked</span>');
  });
});


describe("A1: the project list keeps itself current", () => {
  type P = { id: string; name: string; path: string; active?: boolean };
  const a: P = { id: "/p/A.prproj", name: "A.prproj", path: "/p/A.prproj" };
  const b: P = { id: "/p/B.prproj", name: "B.prproj", path: "/p/B.prproj" };
  it("a refresh that finds the same projects changes nothing: the same arrays come back", () => {
    const projects = [a, b];
    const selected = [a.id];
    const next = nextProjectState(projects, selected, [{ ...a }, { ...b }]);
    expect(next.projects).toBe(projects);
    expect(next.selected).toBe(selected);
  });
  it("a project that opens since is listed, and a lone one is chosen", () => {
    expect(nextProjectState([], [], [a])).toEqual({ projects: [a], selected: [a.id] });
  });
  it("a lone project the user unticked stays unticked on the next refresh", () => {
    const projects = [a];
    expect(nextProjectState(projects, [], [{ ...a }]).selected).toEqual([]);
  });
  it("a project that closed leaves the choice", () => {
    expect(nextProjectState([a, b], [a.id, b.id], [b]).selected).toEqual([b.id]);
  });
  it("several open: Home starts on Premiere's active project", () => {
    expect(nextProjectState([], [], [a, { ...b, active: true }], { follow: true }).selected).toEqual([b.id]);
  });
  it("with no scan for the choice and nothing running, the choice follows the active project", () => {
    expect(nextProjectState([a, { ...b, active: true }], [b.id], [{ ...a, active: true }, b], { follow: true }).selected).toEqual([a.id]);
  });
  it("results on screen or a run hold the choice; it changes only if its project closes", () => {
    expect(nextProjectState([a, { ...b, active: true }], [b.id], [{ ...a, active: true }, b], { follow: false }).selected).toEqual([b.id]);
    expect(nextProjectState([a, b], [b.id], [{ ...a, active: true }], { follow: false }).selected).toEqual([a.id]);
  });
  it("a hand pick stays until that project closes, then the active one is chosen", () => {
    expect(nextProjectState([a, { ...b, active: true }], [b.id], [{ ...a, active: true }, b], { handPicked: true, follow: true }).selected).toEqual([b.id]);
    expect(nextProjectState([a, b], [b.id], [{ ...a, active: true }], { handPicked: true, follow: true }).selected).toEqual([a.id]);
    // Unticking everything by hand stays that way.
    expect(nextProjectState([{ ...a, active: true }, b], [], [{ ...a, active: true }, b], { handPicked: true, follow: true }).selected).toEqual([]);
  });
});

describe("A2: a scan with no VFR clips ends cleanly", () => {
  const html = render({ summary: { totalVfr: 0, uniquePaths: 0, candidatesVisited: 9, alreadyTagged: 0, errors: 0 }, results: [] });
  it("the heading says there is nothing to fix, and Scan again is secondary", () => {
    expect(html).toContain("Nothing to fix. All 9 clips play steady.");
    expect(html).toMatch(/class="btn2"[^>]*>Scan again</);
    expect(primaries(html)).toBe(0);
  });
  it("no Next, no tag and no file list", () => {
    expect(html).not.toContain("Next: fix");
    expect(html).not.toContain("More with these clips");
    expect(html).not.toContain("Save a list of the files");
  });
});

describe("A3: the file list is under More, and optional", () => {
  it("sits in More with these clips", () => {
    const html = render({ results: [row("a")], summary: { totalVfr: 1, uniquePaths: 1, candidatesVisited: 2, alreadyTagged: 0, errors: 0 } });
    expect(html.indexOf("More with these clips")).toBeLessThan(html.indexOf("Save a list of the files"));
  });
});

describe("A5: after a fix, fixed clips leave Tag and the file list", () => {
  const summary = { totalVfr: 7, uniquePaths: 7, candidatesVisited: 9, alreadyTagged: 0, errors: 0 };
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  const results = ids.map((id) => row(id));
  const relinked = (which: string[]) => new Set(which.map((id) => finishedKey("0", `/media/${id}.mp4`)));
  it("the heading counts what is left and a line says what plays fixed copies; the rows say Fixed and lose the tick box", () => {
    const html = render({ results, summary, relinkedKeys: relinked(["a", "b", "c", "d", "e"]) });
    expect(html).toContain("2 clips may drift out of sync");
    expect(html).toContain("5 already play fixed copies.");
    expect((html.match(/<span class="state st-done">/g) || []).length).toBe(5);
    expect((html.match(/<input class="chk"/g) || []).length).toBe(2);
    expect(html).toMatch(/class="btn2"[^>]*>Mark them in the project</);
    expect(html).toContain("2 of 2 chosen");
  });
  it("one clip left reads in the singular", () => {
    const html = render({ results, summary, relinkedKeys: relinked(["a"]) });
    expect(html).toContain("1 already plays a fixed copy.");
  });
  it("with every clip fixed: no Next, no Tag button, and the heading says why", () => {
    const html = render({ results, summary, relinkedKeys: relinked(ids) });
    expect(html).toContain("7 clips here play fixed copies from VFR Fixer.");
    expect(html).not.toContain(">Mark them in the project<");
    expect(html).not.toContain("Next: fix");
    expect(primaries(html)).toBe(0);
    expect(html).not.toContain("Save a list of the files</button>");
    expect(html).not.toMatch(/\b0 VFR media files?\b/);
  });
});

describe("no sentence or button with a 0 count", () => {
  const summary = { totalVfr: 2, uniquePaths: 2, candidatesVisited: 3, alreadyTagged: 2, errors: 0 };
  it("every clip already tagged: the Tag button is off and plain", () => {
    const html = render({ results: [row("a", { tagged: true, selected: false }), row("b", { tagged: true, selected: false })], summary });
    expect(html).toMatch(/disabled="">Mark them in the project</);
    expect(html).toContain("Every clip here is already marked.");
  });
  it("nothing chosen: Next asks to choose, the file list says to choose, and no button carries a count", () => {
    const html = render({ results: [row("a", { selected: false })], summary: { ...summary, alreadyTagged: 0 } });
    expect(html).toMatch(/disabled="">Choose clips to fix</);
    expect(html).toContain("Choose at least one clip to list its file.");
    expect(html).toMatch(/disabled="">Save a list of the files</);
    expect(html).toMatch(/disabled="">Mark them in the project</);
    expect(html).not.toMatch(/\b0 (VFR )?media files?\b|Tag 0|fix 0/);
  });
  it("the labels themselves", () => {
    expect(tagButtonLabel(0, false)).toBe("Mark them in the project");
    expect(tagButtonLabel(3, false)).toBe("Mark them in the project");
    expect(tagButtonLabel(3, true)).toBe("Marking");
    expect(exportExplainLine(0, 0)).toBe("Choose at least one clip to list its file.");
  });
});

describe("A19: the chosen projects changed since the scan", () => {
  const projects = [{ id: "X", name: "X.prproj", path: "/p/X.prproj" }, { id: "Y", name: "Y.prproj", path: "/p/Y.prproj" }];
  const results = [row("a", { projectId: "X" })];
  const summary = { totalVfr: 7, uniquePaths: 7, candidatesVisited: 9, alreadyTagged: 0, errors: 0 };
  it("Scan is current again, the line says why, and the results and the Fix step are hidden", () => {
    const html = render({ projects, selectedProjectIds: ["Y"], scannedProjectIds: ["X"], results, summary });
    expect(html).toContain("The chosen projects changed since the scan. Scan again to see them as they are now.");
    expect(html).toMatch(/class="btn"[^>]*>Scan this project</);
    expect(html).not.toContain("may drift");
    expect(html).not.toContain("a.mp4");
    expect(html).toContain('class="conform-slot" data-conform="" hidden=""');
    expect(html).toMatch(/<li class="on" aria-current="step">/);
  });
  it("the count on Scan is live", () => {
    const html = render({ projects, selectedProjectIds: ["X", "Y"], scannedProjectIds: ["X"], results, summary });
    expect(html).toMatch(/class="btn"[^>]*>Scan 2 projects</);
  });
  it("choosing the scanned projects again brings the results back", () => {
    const html = render({ projects, selectedProjectIds: ["X"], scannedProjectIds: ["X"], results, summary });
    expect(html).toContain("1 clip may drift out of sync");
    expect(html).toContain(">Scan again<");
  });
  it("order doesn't matter", () => {
    expect(sameProjects(["X", "Y"], ["Y", "X"])).toBe(true);
    expect(sameProjects(["X"], ["X", "Y"])).toBe(false);
  });
});

describe("A10: Put the originals back", () => {
  it("the aside says what it does in the project's name", () => {
    expect(putBackAside(5, "Trip")).toBe("5 files here play new files from VFR Fixer.");
    expect(putBackAside(1, "Trip")).toBe("1 file here plays a new file from VFR Fixer.");
    // The confirm, in place of the button.
    expect(putBackConfirm("Trip")).toBe("Trip will play the original files again. The new files stay on disk.");
  });
});

describe("A13: a scan can be stopped", () => {
  it("Stop takes the place of Scan while it runs", () => {
    const html = render({ scanning: true, onStopScan: () => {} });
    expect(html).toMatch(/<button type="button" class="btn2">Stop</);
    expect(html).toContain("Listing the clips in the project.");
    expect(render({ scanning: true, onStopScan: () => {}, progress: { done: 2, total: 5 } as any })).toContain("Scanning file 2 of 5.");
  });
  it("after Stop the line says nothing changed, and Scan starts over", () => {
    const html = render({ scanStopped: true });
    expect(html).toContain("Scan stopped. Nothing in the project changed.");
    expect(html).toMatch(/class="btn"[^>]*>Scan this project</);
  });
  it("runScan stops between files and keeps nothing", async () => {
    const { runScan: scan, ScanStopped } = await import("./useScan");
    let stop = false;
    const read: string[] = [];
    const bridge: any = {
      getProjectItems: async () => ["/a.mp4", "/b.mp4", "/c.mp4"].map((p, i) => ({ id: "n" + i, name: p, mediaPath: p, binPath: "P", projectId: "0" })),
      refreshTagStatuses: async () => { throw new Error("not reached"); },
    };
    const engine: any = {
      scanPaths: async (paths: string[], onProgress: any) => {
        const m = new Map();
        for (let i = 0; i < paths.length; i++) {
          read.push(paths[i]);
          m.set(paths[i], { isTargetType: true, isVfr: true, vfrReasons: [], frameRate: "30" });
          if (i === 0) stop = true;
          onProgress(i + 1, paths.length);
        }
        return m;
      },
    };
    await expect(scan(bridge, engine, ["0"], undefined, undefined, () => stop)).rejects.toBeInstanceOf(ScanStopped);
    expect(read).toEqual(["/a.mp4"]);
  });
});

describe("B: the project row while Premiere hasn't answered yet", () => {
  it("says it is looking, with no No project open line, until the first answer", () => {
    const html = render({ projects: [], selectedProjectIds: [], projectsLoading: true });
    expect(html).toContain(LOOKING_FOR_PROJECTS_LINE);
    expect(html).not.toContain("No project open");
  });
  it("the empty line shows only after Premiere answers with none", () => {
    expect(render({ projects: [], selectedProjectIds: [], projectsLoading: false })).toContain("No project open");
  });
  it("with nothing chosen, Scan is off and carries no count", () => {
    const projects = [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }, { id: "1", name: "Other.prproj", path: "/p/Other.prproj" }];
    const html = render({ selectedProjectIds: [], projects });
    expect(dis(html, "Scan this project")).toBe(true);
    expect(html).toContain("Choose a project");
    expect(html).not.toContain("Scan 1 project");
  });
});

describe("A: the host is another version than the page", () => {
  const results = [row("a"), row("b")];
  const summary = { totalVfr: 2, uniquePaths: 2, candidatesVisited: 5, alreadyTagged: 0, errors: 0 };
  it("the one line shows in the error style, even after a scan", () => {
    const html = render({ results, summary, hostError: HOST_UPDATE_LINE });
    expect(html).toContain(`class="say is-error" role="alert">${HOST_UPDATE_LINE}`);
    expect((html.match(/Quit and reopen Premiere/g) || []).length).toBe(1);
  });
  it("Scan, Tag and Undo are off", () => {
    const html = render({
      results: [row("a"), row("b", { tagged: true })],
      summary,
      hostError: HOST_UPDATE_LINE,
      undoBatch: { timestamp: 1, items: [{ id: "b", nodeId: "b", projectId: "0", metadataField: "comment" as const, originalValue: "", labelApplied: false, originalLabel: -1 }] },
    });
    expect(dis(html, "Scan again")).toBe(true);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Mark them in the project</);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Undo</);
  });
  it("with the host the page's own version, nothing is blocked", () => {
    const html = render({ results, summary, hostError: null });
    expect(html).not.toContain("Quit and reopen Premiere");
    expect(html).toMatch(/class="btn2">Mark them in the project</);
    expect(html).toMatch(/class="btn">Next: fix 2 clips</);
  });
});

describe("E: after a conform took the tags off", () => {
  const item = (id: string, projectId = "0") => ({ id, nodeId: id, projectId, metadataField: "comment" as const, originalValue: "", labelApplied: true, originalLabel: 0 });
  const batch = { timestamp: 1, items: [item("a"), item("b"), item("c")] };
  const asked = ["a", "b", "c"].map((id) => ({ nodeId: id, projectId: "0" }));
  it("the Tag record keeps only clips still tagged, and is gone when none is", () => {
    expect(undoBatchWithTagsLeft(batch, asked, [{ nodeId: "a", tagged: false }, { nodeId: "b", tagged: true }, { nodeId: "c", tagged: false }])!.items.map((i) => i.id)).toEqual(["b"]);
    expect(undoBatchWithTagsLeft(batch, asked, asked.map((a) => ({ nodeId: a.nodeId, tagged: false })))).toBeNull();
  });
  it("nothing changed (a host that took no tags off): the same record comes back", () => {
    expect(undoBatchWithTagsLeft(batch, asked, asked.map((a) => ({ nodeId: a.nodeId, tagged: true })))).toBe(batch);
    expect(undoBatchWithTagsLeft(batch, asked, [])).toBe(batch);
    expect(undoBatchWithTagsLeft(null, asked, [])).toBeNull();
  });
  it("matches by project as well as clip", () => {
    const two = { timestamp: 1, items: [item("a", "/p/A.prproj"), item("a", "/p/B.prproj")] };
    expect(undoBatchWithTagsLeft(two, [{ nodeId: "a", projectId: "/p/B.prproj" }], [{ nodeId: "a", tagged: false }])!.items.map((i) => i.projectId)).toEqual(["/p/A.prproj"]);
  });
  it("with every clip conformed and untagged: no Undo, no Tagged chip, no tag result, no 0 count", () => {
    const summary = { totalVfr: 3, uniquePaths: 3, candidatesVisited: 5, alreadyTagged: 0, errors: 0 };
    const results = ["a", "b", "c"].map((id) => row(id, { tagged: false, selected: false }));
    const html = render({ results, summary, relinkedKeys: new Set(["a", "b", "c"].map((id) => finishedKey("0", `/media/${id}.mp4`))), undoBatch: null, tagOutcome: null });
    expect(html).not.toContain(">Undo tag<");
    expect(html).not.toContain('<span class="chip">Marked</span>');
    expect(html).not.toContain("Tagged 3 clips");
    expect(html).toContain("3 clips here play fixed copies from VFR Fixer.");
    expect(html).toContain("All 3 fixed");
    expect(html).not.toMatch(/\b0 of 3 chosen\b/);
    expect(html).not.toMatch(/\b0 VFR media files?\b/);
  });
});
