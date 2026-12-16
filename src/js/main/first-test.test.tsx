/**
 * The first-open test of this computer: the welcome's test block, the 10-bit
 * verdict, the Conform format fieldset before the test, and when the test runs by itself.
 */
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { tenBitVerdict, tenBitLine, speedLine, welcomeTestView, machineSection, checkingLine, untestedLine, whyTestLabel } from "./machine-lines";
import type { MachineFacts } from "./machine-lines";
import { codecOptionViews, checkFailedLine, tenBitStutters, tenBitUntested } from "./codec-choice";
import { firstLook } from "./useMachine";
import { hasStoredProbe, PROBE_KEY, PROBE_SCHEMA } from "../lib/probe-store";
import Welcome from "./Welcome";
import { playsRows } from "./machine-lines";
import { hevcChip } from "./why-test";
import { finishedCard } from "./guide";
import { buildPlan } from "../../shared/conform/plan";
import type { ProbeResult } from "../../shared/conform/encode";
import { M1_MAX, M1_MAX_PLAYBACK } from "../../shared/conform/fixtures";
import type { MediaDetails, ScanResult } from "../../shared/types";
import { MAC, NVENC_PC, BARE_PC, MAC_MIXED_PLAYBACK, MAC_NO_10BIT, NVENC_PC_NO_10BIT, MAC_NO_PLAYBACK } from "../../../dev/gallery/fixtures";

const now = new Date(2026, 11, 14, 17, 30);
const at = (h: number, m: number) => new Date(2026, 11, 14, h, m).toISOString();
const facts = (over: Partial<MachineFacts> = {}): MachineFacts => ({
  hasNode: true, ffmpeg: "/x/ffmpeg", probe: null, probeState: "untested", probeError: null,
  probeCheckedAt: null, probeStartedAt: null, probeStampChanged: false, probeFromStore: false, ffmpegLine: null, ...over,
});

describe("tenBitVerdict", () => {
  it("Yes, Partly, No and Not known from the gallery's machines", () => {
    expect(tenBitVerdict(MAC)).toBe("yes");
    expect(tenBitVerdict(M1_MAX_PLAYBACK)).toBe("yes");
    expect(tenBitVerdict(NVENC_PC)).toBe("partly");
    expect(tenBitVerdict(MAC_NO_10BIT)).toBe("no");
    expect(tenBitVerdict(NVENC_PC_NO_10BIT)).toBe("no");
    expect(tenBitVerdict(MAC_NO_PLAYBACK)).toBe("unknown");
    expect(tenBitVerdict(BARE_PC)).toBe("unknown");
    // Playback found, but no 10-bit 4:2:0 in it: No.
    expect(tenBitVerdict(MAC_MIXED_PLAYBACK)).toBe("no");
  });

  const md = (over: Partial<MediaDetails>): MediaDetails => ({
    format: "HEVC", width: 1920, height: 1080, bitDepth: 10, chroma: "4:2:0",
    primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", hdrFormat: null,
    frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
    frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
  });
  const row = (path: string, media: MediaDetails): ScanResult => ({
    id: path, name: path.split("/").pop()!, binPath: "P/Footage", mediaKind: "movie", frameRate: String(media.frameRate), reason: "", tagged: true,
    selected: true, projectId: "/p/P.prproj", path, media,
  });
  /** How one 10-bit file reads at Conform: may stutter, isn't tested, or neither (plays smoothly). */
  const atConform = (probe: ProbeResult, chroma: string) => {
    const plans = buildPlan({ results: [row(`/m/${chroma}.mov`, md({ chroma }))], usage: [], settings: { codec: "hevc", destination: "/Volumes/Media/CFR", layout: "flat", includeInUse: false }, probe });
    expect(plans[0].decision).toBeNull();
    return tenBitStutters(plans, probe).length ? "stutter" : tenBitUntested(plans, probe).length ? "untested" : "smooth";
  };
  const machines: Record<string, ProbeResult> = { MAC, NVENC_PC, BARE_PC, MAC_MIXED_PLAYBACK, MAC_NO_10BIT, NVENC_PC_NO_10BIT, MAC_NO_PLAYBACK, M1_MAX, M1_MAX_PLAYBACK };
  for (const name of Object.keys(machines)) {
    it(`agrees with the 10-bit line at Conform on ${name}, and nothing is asked`, () => {
      const probe = machines[name];
      const v = tenBitVerdict(probe);
      const h420 = atConform(probe, "4:2:0");
      const h422 = atConform(probe, "4:2:2");
      // Yes plays both smoothly; Partly plays 4:2:0 smoothly but not 4:2:2; No has a file that may stutter;
      // Not known never says may stutter.
      if (v === "yes") expect([h420, h422]).toEqual(["smooth", "smooth"]);
      if (v === "partly") expect([h420, h422 === "smooth"]).toEqual(["smooth", false]);
      if (v === "no") expect([h420, h422]).toContain("stutter");
      if (v === "unknown") expect([h420, h422]).not.toContain("stutter");
    });
  }
});

