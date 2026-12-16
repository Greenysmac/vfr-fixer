/** What each VFR file will be made as, at the scan: the row marks and the scan line's sentence. */
import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Flow, FlowProps } from "./App";
import { markOf, rowPlans, countFiles, formatSentence, testStand } from "./scan-format";
import type { FormatCounts } from "./scan-format";
import { buildPlan, IN_SEQUENCES_SKIP } from "../../shared/conform/plan";
import type { FilePlan } from "../../shared/conform/plan";
import { DEFAULT_SETTINGS } from "../lib/settings";
import type { PanelSettings } from "../lib/settings";
import type { ScanResult, MediaDetails } from "../../shared/types";
import type { ProbeResult } from "../../shared/conform/encode";
import type { Machine } from "./useMachine";
import { M1_MAX } from "../../shared/conform/fixtures";

const SETTINGS: PanelSettings = { ...DEFAULT_SETTINGS, setupDone: true };
const PICKED_PRORES: PanelSettings = { ...SETTINGS, codec: "prores", codecPicked: true };
const md = (m: Partial<MediaDetails>): MediaDetails => ({
  format: "HEVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: null, transfer: null, matrix: null, hdrFormat: null,
  frameRate: 29.9, frameRateOriginal: null, frameRateMin: 18, frameRateMax: 30, frameRateMode: "VFR", frameCount: 1800, durationSec: 60,
  rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...m,
});
const row = (id: string, media: Partial<MediaDetails> = {}, project = "0", path = `/m/${id}.mov`): ScanResult => ({
  id, name: `${id}.mov`, binPath: "Test.prproj/Footage", mediaKind: "movie", frameRate: "29.9", reason: "FrameRate range: 18-30",
  tagged: false, selected: true, projectId: project, path, media: md(media),
});
const rows = (n: number, media: Partial<MediaDetails> = {}) => Array.from({ length: n }, (_, i) => row(`c${i + 1}`, media));
const counts = (c: Partial<FormatCounts>): FormatCounts => ({ hevc: 0, prores: 0, choose: 0, left: 0, ...c });
const plain = (html: string) => html.replace(/<span class="nowrap">([^<]*)<\/span>/g, "$1");

describe("the mark for a file's plan", () => {
  const plan = (p: Partial<FilePlan>) => ({ codec: "hevc", skip: null, decision: null, choice: null, ...p }) as FilePlan;
  it("HEVC, ProRes 422, a choice, or none when the file is left alone", () => {
    expect(markOf(plan({}))).toBe("hevc");
    expect(markOf(plan({ codec: "prores" }))).toBe("prores");
    expect(markOf(plan({ decision: {} as any }))).toBe("choose");
    expect(markOf(plan({ decision: {} as any, choice: "prores", codec: "prores" }))).toBe("prores");
    expect(markOf(plan({ skip: IN_SEQUENCES_SKIP }))).toBe("left");
    expect(markOf(null)).toBeNull();
  });
});

