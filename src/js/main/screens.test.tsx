/** The 0.70 screens: the steps, the width classes, the skin, the clip rows, and the Fix step kept mounted. */
import { describe, it, expect } from "vitest";
import React from "react";
import { createRequire } from "module";
import { renderToStaticMarkup } from "react-dom/server";
import { Flow, FlowProps } from "./App";
import { stepIndex, nextView, widthClass, panelWidth, groundFromSkin, fontsFromSkin, FALLBACK_GROUND, rateLine, rowView, scanHeading, nextLabel, clipsWord, stripTicks, actingClips } from "./screens";
import { startingChoices } from "./SettingsScreen";
import { pickPlace } from "./fix-choices";
import ClipList, { madeCount, noneChoosable } from "./ClipList";
import { pickClosesPicker } from "./ProjectPicker";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { M1_MAX } from "../../shared/conform/fixtures";
import { finishedCard } from "./guide";
import { buildRunReport, doneFacts, fixedBeforeRun } from "./run-report";
import { summaryText } from "./summary";
import { finishedKey, addFinished } from "../../shared/conform/finished";
import { stoppedRunLine, errorRunEnd } from "./conform-lines";
import type { ScanResult } from "../../shared/types";

const req = createRequire(import.meta.url);

describe("the steps", () => {
  it("Scan, Fix and Done are steps 1 to 3", () => {
    expect([stepIndex("scan"), stepIndex("fix"), stepIndex("done")]).toEqual([0, 1, 2]);
  });
  it("Next goes to Fix, Back to Scan, a finished run to Done, a new scan to Scan", () => {
    expect(nextView("scan", "next")).toBe("fix");
    expect(nextView("fix", "back")).toBe("scan");
    expect(nextView("fix", "finished")).toBe("done");
    expect(nextView("done", "rescanned")).toBe("scan");
    expect(nextView("done", "fix-more")).toBe("fix");
    expect(nextView("done", "next")).toBe("done");
    expect(nextView("scan", "back")).toBe("scan");
  });
});

describe("layout by panel width", () => {
  it("narrow under 480, mid under 900, wide from 900", () => {
    expect(widthClass(320)).toBe("is-narrow");
    expect(widthClass(479)).toBe("is-narrow");
    expect(widthClass(480)).toBe("is-mid");
    expect(widthClass(879)).toBe("is-mid");
    // A 900 panel measures 890 with its scrollbar on Windows.
    expect(widthClass(880)).toBe("is-wide");
    expect(widthClass(890)).toBe("is-wide");
  });
  it("goes by the panel's outer width, not the root's padded inner width", () => {
    // A 900 panel with a 10 px scrollbar: the document is 890 wide, while the root's content box is 876.
    const root = { getBoundingClientRect: () => ({ width: 890 }) };
    expect(widthClass(panelWidth({ documentElement: { clientWidth: 890 } }, root, { innerWidth: 900 }))).toBe("is-wide");
    expect(widthClass(876)).toBe("is-mid");
    expect(widthClass(panelWidth({ documentElement: { clientWidth: 480 } }, root))).toBe("is-mid");
    expect(widthClass(panelWidth({ documentElement: { clientWidth: 479 } }, root))).toBe("is-narrow");
    // Without the document's width, the root's border box; without that, the window.
    expect(panelWidth({ documentElement: { clientWidth: 0 } }, { getBoundingClientRect: () => ({ width: 900 }) })).toBe(900);
    expect(panelWidth(null, null, { innerWidth: 735 })).toBe(735);
  });
});

describe("Premiere's skin", () => {
  it("takes the panel color of a dark theme", () => {
    expect(groundFromSkin({ panelBackgroundColor: { color: { red: 29, green: 29, blue: 29 } } })).toBe("#1D1D1D");
    expect(groundFromSkin({ panelBackgroundColor: { color: { red: 35, green: 36, blue: 40 } } })).toBe("#232428");
  });
  it("keeps the dark design under a light theme, and falls back when there is no skin", () => {
    expect(groundFromSkin({ panelBackgroundColor: { color: { red: 214, green: 214, blue: 214 } } })).toBe(FALLBACK_GROUND);
    expect(groundFromSkin(null)).toBe(FALLBACK_GROUND);
    expect(groundFromSkin({ panelBackgroundColor: { color: { red: "x" } } })).toBe(FALLBACK_GROUND);
  });
  it("puts Premiere's base font first", () => {
    expect(fontsFromSkin({ baseFontFamily: "Adobe Clean" })).toMatch(/^"Adobe Clean", /);
    expect(fontsFromSkin(null)).not.toContain("undefined");
  });
});