describe("the welcome's lines (section A)", () => {
  it("the 10-bit line, one per verdict; nothing is asked in any of them", () => {
    expect(tenBitLine("yes", "mac")).toBe("This computer plays 10-bit HEVC smoothly. 10-bit files stay 10-bit.");
    expect(tenBitLine("partly", "win")).toBe("This computer plays most 10-bit HEVC smoothly; 10-bit 4:2:2 camera files may stutter. 10-bit files stay 10-bit.");
    expect(tenBitLine("no", "mac")).toBe("10-bit HEVC may stutter on this computer. 10-bit files still stay 10-bit.");
    expect(tenBitLine("unknown", "mac")).toBe("Playback of 10-bit video wasn't tested.");
    for (const v of ["yes", "partly", "no", "unknown"] as const) expect(tenBitLine(v, "mac")).not.toMatch(/asks|8-bit/);
  });
  it("the speed line: hardware, hardware where it can, software, and the PC's graphics card", () => {
    expect(speedLine(MAC, "mac")).toBe("New HEVC files are made by the graphics hardware, which is fast.");
    expect(speedLine(NVENC_PC, "win")).toBe("New HEVC files are made by the graphics card where it can, and in software where it can't, which is slower.");
    expect(speedLine(BARE_PC, "win")).toBe("New HEVC files are made in software here, which is slower. ProRes 422 is fast.");
  });
  it("not tested: the sentence, the green Test this computer, the link", () => {
    const v = welcomeTestView(facts(), "mac");
    expect(v.sentence).toBe("The panel tests what this computer can make and play smoothly. It runs once, takes less than a minute, and the result is saved.");
    expect([v.button, v.buttonPrimary, v.buttonDisabled]).toEqual(["Test this computer", true, false]);
    expect(v.lines).toEqual([]);
    expect(v.link).toBe("Why test this computer?");
    expect(welcomeTestView(facts(), "win").button).toBe("Test this computer");
    expect(whyTestLabel("other")).toBe("Why test this computer?");
  });
  it("testing: the button waits, the status says when it started", () => {
    const v = welcomeTestView(facts({ probeState: "checking", probeStartedAt: at(17, 20) }), "mac");
    expect([v.button, v.buttonPrimary, v.buttonDisabled]).toEqual(["Testing", false, true]);
    expect(v.lines).toEqual(["Testing this computer. Started at 5:20 pm, done in less than a minute. You can go on while it runs."]);
    expect(v.sentence).not.toBeNull();
  });
  it("done: the label becomes This computer, and the tested line, the Plays smoothly? rows and the speed line replace the sentence and the button", () => {
    const v = welcomeTestView(facts({ probeState: "ready", probe: NVENC_PC, probeCheckedAt: at(17, 21) }), "win");
    expect(v.sentence).toBeNull();
    expect(v.button).toBeNull();
    expect(v.label).toBe("This computer");
    expect(v.lines).toEqual(["Tested. The result is saved, so this runs once."]);
    expect(v.rowsLabel).toBe("Plays smoothly?");
    expect(v.rows).toEqual([
      "8-bit HEVC, most phone video: plays smoothly.",
      "10-bit HEVC, iPhone HDR and many cameras: plays smoothly.",
      "10-bit 4:2:2 HEVC, some pro cameras: not tested.",
    ]);
    expect(v.speed).toBe("New HEVC files are made by the graphics card where it can, and in software where it can't, which is slower.");
    expect(v.link).toBe("Why test this computer?");
    expect(welcomeTestView(facts(), "mac").label).toBe("First, test this computer");
  });
  it("failed: red line and Try again", () => {
    const v = welcomeTestView(facts({ probeState: "failed", probeError: "ffmpeg stopped with exit code 187." }), "mac");
    expect(v.isError).toBe(true);
    expect(v.lines).toEqual(["The test didn't finish: ffmpeg stopped with exit code 187. ProRes 422 works without it; HEVC needs it."]);
    expect([v.button, v.buttonPrimary, v.buttonDisabled]).toEqual(["Try again", false, false]);
  });
  it("no FFmpeg, and outside Premiere: a line and no button", () => {
    const none = welcomeTestView(facts({ ffmpeg: null, probeState: "idle" }), "mac");
    expect(none.lines).toEqual(["FFmpeg isn't installed, so the test can't run. The panel needs it to make new files."]);
    expect(none.button).toBeNull();
    const out = welcomeTestView(facts({ hasNode: false, ffmpeg: null, probeState: "idle" }), "mac");
    expect(out.lines).toEqual(["The test runs inside Premiere."]);
    expect(out.button).toBeNull();
  });
});

