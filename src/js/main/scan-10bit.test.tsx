/** 10-bit in the scan result: the scan line, the per-row chips and the step 3 aside. */
import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Flow, FlowProps } from "./App";
import { bitsChip } from "./flow";
import { tenBitScanAside } from "./machine-lines";
import type { ScanResult, MediaDetails } from "../../shared/types";
import type { ProbeResult } from "../../shared/conform/encode";
import type { Machine } from "./useMachine";
import { M1_MAX } from "../../shared/conform/fixtures";

const md = (m: Partial<MediaDetails>) => m as MediaDetails;
/** The markup with noBreakBits' spans taken out, so a sentence reads as one string. */
const plain = (html: string) => html.replace(/<span class="nowrap">([^<]*)<\/span>/g, "$1");
const row = (id: string, media?: Partial<MediaDetails>): ScanResult => ({
  id, name: `${id}.mov`, binPath: "Test.prproj/Footage", mediaKind: "movie", frameRate: "29.9", reason: "FrameRate range: 18-30",
  tagged: false, selected: true, projectId: "0", path: `/m/${id}.mov`, media: media ? md(media) : undefined,
});

describe("the per-row chip", () => {
  it("10-bit, 12-bit, 10-bit HDR for HLG and PQ; none on 8-bit or unknown", () => {
    expect(bitsChip(md({ bitDepth: 10 }))).toBe("10-bit");
    expect(bitsChip(md({ bitDepth: 12 }))).toBe("12-bit");
    expect(bitsChip(md({ bitDepth: 10, transfer: "HLG" }))).toBe("10-bit HDR");
    expect(bitsChip(md({ bitDepth: 10, transfer: "PQ" }))).toBe("10-bit HDR");
    expect(bitsChip(md({ bitDepth: 10, transfer: "BT.709" }))).toBe("10-bit");
    expect(bitsChip(md({ bitDepth: 8, transfer: "HLG" }))).toBeNull();
    expect(bitsChip(md({ bitDepth: null }))).toBeNull();
    expect(bitsChip(undefined)).toBeNull();
  });
});