const media = (m: any = {}) => ({ format: "HEVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: null, transfer: null, matrix: null, hdrFormat: null,
  frameRate: 29.9, frameRateOriginal: null, frameRateMin: 18, frameRateMax: 30, frameRateMode: "VFR", frameCount: 1800, durationSec: 60,
  rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...m });
const row = (id: string, extra: Partial<ScanResult> = {}, m: any = {}): ScanResult => ({
  id, name: `${id}.mov`, binPath: "Test.prproj/Footage", mediaKind: "movie", frameRate: "29.9", reason: "FrameRate range: 18-30",
  tagged: false, selected: true, projectId: "0", path: `/m/${id}.mov`, media: media(m) as any, ...extra,
});

describe("a clip's row", () => {
  it("names the rate and how far it dips", () => {
    expect(rateLine(row("a"))).toBe("30 fps, dips to 18");
    expect(rateLine({ ...row("a", {}, { frameRateMin: null }), reason: "" })).toBe("30 fps, varies");
    expect(rateLine({ ...row("a", {}, { frameRateMin: 7.2 }), reason: "VFR" })).toBe("30 fps, dips to 7");
  });
  it("on Scan: ticked, Needs fixing, with the 10-bit HDR chip", () => {
    const v = rowView(row("a", {}, { bitDepth: 10, transfer: "HLG" }), { mode: "scan" });
    expect([v.checkable, v.checked, v.state, v.tone, v.chip]).toEqual([true, true, "Needs fixing", "need", "10-bit HDR"]);
    expect(rowView(row("a", { selected: false }), { mode: "scan" }).state).toBe("Skipped");
  });
  it("while fixing and on Done: the run's state, no tick box", () => {
    const status = (state: string, fraction = 0) => ({ source: "/m/a.mov", name: "a.mov", state, fraction, detail: "" }) as any;
    expect(rowView(row("a"), { mode: "fixing", status: status("waiting") }).state).toBe("Waiting");
    expect(rowView(row("a"), { mode: "fixing", status: status("converting", 0.42) }).state).toBe("Fixing, 42%");
    const fixed = rowView(row("a"), { mode: "done", status: status("relinked", 1) });
    expect([fixed.state, fixed.tone, fixed.checkable]).toEqual(["Fixed", "done", false]);
  });
  it("the timing strip is the same for the same clip, and even when steady", () => {
    expect(stripTicks(7, false, 46, 9)).toEqual(stripTicks(7, false, 46, 9));
    const even = stripTicks(7, true, 46, 9);
    const gaps = even.slice(1).map((x, i) => x - even[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.2);
  });
});

describe("the words", () => {
  it("count clips and say what Next does", () => {
    expect(clipsWord(1)).toBe("1 clip");
    expect(clipsWord(3)).toBe("3 clips");
    expect(nextLabel(2)).toBe("Next: fix 2 clips");
    expect(nextLabel(0)).toBe("Choose clips to fix");
    expect(scanHeading({ found: 3, fixedAlready: 0, candidates: 9 })).toBe("3 clips may drift out of sync");
    expect(scanHeading({ found: 0, fixedAlready: 0, candidates: 9 })).toBe("Nothing to fix. All 9 clips play steady.");
  });
  it("Settings lists the starting choices for Fix", () => {
    const c = startingChoices({ ...DEFAULT_SETTINGS, codec: "hevc", codecPicked: true, hevcMode: "smaller" });
    expect(c.map((x) => x.label)).toEqual(["Quality", "New files", "Project"]);
    expect(c[0].value).toBe("Small files (HEVC), smaller, slower");
    expect(startingChoices(DEFAULT_SETTINGS)[0].value).toBe("Small files where this computer plays them, otherwise Editing files");
  });
});

const base: FlowProps = {
  isCepMode: true, engineReady: true, engineError: null, projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }], projectsError: null,
  selectedProjectIds: ["0"], scannedProjectIds: ["0"], onProjectsChange: () => {}, onRefreshProjects: () => {}, scanning: false, progress: null,
  summary: { totalVfr: 2, uniquePaths: 2, candidatesVisited: 9, alreadyTagged: 0, errors: 0 }, unreadable: [], scanError: null, onScan: () => {},
  results: [row("a"), row("b")], onToggleSelect: () => {}, onSetAll: () => {}, choice: { field: "comment", label: false, labelIndex: 7, searchBin: true },
  tagging: false, tagProgress: null, onTag: () => {}, tagOutcome: null, undoBatch: null, onUndo: () => {},
  settings: { ...DEFAULT_SETTINGS, setupDone: true },
  machine: { req, ffmpeg: "/usr/local/bin/ffmpeg", probe: M1_MAX, probeState: "ready", probeError: null, ffmpegInfo: null },
};
const draw = (p: Partial<FlowProps> = {}) => renderToStaticMarkup(<Flow {...base} {...p} />);
const card = finishedCard({ mode: "duplicate", done: 2, partly: 0, failed: 0, openPath: "/p/Test_linked to CFR media.prproj", otherPath: "/p/Test.prproj", layout: "mirror", folders: ["/m CFR"] });