describe("the Welcome's test block", () => {
  const draw = (over: Partial<MachineFacts>, place: "mac" | "win" = "mac", onWhyTest = () => {}) => renderToStaticMarkup(
    <Welcome projectName="Lake Trip" firstRun test={welcomeTestView(facts(over), place)} onTest={() => {}} onWhyTest={onWhyTest}
      onUseRecommended={() => {}} onChooseSettings={() => {}} onBack={() => {}} />,
  );
  it("two labelled blocks after the lists, test first, one green button", () => {
    const html = draw({});
    expect(html).toContain('<p class="welcome-label">First, test this computer</p>');
    expect(html).toContain('<p class="welcome-label">Then, settings</p>');
    expect(html.indexOf("Left alone")).toBeLessThan(html.indexOf("First, test this computer"));
    expect(html.indexOf("First, test this computer")).toBeLessThan(html.indexOf("Then, settings"));
    expect(html).toContain('<button class="primary-button">Test this computer</button>');
    expect(html).toContain('<button class="secondary-button">Use recommended settings</button>');
    expect(html.match(/primary-button/g)!.length).toBe(1);
    expect(html).toContain('<button class="link-button">Why test this computer?</button>');
    expect(html).toContain("Change them any time under Preferences, top right.");
  });
  it("once the test runs, Use recommended settings is the green one", () => {
    const html = draw({ probeState: "checking", probeStartedAt: at(17, 20) });
    expect(html).toContain('<button class="secondary-button" disabled="">Testing</button>');
    expect(html).toContain('<button class="primary-button">Use recommended settings</button>');
    expect(html.match(/primary-button/g)!.length).toBe(1);
    expect(html).toContain('role="status"');
  });
  it("tested: no test button, the This computer label, the tested line, the rows and the speed line, then the link; Use recommended settings is green", () => {
    const html = draw({ probeState: "ready", probe: MAC, probeCheckedAt: at(17, 21) });
    expect(html).not.toContain(">Test this computer</button>");
    expect(html).toContain('<p class="welcome-label">This computer</p>');
    expect(html).not.toContain("First, test this computer");
    const order = ["Tested. The result is saved", '<p class="welcome-label">Plays smoothly?</p>', "HEVC, most phone video: plays smoothly.", "New HEVC files are made by", ">Why test this computer?</button>"].map((x) => html.indexOf(x));
    expect(order.every((x) => x >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain('<button class="primary-button">Use recommended settings</button>');
  });
  it("failed is red, and says why before Try again", () => {
    const html = draw({ probeState: "failed", probeError: "it broke" });
    expect(html).toContain("is-error");
    expect(html).toContain('<button class="secondary-button">Try again</button>');
    expect(html.indexOf("The test didn&#x27;t finish: it broke.")).toBeLessThan(html.indexOf(">Try again</button>"));
  });
  it("Why test this computer? is a button (reached by Tab) that calls onWhyTest", () => {
    const onWhyTest = vi.fn();
    const tree = Welcome({ projectName: null, firstRun: true, test: welcomeTestView(facts(), "mac"), onTest: () => {}, onWhyTest, onUseRecommended: () => {}, onChooseSettings: () => {}, onBack: () => {} });
    const found: any[] = [];
    const walk = (n: any) => { if (!n || typeof n !== "object") return; if (Array.isArray(n)) return n.forEach(walk); if (n.type === "button" && n.props.children === "Why test this computer?") found.push(n); walk(n.props && n.props.children); };
    walk(tree);
    expect(found.length).toBe(1);
    expect(found[0].props.tabIndex).toBeUndefined();
    found[0].props.onClick();
    expect(onWhyTest).toHaveBeenCalledTimes(1);
  });
  it("later visits (How it works) have no test block", () => {
    const html = renderToStaticMarkup(<Welcome projectName={null} firstRun={false} test={welcomeTestView(facts(), "mac")} onUseRecommended={() => {}} onChooseSettings={() => {}} onBack={() => {}} />);
    expect(html).not.toContain("First, test this computer");
  });
});

describe("Settings, This computer (section D)", () => {
  it("never tested: Test this computer, and the link after it", () => {
    const s = machineSection(facts(), "mac", now);
    expect(s.button).toBe("Test this computer");
    expect(s.header).toBe("Not tested yet.");
  });
  it("tested: Test this computer again; running: Testing", () => {
    expect(machineSection(facts({ probe: MAC, probeState: "ready", probeCheckedAt: at(17, 20) }), "mac", now).button).toBe("Test this computer again");
    expect(machineSection(facts({ probe: NVENC_PC, probeState: "ready" }), "win", now).button).toBe("Test this computer again");
    const running = machineSection(facts({ probe: MAC, probeState: "checking", probeStartedAt: at(17, 42) }), "mac", now);
    expect(running.button).toBe("Testing");
    expect(running.status).toBe("Testing this computer. Started at 5:42 pm, done in less than a minute.");
  });
  it("the quiet re-test after an update, in the header", () => {
    const s = machineSection(facts({ probe: MAC, probeState: "ready", probeCheckedAt: at(17, 20), probeStampChanged: true }), "mac", now);
    expect(s.header).toBe("Apple M1 Max. Tested today at 5:20 pm, again after the panel, the system or FFmpeg changed.");
  });
});

describe("Conform before the test (skipped, section A)", () => {
  it("the line in the format fieldset", () => {
    expect(untestedLine("mac")).toBe("This computer isn't tested yet. ProRes 422 works now. HEVC needs the test, which takes less than a minute.");
    expect(untestedLine("win")).toBe("This computer isn't tested yet. ProRes 422 works now. HEVC needs the test, which takes less than a minute.");
  });
  it("HEVC is off and says it needs the test, still tagged Recommended; ProRes is on, with no tag", () => {
    const byCodec = { prores: [], hevc: [] };
    const v = codecOptionViews({ probe: null, probeState: "untested", place: "mac", byCodec, detailsLoading: false });
    expect(v.map((o) => [o.codec, o.enabled, o.tag])).toEqual([["hevc", false, "Recommended"], ["prores", true, null]]);
    expect(v[0].off).toBe("Needs the test of this computer.");
    expect(codecOptionViews({ probe: null, probeState: "idle", place: "win", byCodec, detailsLoading: false })[0].off).toBe("Needs the test of this computer.");
  });
  it("the running line: plain, or again after an update", () => {
    expect(checkingLine("checking", at(17, 20), "mac")).toBe("Testing this computer. Started at 5:20 pm.");
    expect(checkingLine("checking", at(17, 20), "mac", true)).toBe("Testing this computer again after an update. Started at 5:20 pm.");
    expect(checkingLine("untested", null, "mac")).toBeNull();
  });
  it("the failed line names the place", () => {
    expect(checkFailedLine("ffmpeg exited 1", "mac")).toBe("The test of this computer didn't finish: ffmpeg exited 1. ProRes 422 still works.");
  });
});

describe("when the test runs by itself (firstLook)", () => {
  it("never tested and setup not done: waits for the button", () => {
    expect(firstLook({ stored: false, anyStored: false, setupDone: false, rechecks: 0 })).toBe("wait");
  });
  it("a stored result for this stamp is used", () => {
    expect(firstLook({ stored: true, anyStored: true, setupDone: false, rechecks: 0 })).toBe("use");
  });
  it("a stored result for another stamp runs again quietly", () => {
    expect(firstLook({ stored: false, anyStored: true, setupDone: false, rechecks: 0 })).toBe("run");
    expect(firstLook({ stored: false, anyStored: true, setupDone: true, rechecks: 0 })).toBe("run");
  });
  it("setup done with no stored result runs quietly (upgraders)", () => {
    expect(firstLook({ stored: false, anyStored: false, setupDone: true, rechecks: 0 })).toBe("run");
  });
  it("the button always runs it", () => {
    expect(firstLook({ stored: true, anyStored: true, setupDone: false, rechecks: 1 })).toBe("run");
    expect(firstLook({ stored: false, anyStored: false, setupDone: false, rechecks: 1 })).toBe("run");
  });
  it("hasStoredProbe: any record with a probe, whatever its stamp", () => {
    const store = (v: string | null) => ({ getItem: (k: string) => (k === PROBE_KEY ? v : null), setItem: () => {} });
    expect(hasStoredProbe(store(null))).toBe(false);
    expect(hasStoredProbe(store("not json"))).toBe(false);
    expect(hasStoredProbe(store(JSON.stringify({ schema: PROBE_SCHEMA, probe: MAC, stamp: {} })))).toBe(true);
    expect(hasStoredProbe(store(JSON.stringify({ schema: 1, probe: MAC })))).toBe(true);
    expect(hasStoredProbe(null)).toBe(false);
  });
});

describe("an older stored test with no playback data", () => {
  const ten = (i: number): ScanResult => ({
    id: String(i), name: `IMG_${i}.MOV`, binPath: "P/Footage", mediaKind: "movie", frameRate: "29.98", reason: "", tagged: true, selected: true, projectId: "/p/P.prproj", path: `/m/IMG_${i}.MOV`,
    media: { format: "HEVC", width: 3840, height: 2160, bitDepth: i <= 4 ? 10 : 8, chroma: "4:2:0", primaries: "BT.2020", transfer: i <= 4 ? "HLG" : "BT.709", matrix: "BT.709", hdrFormat: null,
      frameRate: 29.98, frameRateOriginal: null, frameRateMin: 22, frameRateMax: 30, frameRateMode: "VFR", frameCount: 1799, durationSec: 60, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null },
  });
  const results = Array.from({ length: 12 }, (_, i) => ten(i + 1));
  const plans = buildPlan({ results, usage: [], settings: { codec: "hevc", destination: "/Volumes/Media/CFR", layout: "flat", includeInUse: false }, probe: MAC_NO_PLAYBACK });
  it("the rows, the chip, the Conform line and the finished card all say not tested, and none says may stutter", () => {
    expect(playsRows(MAC_NO_PLAYBACK).every((r) => /: not tested\.$/.test(r))).toBe(true);
    expect(tenBitVerdict(MAC_NO_PLAYBACK)).toBe("unknown");
    expect(hevcChip(tenBitVerdict(MAC_NO_PLAYBACK), "mac")).toBeNull();
    const hevc = codecOptionViews({ probe: MAC_NO_PLAYBACK, probeState: "ready", place: "mac", byCodec: { hevc: plans, prores: [] }, detailsLoading: false, chosen: "hevc" })[0];
    expect(hevc.tenBit).toBe("4 of 12 files are 10-bit. Whether they play smoothly here isn't tested.");
    expect(`${hevc.tenBit} ${hevc.playback}`).not.toMatch(/stutter/);
    // The finished card gets its names from tenBitStutters, as ConformPanel does: none, so no 10-bit row.
    const mayStutter = tenBitStutters(plans, MAC_NO_PLAYBACK).map((p) => p.name);
    expect(mayStutter).toEqual([]);
    expect(tenBitUntested(plans, MAC_NO_PLAYBACK).map((p) => p.name)).toEqual(["IMG_1.MOV", "IMG_2.MOV", "IMG_3.MOV", "IMG_4.MOV"]);
    const card = finishedCard({ mode: "duplicate", done: 12, partly: 0, failed: 0, openPath: "/p/Show_linked to CFR media.prproj", otherPath: "/p/Show.prproj", layout: "mirror", folders: ["/m/CFR"], mayStutter, placeWord: "Mac" });
    expect(card.rows.some((r) => r.label === "10-bit")).toBe(false);
  });
});