describe("the scan line's format sentence", () => {
  const s = (c: Partial<FormatCounts>, stand: "tested" | "testing" | "untested" = "tested", picked = false, word = "computer") => formatSentence(counts(c), stand, picked, word);
  it("the lines, in the quality names Fix uses", () => {
    expect(s({ hevc: 12 })).toBe(" 12 new files, Small files (HEVC).");
    expect(s({ hevc: 1 })).toBe(" 1 new file, Small files (HEVC).");
    expect(s({ prores: 1 })).toBe(" 1 new file, Editing files (ProRes 422).");
    expect(s({ prores: 12 })).toBe(" 12 new files, Editing files (ProRes 422).");
    expect(s({ hevc: 8, left: 4 })).toBe(" 8 new files, Small files (HEVC); 4 are left as they are.");
    expect(s({ hevc: 11, choose: 1 })).toBe(" 11 new files, Small files (HEVC); 1 needs an answer at Fix.");
  });
  it("untested, or the test failed: ProRes 422 until the test", () => {
    expect(s({ prores: 12 }, "untested")).toBe(" 12 new files, Editing files (ProRes 422) until this computer is tested. Small files (HEVC) needs the test.");
    expect(s({ prores: 1 }, "untested")).toBe(" 1 new file, Editing files (ProRes 422) until this computer is tested. Small files (HEVC) needs the test.");
    expect(s({ prores: 8, left: 4 }, "untested")).toBe(" 8 new files, Editing files (ProRes 422) until this computer is tested; 4 are left as they are. Small files (HEVC) needs the test.");
  });
  it("while the test runs", () => {
    expect(s({ prores: 12 }, "testing")).toBe(" 12 new files, Editing files (ProRes 422) until this computer is tested. Small files (HEVC) opens when the test ends.");
  });
  it("a stored ProRes 422 pick says nothing about the test", () => {
    expect(s({ prores: 12 }, "untested", true)).toBe(" 12 new files, Editing files (ProRes 422).");
  });
  it("other mixes", () => {
    expect(s({})).toBe("");
    expect(s({ hevc: 8, prores: 4 })).toBe(" 12 new files: 8 as Small files (HEVC) and 4 as Editing files (ProRes 422).");
    expect(s({ hevc: 1, left: 1 })).toBe(" 1 new file, Small files (HEVC); 1 is left as it is.");
    expect(s({ hevc: 9, choose: 2, left: 1 })).toBe(" 9 new files, Small files (HEVC); 2 need an answer at Fix and 1 is left as it is.");
    expect(s({ left: 3 })).toBe(" All 3 files are left as they are.");
    expect(s({ left: 1 })).toBe(" It is left as it is.");
    expect(s({ choose: 1 })).toBe(" It needs an answer at Fix.");
    expect(s({ choose: 2 })).toBe(" All 2 files need an answer at Fix.");
    expect(s({ choose: 1, left: 2 })).toBe(" 1 file needs an answer at Fix and 2 are left as they are.");
  });
  it("where the test stands", () => {
    expect(testStand(M1_MAX, "checking")).toBe("tested");
    expect(testStand(null, "checking")).toBe("testing");
    expect(testStand(null, "failed")).toBe("untested");
    expect(testStand(null, "untested")).toBe("untested");
    expect(testStand(null, undefined)).toBe("untested");
  });
});

describe("each row's plan", () => {
  it("uses the stored pick on a tested machine, and ProRes 422 before the test", () => {
    const list = rows(2);
    expect(Array.from(rowPlans(list, { ...SETTINGS, codec: "hevc", codecPicked: true }, M1_MAX, null).values()).map(markOf)).toEqual(["hevc", "hevc"]);
    expect(Array.from(rowPlans(list, PICKED_PRORES, M1_MAX, null).values()).map(markOf)).toEqual(["prores", "prores"]);
    expect(Array.from(rowPlans(list, SETTINGS, null, null).values()).map(markOf)).toEqual(["prores", "prores"]);
  });
  it("a file deeper than 12-bit needs a choice under HEVC", () => {
    const plans = rowPlans([row("a", { bitDepth: 16, chroma: "4:2:2" }), row("b")], SETTINGS, M1_MAX, null);
    expect(markOf(plans.get("a"))).toBe("choose");
    expect(markOf(plans.get("b"))).toBe("hevc");
  });
  it("rows of the Conform step's project take its plans, so files in sequences are left alone once it reads usage", () => {
    const list = rows(3);
    const theirs = buildPlan({ results: list, usage: [{ nodeId: "c1", trackItems: 2, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false }], settings: { codec: "hevc", destination: "", layout: "mirror", includeInUse: false }, probe: M1_MAX });
    const plans = rowPlans(list, SETTINGS, M1_MAX, { projectId: "0", plans: theirs });
    expect(list.map((r) => markOf(plans.get(r.id)))).toEqual(["left", "hevc", "hevc"]);
    expect(countFiles(list, plans)).toEqual(counts({ hevc: 2, left: 1 }));
    // Another project's report doesn't apply.
    expect(markOf(rowPlans(list, SETTINGS, M1_MAX, { projectId: "1", plans: theirs }).get("c1"))).toBe("hevc");
  });
  it("conformed rows have no plan; files are counted once however many clips use them", () => {
    const list = [row("a"), row("b", {}, "0", "/m/a.mov"), row("c")];
    const plans = rowPlans(list, SETTINGS, M1_MAX, null, new Set(["c"]));
    expect(plans.has("c")).toBe(false);
    expect(countFiles(list, plans)).toEqual(counts({ hevc: 1 }));
  });
});