describe("the step flow, drawn", () => {
  it("Scan: step 1 current, the verdict with Next, and the list", () => {
    const html = draw();
    expect(html).toMatch(/<li class="on" aria-current="step"><span class="num" aria-hidden="true">1<\/span>/);
    expect(html).toContain("Next: fix 2 clips");
    expect(html).toContain('class="clips"');
    expect(html).not.toContain("Start fixing");
  });
  it("Fix: step 1 ticked and step 2 current, the three choices and Start fixing, no list", () => {
    const html = draw({ initialView: "fix" });
    expect(html).toMatch(/<li class="ok"><span class="num" aria-hidden="true"><svg/);
    expect(html).toMatch(/<li class="on" aria-current="step"><span class="num" aria-hidden="true">2<\/span>/);
    expect(html).toContain('<h2 id="fix-heading" tabindex="-1">Fix 2 clips</h2>');
    for (const h of ["Quality", "Where the new files go", "Which project plays the new files?"]) expect(html).toContain(h);
    expect(html).toContain(">Start fixing</button>");
    expect(html).toContain(">Back to the clips</button>");
    expect(html).not.toContain('class="clips"');
    expect(html).not.toContain("Next: fix");
    // No time estimate before the run starts.
    expect(html).not.toMatch(/minutes? left|about \d+ minutes?/);
  });
  it("Done: step 3 current, the finished card and the list", () => {
    const report = buildRunReport({
      panelVersion: "0.70.0", projectPath: "/p/Test.prproj", mode: "duplicate",
      outcome: { statuses: [row("a"), row("b")].map((r) => ({ source: r.path!, name: r.name, state: "relinked", detail: "", fraction: 1 } as any)), relinkedProjectPath: "/p/Test_linked to CFR media.prproj", backup: null },
      plans: [row("a"), row("b")].map((r) => ({ source: r.path!, name: r.name, clipIds: [r.id], estimateBytes: 1e8, skip: null, output: r.path + ".cfr.mov" } as any)),
      rows: [row("a"), row("b")].map((r) => ({ id: r.id, name: r.name, path: r.path!, selected: true })),
      startedAt: new Date(2026, 11, 15, 13, 0), endedAt: new Date(2026, 11, 15, 13, 3), codec: "hevc", hevcMode: "fast", layout: "mirror", folder: "", folders: [],
      mayStutter: [], noMetadata: [], sizeOf: () => 1e8,
    });
    const html = draw({ initialView: "done", initialFinished: { card, converted: 2, report } });
    expect(html).toContain('class="next donecard');
    expect(html).toMatch(/<li class="on" aria-current="step"><span class="num" aria-hidden="true">3<\/span>/);
    expect(html).toContain('class="clips"');
    expect(html).not.toContain("Start fixing");
  });
  it("the stale results go back to Scan, whatever the step", () => {
    const html = draw({ initialView: "fix", selectedProjectIds: [], scannedProjectIds: ["0"] });
    expect(html).not.toContain("Start fixing");
    expect(html).toMatch(/<li class="on" aria-current="step"><span class="num" aria-hidden="true">1<\/span>/);
  });
  it("the in-sequence switch starts off", () => {
    expect(draw()).not.toMatch(/<input type="checkbox" checked=""[^>]*\/><span>Fix the/);
  });
});

describe("the Fix step stays mounted", () => {
  // The panel that holds the plan, the answers, the probe and a running fix sits at one place in the tree on every
  // step, so React keeps it (and its state) as the steps change; on Scan it draws only More with these clips.
  const slot = (html: string) => {
    const i = html.indexOf('<div class="conform-slot" data-conform="">');
    const before = html.slice(0, i);
    // How deep it sits: the divs opened and not yet closed before it.
    return { at: before.split("<div").length - before.split("</div>").length, inner: html.slice(i, html.indexOf("</div>", i) + 6) };
  };
  it("is in the same place on Scan, Fix and Done", () => {
    const scan = slot(draw());
    const fix = slot(draw({ initialView: "fix" }));
    const done = slot(draw({ initialView: "done", initialFinished: { card, converted: 2 } }));
    expect(scan.at).toBeGreaterThan(0);
    // As deep on each step: the same parent chain (.app > .app-body > .single-or-wide > .layout > .next-wrap).
    expect(fix.at).toBe(scan.at);
    expect(done.at).toBe(scan.at);
    // On Scan it draws only More with these clips (Mark, Save a list, Send to Media Encoder instead).
    expect(scan.inner.startsWith('<div class="conform-slot" data-conform=""><details class="more">')).toBe(true);
  });
  it("stays mounted under Settings, How it works and the Why view, hidden", () => {
    for (const p of [{ initialScreen: "settings" as const }, { initialHelpOpen: true }, { initialWhyOpen: true }]) {
      const html = draw({ ...p, initialView: "fix" });
      expect(html).toContain('class="conform-slot"');
      expect(html).toMatch(/<div class="(single-or-wide|app-body)" hidden="">/);
    }
  });
});