describe("the step 3 aside", () => {
  it("by the test's 10-bit verdict", () => {
    expect(tenBitScanAside("yes", "mac")).toBe("10-bit files hold more shades of color. They stay 10-bit, and this computer plays them smoothly.");
    expect(tenBitScanAside("partly", "win")).toBe("10-bit files hold more shades of color. They stay 10-bit; some camera files may stutter on this computer.");
    expect(tenBitScanAside("no", "mac")).toBe("10-bit files hold more shades of color. They stay 10-bit, but may stutter on this computer. ProRes 422 plays smoothly.");
    expect(tenBitScanAside(null, "mac")).toBe("10-bit files hold more shades of color. They stay 10-bit. Test this computer to see if they play smoothly.");
    expect(tenBitScanAside("unknown", "mac")).toBe("10-bit files hold more shades of color. They stay 10-bit. Test this computer to see if they play smoothly.");
  });

  const base: FlowProps = {
    isCepMode: true, engineReady: true, engineError: null, projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }], projectsError: null,
    selectedProjectIds: ["0"], scannedProjectIds: ["0"], onProjectsChange: () => {}, onRefreshProjects: () => {}, scanning: false, progress: null,
    summary: { totalVfr: 2, uniquePaths: 2, candidatesVisited: 5, alreadyTagged: 0, errors: 0 }, unreadable: [], scanError: null, onScan: () => {},
    results: [], onToggleSelect: () => {}, onSetAll: () => {}, choice: { field: "comment", label: false, labelIndex: 7, searchBin: true },
    tagging: false, tagProgress: null, onTag: () => {}, tagOutcome: null, undoBatch: null, onUndo: () => {},
  };
  const machine = (probe: ProbeResult | null): Machine => ({ req: null, ffmpeg: null, probe, probeError: null, ffmpegInfo: null });
  const PLAYS: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "hardware", "10bit420": "hardware", "10bit422": "hardware" } } };
  it("the 10-bit chip sits after the clip's name in the list, before Marked, once per clip that has it", () => {
    const html = renderToStaticMarkup(<Flow {...base} results={[{ ...row("a", { bitDepth: 10, transfer: "HLG" }), tagged: true }, row("b", { bitDepth: 8 })]} machine={machine(PLAYS)} />);
    expect(html).toContain('<span class="chip">10-bit HDR</span><span class="chip">Marked</span>');
    expect(html.match(/class="chip">10-bit HDR</g)!.length).toBe(1);
  });
  const STUTTERS: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "hardware", "10bit420": "software", "10bit422": "software" } } };
  // 0.70: the bit-depth counts left the scan line; each 10-bit or deeper clip carries its own chip in the list. The
  // 10-bit line sits inside the Scan card, and only when this computer may not play the chosen 10-bit files smoothly.
  it("shows in the Scan card only when a chosen VFR clip is 10-bit and may stutter here", () => {
    const html = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 10 }), row("b", { bitDepth: 8 })]} machine={machine(STUTTERS)} />));
    expect(html.match(/<span class="chip">10-bit<\/span>/g)!.length).toBe(1);
    const aside = html.indexOf("They stay 10-bit, but may stutter on this computer.");
    expect(aside).toBeGreaterThan(html.indexOf('id="scan-heading"'));
    expect(aside).toBeLessThan(html.indexOf('class="clips"'));
    const smooth = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 10 }), row("b", { bitDepth: 8 })]} machine={machine(PLAYS)} />));
    expect(smooth).not.toContain("hold more shades");
    const none = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 8 }), row("b")]} machine={machine(STUTTERS)} />));
    expect(none).not.toContain("hold more shades");
    expect(none).not.toContain('class="chip"');
  });
  it("counts only 10-bit and 12-bit files: none when every deep file is deeper", () => {
    const deeper = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 16 }), row("b", { bitDepth: 8 })]} machine={machine(STUTTERS)} />));
    expect(deeper).toContain('<span class="chip">16-bit</span>');
    expect(deeper).not.toContain("hold more shades");
    // Each file is judged by its own kind: a 10-bit one beside the 16-bit one still gets the line.
    const ten = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 16 }), row("b", { bitDepth: 10 })]} machine={machine(STUTTERS)} />));
    expect(ten).toContain("They stay 10-bit, but may stutter on this computer.");
    // A 12-bit file is made as 12-bit, a kind the test doesn't play, so it isn't said to stutter.
    const twelve = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 16 }), row("b", { bitDepth: 12 })]} machine={machine(STUTTERS)} />));
    expect(twelve).not.toContain("may stutter");
  });
  it("untested: no 10-bit line; the format line says the test is missing", () => {
    const html = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 10 }), row("b", { bitDepth: 10 })]} machine={machine(null)} />));
    expect(html.match(/<span class="chip">10-bit<\/span>/g)!.length).toBe(2);
    expect(html).not.toContain("hold more shades");
    expect(html).toContain("until this computer is tested");
  });
});

describe("each file judged by its own kind", () => {
  const base: FlowProps = {
    isCepMode: true, engineReady: true, engineError: null, projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }], projectsError: null,
    selectedProjectIds: ["0"], scannedProjectIds: ["0"], onProjectsChange: () => {}, onRefreshProjects: () => {}, scanning: false, progress: null,
    summary: { totalVfr: 1, uniquePaths: 1, candidatesVisited: 1, alreadyTagged: 0, errors: 0 }, unreadable: [], scanError: null, onScan: () => {},
    results: [], onToggleSelect: () => {}, onSetAll: () => {}, choice: { field: "comment", label: false, labelIndex: 7, searchBin: true },
    tagging: false, tagProgress: null, onTag: () => {}, tagOutcome: null, undoBatch: null, onUndo: () => {},
  };
  // NVIDIA: 10-bit 4:2:0 plays in Real time; 4:2:2 was never tested.
  const NV: ProbeResult = { ...M1_MAX, platform: "win", hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } }, playback: { hevc: { "8bit420": "hardware", "10bit420": "hardware" } } };
  it("an iPhone 10-bit 4:2:0 clip whose kind tested Real time gets no stutter line", () => {
    const html = plain(renderToStaticMarkup(<Flow {...base} results={[row("a", { bitDepth: 10, chroma: "4:2:0" })]} machine={{ req: null, ffmpeg: null, probe: NV, probeError: null, ffmpegInfo: null }} />));
    expect(html).not.toContain("may stutter");
  });
});