describe("the scan step and list, drawn", () => {
  const machine = (probe: ProbeResult | null, extra: Partial<Machine> = {}): Machine => ({ req: null, ffmpeg: null, probe, probeError: null, ffmpegInfo: null, ...extra });
  const base = (results: ScanResult[], m: Machine, settings = SETTINGS): FlowProps => ({
    isCepMode: true, engineReady: true, engineError: null, projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }], projectsError: null,
    selectedProjectIds: ["0"], scannedProjectIds: ["0"], onProjectsChange: () => {}, onRefreshProjects: () => {}, scanning: false, progress: null,
    summary: { totalVfr: results.length, uniquePaths: results.length, candidatesVisited: 30, alreadyTagged: 0, errors: 0 }, unreadable: [], scanError: null, onScan: () => {},
    results, onToggleSelect: () => {}, onSetAll: () => {}, choice: { field: "comment", label: false, labelIndex: 7, searchBin: true },
    tagging: false, tagProgress: null, onTag: () => {}, tagOutcome: null, undoBatch: null, onUndo: () => {}, settings, machine: m,
  });
  const draw = (results: ScanResult[], m: Machine, settings = SETTINGS) => plain(renderToStaticMarkup(<Flow {...base(results, m, settings)} />));
  const twelve = () => [...rows(8), ...Array.from({ length: 4 }, (_, i) => row(`t${i}`, { bitDepth: 10 }))];
  // 0.70: the heading says how many clips drift, the 10-bit ones carry a chip, and the format sentence sits under
  // the verdict as its own line. The per-row format marks left the list.
  it("tested Mac, HEVC: the heading, the 10-bit chips and the format line", () => {
    const html = draw(twelve(), machine(M1_MAX));
    expect(html).toContain("12 clips may drift out of sync");
    expect(html.match(/<span class="chip">10-bit<\/span>/g)!.length).toBe(4);
    // Every file made the plain way (HEVC, tested): no format line.
    expect(html).not.toContain("new files,");
  });
  it("stored ProRes 422 pick", () => {
    const html = draw(twelve(), machine(M1_MAX), PICKED_PRORES);
    expect(html).toContain("12 new files, Editing files (ProRes 422).");
  });
  it("never tested, the test failed, or running: ProRes 422 and the wait for the test", () => {
    const untested = draw(twelve(), machine(null, { probeState: "untested" }));
    expect(untested).toContain("12 new files, Editing files (ProRes 422) until this computer is tested. Small files (HEVC) needs the test.");
    expect(draw(twelve(), machine(null, { probeState: "failed", probeError: "x" }))).toContain("until this computer is tested. Small files (HEVC) needs the test.");
    expect(draw(twelve(), machine(null, { probeState: "checking" }))).toContain("until this computer is tested. Small files (HEVC) opens when the test ends.");
  });
  it("a PC says this computer too", () => {
    const req = (m: string) => (m === "os" ? { platform: () => "win32" } : {});
    expect(draw(twelve(), machine(null, { req, probeState: "untested" }))).toContain("until this computer is tested.");
  });
  it("a 16-bit file needs an answer at Fix", () => {
    const html = draw([...rows(11), row("deep", { bitDepth: 16, chroma: "4:2:2" })], machine(M1_MAX));
    expect(html).toContain("11 new files, Small files (HEVC); 1 needs an answer at Fix.");
  });
  it("one clip", () => {
    const html = draw([row("a")], machine(M1_MAX));
    expect(html).toContain("1 clip may drift out of sync");
    expect(html).not.toContain("1 new file, Small files (HEVC).");
  });
  it("no sentence before a scan or when it found nothing", () => {
    const none = plain(renderToStaticMarkup(<Flow {...base([], machine(M1_MAX))} summary={{ totalVfr: 0, uniquePaths: 0, candidatesVisited: 30, alreadyTagged: 0, errors: 0 }} />));
    expect(none).not.toContain("new file");
  });
});