describe("partly fixed files and the put-back line", () => {
  it("a partly relinked file: the clips that moved read Fixed, the rest Partly fixed with the uneven strip and the detail", () => {
    const status = { source: "/m/a.mov", state: "relinked", detail: "1 clip still plays the original.", fraction: 1, partial: true, relinkedIds: ["b"] };
    const a = rowView(row("a", { path: "/m/a.mov" }), { mode: "done", status });
    expect([a.state, a.steady, a.detail]).toEqual(["Partly fixed", false, "1 clip still plays the original."]);
    const b = rowView(row("b", { path: "/m/a.mov" }), { mode: "done", status });
    expect([b.state, b.steady]).toEqual(["Fixed", true]);
    // With no clip list from the relink, a partial file reads Partly fixed on every row.
    expect(rowView(row("a"), { mode: "done", status: { ...status, relinkedIds: undefined } }).state).toBe("Partly fixed");
  });
  it("a file made for its ticked clips only: ticked clips read Fixed, unticked ones Skipped", () => {
    const status = { source: "/m/a.mov", state: "relinked", detail: "", fraction: 1, heldBack: ["c"], relinkedIds: ["a"] };
    expect(rowView(row("a"), { mode: "done", status }).state).toBe("Fixed");
    expect(rowView(row("c"), { mode: "done", status }).state).toBe("Skipped");
    expect(rowView(row("c", { selected: false }), { mode: "done", status }).state).toBe("Skipped");
  });
  it("nothing to fix: only the steady clips show, no Clips that drift header", () => {
    const html = draw({ results: [], summary: { totalVfr: 0, uniquePaths: 0, candidatesVisited: 24, alreadyTagged: 0, errors: 0 } });
    expect(html).toContain("Nothing to fix. All 24 clips play steady.");
    expect(html).toContain("24 clips already steady");
    expect(html).not.toContain("Clips that drift");
    expect(html).not.toContain("All 0 fixed");
  });
  it("a scan that didn't finish: the main button reads Scan again", () => {
    const html = draw({ results: [], summary: null, scanError: "Premiere didn't answer." });
    expect(html).toMatch(/class="btn"[^>]*>Scan again</);
  });
  it("Settings: the read-back, Change opens one choice in Fix's words, no Save or Cancel, Reset asks in place", () => {
    const s = draw({ initialScreen: "settings" });
    expect(s).toContain("Starting choices for Fix");
    expect(s).not.toMatch(/>Save<|>Cancel</);
    expect(s).not.toContain("source folders");
    expect(s).not.toContain("VFR media");
    expect(s).toContain(">Reset to recommended</button>");
    const where = draw({ initialScreen: "settings", initialSettingsOpen: "set-where" });
    expect(where).toContain('role="radiogroup" aria-label="Where the new files go"');
    expect(where).toContain("<b>Next to the original files</b>");
    expect(where).toContain("<b>In one folder</b>");
    const project = draw({ initialScreen: "settings", initialSettingsOpen: "set-project" });
    expect(project).toContain("<b>A copy. Leave Test alone.</b>");
    const reset = draw({ initialScreen: "settings", initialSettingsOpen: "reset" });
    expect(reset).toContain("Reset every setting to recommended? Your test result stays.");
    expect(reset).toMatch(/>Reset<\/button><button type="button" class="btn2">Cancel</);
  });
  it("Put the originals back: on Scan under the verdict, and the confirm in place", () => {
    const scan = draw({ putBackPreview: { waiting: 2 } });
    expect(scan).toContain(">Put the originals back</button>");
    expect(scan.indexOf("Put the originals back")).toBeGreaterThan(scan.indexOf('id="scan-heading"'));
    const ask = draw({ putBackPreview: { waiting: 2, asking: true } });
    expect(ask).toContain("Test will play the original files again. The new files stay on disk.");
    expect(ask).toMatch(/class="btn">Put them back</);
  });
});

describe("Done after a run with a failure", () => {
  const rows = [row("a"), row("b")];
  const statuses: any[] = [
    { source: rows[0].path, name: rows[0].name, state: "relinked", detail: "", fraction: 1, relinkedIds: ["a"] },
    { source: rows[1].path, name: rows[1].name, state: "failed", detail: "FFmpeg stopped", fraction: 1 },
  ];
  const report = buildRunReport({
    panelVersion: "0.70.0", projectPath: "/p/Test.prproj", mode: "duplicate",
    outcome: { statuses, relinkedProjectPath: "/p/Test_linked to CFR media.prproj", backup: null },
    plans: rows.map((r) => ({ source: r.path!, name: r.name, clipIds: [r.id], estimateBytes: 1e8, skip: null, output: r.path + ".cfr.mov" } as any)),
    rows: rows.map((r) => ({ id: r.id, name: r.name, path: r.path!, selected: true })),
    startedAt: new Date(2026, 11, 15, 13, 0), endedAt: new Date(2026, 11, 15, 13, 3), codec: "hevc", hevcMode: "fast", layout: "mirror", folder: "", folders: [],
    mayStutter: [], noMetadata: [], sizeOf: () => 1e8,
  });
  const html = draw({ results: rows, initialView: "done", initialFinished: { card, converted: 1, report, statuses }, putBackPreview: { waiting: 1 } });
  it("says how many of how many, with no check mark, and lists what didn't go as planned", () => {
    expect(html).toContain("1 of 2 clips fixed.");
    expect(html).not.toContain('<span class="badge">');
    expect(html).toContain("Didn&#x27;t go as planned");
  });
  it("the one main button is Fix the 1 that failed; Save a summary is secondary", () => {
    expect(html).toMatch(/class="btn">Fix the 1 that failed</);
    expect(html).toMatch(/class="btn2">Save a summary</);
    expect(html).toContain("Back to the clip left");
  });
  it("Put the originals back sits inside the Done card", () => {
    const card0 = html.indexOf('class="next donecard');
    const end = html.indexOf("</section>", card0);
    const pb = html.indexOf(">Put the originals back</button>");
    expect(pb).toBeGreaterThan(card0);
    expect(pb).toBeLessThan(end);
  });
});

describe("Done after a run whose only file is gone", () => {
  const rows = [row("a")];
  const statuses: any[] = [{ source: rows[0].path, name: rows[0].name, state: "skipped", detail: "The original file wasn't found.", fraction: 0 }];
  const report = buildRunReport({
    panelVersion: "0.70.0", projectPath: "/p/Test.prproj", mode: "duplicate",
    outcome: { statuses, relinkedProjectPath: null, backup: null },
    plans: rows.map((r) => ({ source: r.path!, name: r.name, clipIds: [r.id], estimateBytes: 1e8, skip: "The original file wasn't found.", output: r.path + ".cfr.mov" } as any)),
    rows: rows.map((r) => ({ id: r.id, name: r.name, path: r.path!, selected: true })),
    startedAt: new Date(2026, 11, 15, 13, 0), endedAt: new Date(2026, 11, 15, 13, 0, 5), codec: "hevc", hevcMode: "fast", layout: "mirror", folder: "", folders: [],
    mayStutter: [], noMetadata: [], sizeOf: () => null, projectUnchanged: true,
  });
  const html = draw({ results: rows, initialView: "done", initialFinished: { card, converted: 0, report, statuses } });
  it("says no clips fixed, lists the file and why, and says nothing in the project changed", () => {
    expect(html).toContain("No clips fixed.");
    expect(html).toContain("Didn&#x27;t go as planned");
    expect(html).toContain("Left alone. The original file wasn&#x27;t found.");
    expect(html).toContain("Nothing in Test changed.");
  });
  it("offers Scan again, not Fix the ones that failed", () => {
    expect(html).toMatch(/class="btn">Scan again</);
    expect(html).not.toContain("that failed");
  });
});

describe("Done's quiet and plain states", () => {
  const rowsA = [row("a"), row("b")];
  const report = buildRunReport({
    panelVersion: "0.70.0", projectPath: "/p/Test.prproj", mode: "duplicate",
    outcome: { statuses: rowsA.map((r) => ({ source: r.path!, name: r.name, state: "relinked", detail: "", fraction: 1, relinkedIds: [r.id] } as any)), relinkedProjectPath: "/p/Test_linked to CFR media.prproj", backup: null },
    plans: rowsA.map((r) => ({ source: r.path!, name: r.name, clipIds: [r.id], estimateBytes: 1e8, skip: null, output: r.path + ".cfr.mov" } as any)),
    rows: rowsA.map((r) => ({ id: r.id, name: r.name, path: r.path!, selected: true })),
    startedAt: new Date(2026, 11, 15, 13, 0), endedAt: new Date(2026, 11, 15, 13, 3), codec: "hevc", hevcMode: "fast", layout: "mirror", folder: "", folders: [],
    mayStutter: [], noMetadata: [], sizeOf: () => 1e8,
  });
  const finished = { card, converted: 2, report, statuses: report ? (report as any).statuses || undefined : undefined } as any;
  it("while Put back asks, Save a summary is the secondary style", () => {
    const quiet = draw({ results: rowsA, initialView: "done", initialFinished: finished, putBackPreview: { waiting: 2, asking: true } });
    expect(quiet).toMatch(/class="btn2"[^>]*>Save a summary</);
    expect(quiet).toMatch(/class="btn">Put them back</);
    const plain = draw({ results: rowsA, initialView: "done", initialFinished: finished, putBackPreview: { waiting: 2 } });
    expect(plain).toMatch(/class="btn"[^>]*>Save a summary</);
  });
  it("a stopped run: the headline, what was kept with Show them, Start fixing as it is", () => {
    const html = draw({ initialView: "fix", initialRunEnd: { ...stoppedRunLine(2, ["Lake Trip CFR"]), folders: ["/m/Lake Trip CFR"] } });
    expect(html).toContain('<p class="run-head">Stopped. Nothing in the project changed.</p>');
    expect(html).toContain("2 new files are kept in Lake Trip CFR.");
    expect(html).toContain(">Show them</button>");
    expect(html).toContain(">Start fixing</button>");
  });
  it("a run that ended with an error: the red headline, the message, what changed and Report a problem", () => {
    const html = draw({ initialView: "fix", initialRunEnd: errorRunEnd("The disk is full.", false, 0) });
    expect(html).toContain('class="run-end is-error"');
    expect(html).toContain("Fixing stopped with an error.");
    expect(html).toContain("The disk is full.");
    expect(html).toContain("Nothing in the project changed.");
    expect(html).toContain(">Report a problem</button>");
    expect(draw({ initialView: "fix", initialRunEnd: errorRunEnd("x", true, 0) })).not.toContain("Nothing in the project changed.");
  });
  it("with another scanned project waiting, Done's main button is Next: fix N clips in it", () => {
    const beach = [row("c", { projectId: "1", path: "/m/c.mov" }), row("d", { projectId: "1", path: "/m/d.mov" }), row("e", { projectId: "1", path: "/m/e.mov" })];
    const html = draw({
      projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }, { id: "1", name: "Beach Day.prproj", path: "/p/Beach Day.prproj" }],
      selectedProjectIds: ["0", "1"], scannedProjectIds: ["0", "1"],
      results: [...rowsA, ...beach], initialView: "done", initialFinished: finished,
    });
    expect(html).toMatch(/class="btn">Next: fix 3 clips in Beach Day</);
    expect(html).toMatch(/class="btn2"[^>]*>Save a summary</);
    expect(draw({ results: rowsA, initialView: "done", initialFinished: finished })).not.toContain("Next: fix 3 clips in");
  });
});

describe("Settings shows a chosen folder the way the system writes it", () => {
  it("with backslashes for a Windows path (moved from the old Preferences test)", () => {
    const html = draw({ initialScreen: "settings", settings: { ...DEFAULT_SETTINGS, setupDone: true, layout: "flat", folder: "D:/Edit media/out" } });
    expect(html).toContain("D:\\Edit media\\out");
    expect(html).not.toContain("D:/VFR");
  });
});

describe("In one folder only selects", () => {
  it("picking it keeps the stored folder as it is, and opens nothing", () => {
    const s = { ...DEFAULT_SETTINGS, setupDone: true, layout: "mirror" as const, folder: "" };
    expect(pickPlace(s, "flat")).toEqual({ ...s, layout: "flat", folder: "" });
    expect(pickPlace({ ...s, folder: "/Volumes/M/Fixed" }, "flat").folder).toBe("/Volumes/M/Fixed");
  });
  it("with no folder, Fix shows Choose and the No folder chosen stop, and Start fixing waits", () => {
    let asked = 0;
    const html = draw({ initialView: "fix", settings: { ...DEFAULT_SETTINGS, setupDone: true, layout: "flat", folder: "" }, onChooseFolder: () => { asked++; return null; } });
    expect(html).toContain(">Choose</button>");
    expect(html).toContain("No folder chosen.");
    expect(html).toMatch(/class="btn" disabled="">Start fixing</);
    expect(asked).toBe(0);
  });
  it("Settings shows Choose for In one folder with no folder, and opens nothing on its own", () => {
    let asked = 0;
    const html = draw({ initialScreen: "settings", initialSettingsOpen: "set-where", settings: { ...DEFAULT_SETTINGS, setupDone: true, layout: "flat", folder: "" }, onChooseFolder: () => { asked++; return null; } });
    expect(html).toContain(">Choose</button>");
    expect(html).toContain("In one folder, not chosen yet");
    expect(asked).toBe(0);
  });
});

describe("Fixing counts the clips as they are made", () => {
  it("one Made, two waiting: 1 of 3 made", () => {
    const st = (id: string, state: string) => ({ source: `/m/${id}.mov`, state, detail: "", fraction: state === "converting" ? 0.4 : 0 });
    const rows = [rowView(row("a"), { mode: "fixing", status: st("a", "converted") }), rowView(row("b"), { mode: "fixing", status: st("b", "converting") }), rowView(row("c"), { mode: "fixing", status: st("c", "queued") })];
    expect(rows[0].state).toBe("Made");
    expect(madeCount(rows)).toBe(1);
    const html = renderToStaticMarkup(<ClipList mode="fixing" groups={[{ title: "Test", rows }]} steadyCount={0} onToggle={() => {}} onSetAll={() => {}} disabled fixedCount={0} />);
    expect(html).toContain("1 of 3 made");
    expect(html).not.toContain("0 of 3 fixed");
  });
});

describe("one count everywhere", () => {
  type R = { id: string; seq: boolean };
  const rs: R[] = [{ id: "a", seq: false }, { id: "b", seq: true }];
  const inSeq = (r: R) => r.seq;
  it("Mark, Save a list and the bar act on the clips Next fixes: a clip in a sequence counts only when included", () => {
    expect(actingClips(rs, inSeq, false, false).map((r) => r.id)).toEqual(["a"]);
    expect(actingClips(rs, inSeq, true, false).map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("every clip in a sequence: Next includes them, so all count", () => {
    expect(actingClips([rs[1]], inSeq, false, true).map((r) => r.id)).toEqual(["b"]);
  });
});

describe("the put-back result", () => {
  it("shows once at the top of Scan, with Show them after still on disk", () => {
    const html = draw({ initialPutBackOutcome: { line: "Put back. 1 clip plays the original files again. The new file is still on disk.", isError: false, kept: ["/m/a CFR 30.mov"] } });
    const at = html.indexOf("still on disk.");
    expect(at).toBeGreaterThan(0);
    expect(html.slice(at, at + 120)).toContain(">Show them</button>");
    expect(at).toBeLessThan(html.indexOf("may drift out of sync"));
  });
});

describe("Settings puts the FFmpeg line under the version", () => {
  it("off the main path, after VFR Fixer and its version", () => {
    const html = draw({ initialScreen: "settings", settings: { ...DEFAULT_SETTINGS, setupDone: true } });
    const at = html.indexOf("FFmpeg from /usr/local/bin/ffmpeg.");
    expect(at).toBeGreaterThan(html.indexOf('class="version"'));
    expect(at).toBeGreaterThan(html.indexOf("Notes before fixing"));
  });
});

describe("Settings' Quality choices", () => {
  const nvenc = { ...M1_MAX, platform: "win" as const, hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"] as any, maxWidth: 8192, maxHeight: 8192 } } };
  const open = (probe: any) => draw({ initialScreen: "settings", initialSettingsOpen: "set-quality", settings: { ...DEFAULT_SETTINGS, setupDone: true, codec: "hevc", codecPicked: true }, machine: { ...base.machine, probe } as any });
  it("the test's choice is named for what it does", () => {
    expect(open(M1_MAX)).toContain("Small files where this computer plays them, otherwise Editing files");
  });
  it("Fast and Smaller, slower show on the Mac, not on an NVIDIA card", () => {
    expect(open(M1_MAX)).toContain("Smaller, slower");
    expect(open(nvenc)).not.toContain("Smaller, slower");
  });
});

describe("the project picker closes on a pick that leaves one ticked", () => {
  it("one ticked closes it; two or none keep it open", () => {
    expect(pickClosesPicker(["a"])).toBe(true);
    expect(pickClosesPicker(["a", "b"])).toBe(false);
    expect(pickClosesPicker([])).toBe(false);
  });
});

describe("the dip figure is the scan's one figure", () => {
  // RR - Gx012658.mp4: MediaInfo reads 29.938, from 18.394 to 30. A capture of the row cut at 500 characters can read
  // "dips to 1"; the panel draws the row once, from the finished scan.
  it("GX012658's numbers read dips to 18, from the reason and from MediaInfo's minimum alike", () => {
    const gx = row("gx", { frameRate: "29.938", reason: "FrameRate range: 18.394-30" }, { frameRateMin: 18.394, frameRateMax: 30 });
    expect(rateLine(gx)).toBe("30 fps, dips to 18");
    expect(rateLine({ ...gx, media: undefined })).toBe("29.94 fps, dips to 18");
  });
});

describe("every found clip in a sequence", () => {
  const seq = { state: "In a sequence", tone: "skip" };
  const done = { state: "Fixed", tone: "done" };
  it("the header never says fixed of clips nothing fixed", () => {
    expect(noneChoosable([seq, seq])).toBe("All 2 in a sequence");
    expect(noneChoosable([done, done])).toBe("All 2 fixed");
    expect(noneChoosable([seq, done])).toBe("1 in a sequence, 1 fixed");
  });
});

describe("the stylesheet", () => {
  const css = require("fs").readFileSync(require("path").join(__dirname, "index.html"), "utf8") as string;
  it("headings the panel focuses carry no outline; controls keep theirs", () => {
    expect(css).toContain('h1:focus, h2:focus, h3:focus, [tabindex="-1"]:focus { outline: none; }');
    expect(css).not.toMatch(/h2:focus \{ outline: 2px/);
    expect(css).toContain("button:focus-visible, input:focus-visible");
  });
  it("a steady row puts its rate under its name, as every other row does", () => {
    expect(css).not.toContain('.row.is-fine { grid-template-areas: "chk tick name state"; }');
    expect(css).toContain('grid-template-areas: "chk tick name state" "chk tick sub state"');
  });
});

describe("a clip an earlier run fixed, on the next run's Done", () => {
  // Run 1 fixed a (copy or in place); run 2 fixed b in the project now open, with no scan between.
  const keys = new Set([finishedKey("0", "/m/a.mov")]);
  const statuses: any[] = [{ source: "/m/b.mov", name: "b.mov", state: "relinked", detail: "1 clip relinked.", fraction: 1, relinkedIds: ["b"] }];
  const report = buildRunReport({
    panelVersion: "0.70.0", projectPath: "/p/Test.prproj", mode: "in-place",
    outcome: { statuses, relinkedProjectPath: "/p/Test.prproj", backup: "/p/Test_link to original VFR.prproj" },
    plans: [{ source: "/m/b.mov", name: "b.mov", clipIds: ["b"], estimateBytes: 1e8, skip: null, output: "/m/b CFR.mov" } as any],
    rows: [{ id: "b", name: "b.mov", path: "/m/b.mov", selected: true }],
    startedAt: new Date(2026, 11, 15, 13, 0), endedAt: new Date(2026, 11, 15, 13, 1), codec: "prores", hevcMode: "fast", layout: "mirror", folder: "", folders: [],
    mayStutter: [], noMetadata: [], sizeOf: () => 1e8, fixedBefore: 1,
  });
  it("the list says Fixed for it, not Left as it is", () => {
    const v = rowView(row("a"), { mode: "done", fixed: true, status: null });
    expect([v.state, v.tone, v.steady]).toEqual(["Fixed", "done", true]);
    expect(v.detail).toBe("It already plays a fixed copy.");
    const html = draw({ relinkedKeys: keys, initialView: "done", initialFinished: { card, converted: 1, report, statuses } });
    expect(html).not.toContain("Left as it is");
  });
  it("Done's Left alone and the summary say it already plays a fixed copy, and it isn't counted as unticked", () => {
    const left = doneFacts(report).facts.find((f) => f.label === "Left alone")!.text;
    expect(left).toBe("Your original files and 1 clip that already plays a fixed copy.");
    expect(summaryText(report)).toContain("Left alone: Your original files and 1 clip that already plays a fixed copy.");
    expect(report.unticked).toBe(0);
  });
  it("counts the earlier run's clips of this project that this run didn't touch, after a copy or in place", () => {
    const results = [row("a"), row("b"), row("c", { projectId: "1", path: "/m/c.mov" })];
    expect(fixedBeforeRun(results, "0", keys, statuses)).toBe(1);
    // b was fixed before and again now: this run's status says what happened to it.
    expect(fixedBeforeRun(results, "0", new Set([...keys, finishedKey("0", "/m/b.mov")]), statuses)).toBe(1);
    // Copy then in place: run 1's keys and rows move to the copy Premiere opened, and run 2 in the copy still counts a.
    const moved = addFinished(new Set(), "copy", ["/m/a.mov"], "0");
    const inCopy = [row("a", { projectId: "copy" }), row("b", { projectId: "copy" })];
    expect(fixedBeforeRun(inCopy, "copy", addFinished(moved, "copy", [], "0"), statuses)).toBe(1);
    // In place then in place: the keys stay under the same project.
    expect(fixedBeforeRun(results, "0", addFinished(keys, "0", ["/m/b.mov"]), statuses)).toBe(1);
    // After Put the originals back the keys are cleared: the clip drifts again.
    expect(fixedBeforeRun(results, "0", new Set(), statuses)).toBe(0);
    expect(rowView(row("a"), { mode: "scan", fixed: false }).state).toBe("Needs fixing");
  });
});
