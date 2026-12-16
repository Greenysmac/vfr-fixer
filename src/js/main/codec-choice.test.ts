import { describe, it, expect } from "vitest";
import {
  recommendedCodec, preselectedCodec, placeWord, placeOf, sizeLine, playbackLine, codecNotes, codecOptionViews,
  fullColourNote, checkFailedLine, decisionGroups, splitGroup, groupView, tenBitStutterLine, tenBitStutters, hasHardwareHevc,
  hevcWaysView, effectiveHevcMode, smallerSaves, tenBitUntested, smallerDropped, SMALLER_GONE_LINE,
  runCodec,
  smallerEverOffered,
} from "./codec-choice";
import { buildPlan, plansByCodec, totalBytes, hevcWays } from "../../shared/conform/plan";
import type { ConformSettings, PlanInput } from "../../shared/conform/plan";
import type { ProbeResult } from "../../shared/conform/encode";
import { M1_MAX, M1_MAX_PLAYBACK } from "../../shared/conform/fixtures";
import { gb } from "../../shared/conform/warnings";
import type { MediaDetails, ScanResult } from "../../shared/types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0",
  primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", hdrFormat: null,
  frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (id: string, path: string, media: MediaDetails = md()): ScanResult => ({
  id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: String(media.frameRate), reason: "", tagged: true,
  selected: true, projectId: "/p/P.prproj", path, media,
});
const settings = (over: Partial<ConformSettings> = {}): ConformSettings => ({ codec: "prores", destination: "/Volumes/Media/CFR", layout: "flat", includeInUse: false, ...over });
const tenBit422 = md({ format: "HEVC", bitDepth: 10, chroma: "4:2:2" });
const hlg = md({ format: "HEVC", width: 3840, height: 2160, bitDepth: 10, transfer: "HLG" });
/** libx265 keeps 12-bit, so nothing is asked about it. */
const deep12 = md({ format: "ProRes", bitDepth: 12, chroma: "4:2:2" });
const deep16 = md({ format: "ProRes", bitDepth: 16, chroma: "4:2:2" });
const HEVC_420: ProbeResult = { ...M1_MAX, hardware: { ...M1_MAX.hardware, hevc: { encoder: "hevc_videotoolbox", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
const PC_NONE: ProbeResult = { platform: "win", machine: "Intel Core i7", hardware: {}, software: { prores: "prores_ks" } };
const WITH_PLAYBACK: ProbeResult = {
  ...M1_MAX,
  playback: { hevc: { "8bit420": "hardware", "10bit420": "hardware", "10bit422": "software" } },
};
const input = (results: ScanResult[], probe: ProbeResult | null, codec: ConformSettings["codec"] = "hevc", over: Partial<PlanInput> = {}): PlanInput =>
  ({ results, usage: [], settings: settings({ codec }), probe, ...over });

describe("which codec is recommended and preselected", () => {
  it("recommends HEVC whenever the test is done, made in hardware or in software; ProRes 422 before it", () => {
    expect(recommendedCodec(M1_MAX)).toBe("hevc");
    expect(recommendedCodec(PC_NONE)).toBe("hevc");
    expect(recommendedCodec(null)).toBe("prores");
  });
  it("hasHardwareHevc: only where the test found an HEVC encoder the panel uses", () => {
    expect(hasHardwareHevc(M1_MAX)).toBe(true);
    expect(hasHardwareHevc(PC_NONE)).toBe(false);
    expect(hasHardwareHevc(null)).toBe(false);
  });
  it("a first run on a machine with hardware HEVC preselects HEVC", () => {
    expect(preselectedCodec({ codec: "prores", codecPicked: false }, M1_MAX)).toBe("hevc");
  });
  it("keeps the remembered pick when the machine can still make it", () => {
    expect(preselectedCodec({ codec: "prores", codecPicked: true }, M1_MAX)).toBe("prores");
  });
  it("keeps a remembered HEVC on a PC with no hardware encoder, as software makes it", () => {
    expect(preselectedCodec({ codec: "hevc", codecPicked: true }, PC_NONE)).toBe("hevc");
  });
  it("is ProRes 422 while the test runs or after it failed", () => {
    expect(preselectedCodec({ codec: "hevc", codecPicked: true }, null)).toBe("prores");
  });
});

describe("the place words", () => {
  it("computer on every platform, never Mac or PC", () => {
    expect([placeWord("mac"), placeWord("win"), placeWord("other")]).toEqual(["computer", "computer", "computer"]);
  });
  it("comes from the test, else from Node", () => {
    expect(placeOf(PC_NONE, null)).toBe("win");
    expect(placeOf(null, () => ({ platform: () => "win32" }))).toBe("win");
    expect(placeOf(null, () => ({ platform: () => "darwin" }))).toBe("mac");
    expect(placeOf(null, null)).toBe("mac");
  });
});

describe("the size line", () => {
  it("totals the files that conform", () => {
    const p = buildPlan(input([row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], M1_MAX, "prores"));
    expect(sizeLine(p, false)).toBe(`Up to about ${gb(totalBytes(p))}.`);
  });
  it("says how many files have no length yet", () => {
    const p = buildPlan(input([row("1", "/m/a.mp4"), row("2", "/m/b.mp4", md({ durationSec: 0 }))], M1_MAX, "prores"));
    expect(sizeLine(p, false)).toBe(`Up to about ${gb(p[0].estimateBytes)}, not counting 1 file whose length isn't known yet.`);
  });
  it("working it out while details load; not known when none can be estimated", () => {
    const p = buildPlan(input([row("1", "/m/a.mp4", md({ durationSec: 0 }))], M1_MAX, "prores"));
    expect(sizeLine(p, true)).toBe("Size: working it out.");
    expect(sizeLine(p, false)).toBe("Size not known.");
  });
});

describe("plansByCodec", () => {
  it("plans the same files under each codec, for the per-codec totals", () => {
    const all = plansByCodec(input([row("1", "/m/a.mp4")], M1_MAX));
    expect(all.prores[0].codec).toBe("prores");
    expect(all.hevc[0].codec).toBe("hevc");
    expect(Object.keys(all).sort()).toEqual(["hevc", "prores"]);
    expect(all.prores[0].estimateBytes).toBeGreaterThan(all.hevc[0].estimateBytes);
  });
});

describe("playback lines (H9)", () => {
  const files = (d: MediaDetails) => buildPlan(input([row("1", "/m/a.mp4", d)], WITH_PLAYBACK, "hevc"));
  it("ProRes plays on most machines, and asks for a fast drive at 4K", () => {
    expect(playbackLine("prores", files(md()), WITH_PLAYBACK, "mac")).toBe("Plays smoothly on most machines.");
    expect(playbackLine("prores", files(hlg), WITH_PLAYBACK, "mac")).toBe("Plays smoothly on most machines. Needs a fast drive for 4K.");
  });
  it("hardware decode reads smoothly", () => {
    expect(playbackLine("hevc", files(md()), WITH_PLAYBACK, "mac")).toBe("Should play smoothly here.");
    expect(playbackLine("hevc", files(hlg), WITH_PLAYBACK, "win")).toBe("Should play smoothly here.");
  });
  it("8-bit only in hardware, for files that would come out 10-bit 4:2:2", () => {
    expect(playbackLine("hevc", files(tenBit422), WITH_PLAYBACK, "mac")).toBe("May stutter here: this computer decodes only 8-bit HEVC in hardware.");
  });
  it("no hardware decode at all", () => {
    const p: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "software" } } };
    expect(playbackLine("hevc", files(md()), p, "mac")).toBe("May stutter here: this computer decodes HEVC without hardware help.");
  });
  it("files made in software read by the format they come out in, like the ones the hardware makes", () => {
    const plan = (rows: ScanResult[]) => buildPlan(input(rows, WITH_PLAYBACK, "hevc"));
    const big = md({ width: 12288, height: 6480 });
    const one = plan([row("1", "/m/a.mp4"), row("2", "/m/big.mov", big)]);
    expect(one.map((x) => x.speed)).toEqual(["hardware", "software"]);
    expect(playbackLine("hevc", one, WITH_PLAYBACK, "mac")).toBe("Should play smoothly here.");
    const two = plan([row("1", "/m/a.mp4"), row("2", "/m/big.mov", big), row("3", "/m/big2.mov", big)]);
    expect(playbackLine("hevc", two, WITH_PLAYBACK, "mac")).toBe("Should play smoothly here.");
    expect(playbackLine("hevc", plan([row("2", "/m/big.mov", big)]), WITH_PLAYBACK, "mac")).toBe("Should play smoothly here.");
  });
  it("Smaller, slower: software-made 8-bit and 10-bit files read by their format's stored result", () => {
    const smaller = (rows: ScanResult[], probe: ProbeResult = WITH_PLAYBACK) =>
      buildPlan(input(rows, probe, "hevc", { settings: settings({ codec: "hevc", hevcMode: "smaller" }) }));
    const eight = smaller([row("1", "/m/a.mp4")]);
    expect(eight.map((x) => [x.speed, x.format])).toEqual([["software", "8bit420"]]);
    expect(playbackLine("hevc", eight, WITH_PLAYBACK, "mac")).toBe("Should play smoothly here.");
    const ten420 = smaller([row("1", "/m/a.mov", md({ format: "HEVC", bitDepth: 10 }))]);
    expect(ten420.map((x) => [x.speed, x.format])).toEqual([["software", "10bit420"]]);
    expect(playbackLine("hevc", ten420, WITH_PLAYBACK, "mac")).toBe("Should play smoothly here.");
    const ten422 = smaller([row("1", "/m/a.mov", tenBit422)]);
    expect(ten422.map((x) => [x.speed, x.format])).toEqual([["software", "10bit422"]]);
    expect(playbackLine("hevc", ten422, WITH_PLAYBACK, "mac")).toBe("May stutter here: this computer decodes only 8-bit HEVC in hardware.");
    expect(playbackLine("hevc", ten422, WITH_PLAYBACK, "win")).toBe("May stutter here: this computer decodes only 8-bit HEVC in hardware.");
    const none: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "software", "10bit420": "software" } } };
    expect(playbackLine("hevc", smaller([row("1", "/m/a.mp4")], none), none, "mac")).toBe("May stutter here: this computer decodes HEVC without hardware help.");
    expect(playbackLine("hevc", smaller([row("1", "/m/a.mov", md({ format: "HEVC", bitDepth: 10 }))], none), none, "mac")).toBe("May stutter here: this computer decodes HEVC without hardware help.");
    expect(playbackLine("hevc", eight, M1_MAX, "mac")).toBe("Playback here not tested.");
    const twelve = smaller([row("1", "/m/a.mov", deep12)]);
    expect(playbackLine("hevc", twelve, WITH_PLAYBACK, "mac")).toBe("Playback here not tested.");
  });
  it("a mixed set: any file that may stutter speaks for the set; a set with a format the test didn't play reads not tested", () => {
    const smaller = (rows: ScanResult[]) =>
      buildPlan(input(rows, WITH_PLAYBACK, "hevc", { settings: settings({ codec: "hevc", hevcMode: "smaller" }) }));
    expect(playbackLine("hevc", smaller([row("1", "/m/a.mp4"), row("2", "/m/b.mov", tenBit422)]), WITH_PLAYBACK, "mac")).toBe("May stutter here: this computer decodes only 8-bit HEVC in hardware.");
    expect(playbackLine("hevc", smaller([row("1", "/m/a.mp4"), row("2", "/m/b.mov", deep12)]), WITH_PLAYBACK, "mac")).toBe("Playback here not tested.");
  });
  it("an older stored test with no decode data", () => {
    expect(playbackLine("hevc", files(md()), M1_MAX, "mac")).toBe("Playback here not tested.");
  });
});

describe("the notes under an option", () => {
  it("no note for 10-bit or 12-bit files, which HEVC keeps; a file deeper than 12-bit is asked about below", () => {
    expect(codecNotes("hevc", buildPlan(input([row("1", "/m/a.mov", deep12), row("2", "/m/b.mov", hlg)], M1_MAX, "hevc")), M1_MAX)).toEqual([]);
    const h = buildPlan(input([row("1", "/m/a.mov", deep16)], M1_MAX, "hevc"));
    expect(codecNotes("hevc", h, M1_MAX)).toEqual(["1 file loses some color detail. Choose for it under Needs your answer."]);
  });
  it("no note where the hardware can't keep a file, as software does: 4:2:2, a frame too large", () => {
    expect(codecNotes("hevc", buildPlan(input([row("1", "/m/a.mov", tenBit422)], HEVC_420, "hevc")), HEVC_420)).toEqual([]);
    expect(codecNotes("hevc", buildPlan(input([row("1", "/m/c.mov", md({ width: 12288, height: 6480 }))], M1_MAX, "hevc")), M1_MAX)).toEqual([]);
  });
  it("ProRes has none", () => {
    expect(codecNotes("prores", buildPlan(input([row("1", "/m/a.mov", tenBit422)], M1_MAX, "prores")), M1_MAX)).toEqual([]);
  });
});

describe("an option's size", () => {
  it("a file too large for the hardware is made in software and counted in the size", () => {
    const big = md({ width: 12288, height: 6480, durationSec: 10 });
    const small = md({ durationSec: 10 });
    const p = buildPlan(input([row("1", "/m/big.mov", big), row("2", "/m/a.mov", small)], M1_MAX, "hevc"));
    expect(p.map((x) => x.speed)).toEqual(["software", "hardware"]);
    expect(sizeLine(p, false)).toBe(`Up to about ${gb(totalBytes(p))}.`);
  });
});

describe("the software line on a format option", () => {
  const view = (probe: ProbeResult, rows: ScanResult[], place: "mac" | "win" = "mac") =>
    codecOptionViews({ probe, probeState: "ready", place, byCodec: plansByCodec(input(rows, probe)), detailsLoading: false });
  it("only when at least one file is made in software here, naming how many when not all", () => {
    const eight = [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")];
    expect(view(M1_MAX, eight).map((o) => o.software)).toEqual([null, null]);
    // 10-bit 4:2:2 goes to libx265 where the hardware makes 4:2:0 only.
    const mixed = view(HEVC_420, [row("1", "/m/a.mp4"), row("2", "/m/b.mp4", tenBit422)]);
    expect(mixed[0].size).toMatch(/^Up to about [\d.]+ [KMG]B\.$/);
    expect(mixed[0].software).toBe("1 of 2 files is made in software, which is slower.");
    expect(mixed[1].software).toBeNull();
    const five = view(HEVC_420, [1, 2, 3].map((i) => row(String(i), `/m/${i}.mp4`)).concat([4, 5].map((i) => row(String(i), `/m/${i}.mp4`, tenBit422))));
    expect(five[0].software).toBe("2 of 5 files are made in software, which is slower.");
    const all = view(HEVC_420, [row("1", "/m/a.mp4", tenBit422)]);
    expect(all[0].software).toBe("Made in software, which is slower.");
  });
});

describe("the two options", () => {
  const byCodec = (probe: ProbeResult | null, rows = [row("1", "/m/a.mp4")]) => plansByCodec(input(rows, probe));
  it("on an M1 Max: both on, HEVC first and recommended, each with gloss, size and playback", () => {
    const v = codecOptionViews({ probe: M1_MAX, probeState: "ready", place: "mac", byCodec: byCodec(M1_MAX), detailsLoading: false });
    expect(v.map((o) => [o.codec, o.name, o.enabled, o.tag])).toEqual([["hevc", "HEVC", true, "Recommended"], ["prores", "ProRes 422", true, null]]);
    expect(v[0].gloss).toBe("Much smaller files that still look like the original. 10-bit files stay 10-bit.");
    expect(v[1].gloss).toBe("Apple's editing format. The largest files; keeps everything.");
    expect(v[1].size).toMatch(/^Up to about .+\.$/);
    expect(v.map((o) => o.software)).toEqual([null, null]);
    expect(v[1].playback).toBe("Plays smoothly on most machines.");
  });
  it("a PC with no hardware encoder: both on, HEVC still recommended and made in software", () => {
    const v = codecOptionViews({ probe: PC_NONE, probeState: "ready", place: "win", byCodec: byCodec(PC_NONE), detailsLoading: false });
    expect(v.map((o) => o.enabled)).toEqual([true, true]);
    expect(v.map((o) => o.off)).toEqual([null, null]);
    expect(v.map((o) => o.tag)).toEqual(["Recommended", null]);
    expect(v[0].software).toBe("Made in software on this computer, which is slower.");
    expect(v[1].software).toBe("Made in software on this computer, which is slower.");
    expect(v[0].size).toMatch(/^Up to about .+\.$/);
  });
  it("while the test runs: HEVC off but still tagged Recommended, ProRes on", () => {
    const v = codecOptionViews({ probe: null, probeState: "checking", place: "mac", byCodec: byCodec(null), detailsLoading: false });
    expect(v.map((o) => o.enabled)).toEqual([false, true]);
    expect(v.map((o) => o.tag)).toEqual(["Recommended", null]);
    expect(v[0].off).toBe("Testing this computer. HEVC opens when it ends.");
  });
  it("before the test", () => {
    const v = codecOptionViews({ probe: null, probeState: "untested", place: "win", byCodec: byCodec(null), detailsLoading: false });
    expect(v[0].off).toBe("Needs the test of this computer.");
    expect(v[0].tag).toBe("Recommended");
  });
  it("after a failed test", () => {
    const v = codecOptionViews({ probe: null, probeState: "failed", place: "mac", byCodec: byCodec(null), detailsLoading: false });
    expect(v[0].off).toBe("The test didn't finish.");
    expect(v[0].tag).toBe("Recommended");
    expect(v[1].tag).toBeNull();
    expect(checkFailedLine("ffmpeg exited 1.", "mac")).toBe("The test of this computer didn't finish: ffmpeg exited 1. ProRes 422 still works.");
    expect(checkFailedLine("ffmpeg exited 1", "win")).toBe("The test of this computer didn't finish: ffmpeg exited 1. ProRes 422 still works.");
  });
});

describe("a 4:4:4 source (H10)", () => {
  const full = md({ chroma: "4:4:4", bitDepth: 8 });
  it("is said once, by name or by count", () => {
    const one = buildPlan(input([row("1", "/m/Screen.mov", full)], M1_MAX));
    expect(fullColourNote(one)).toEqual({ lead: "Full color source.", text: "Screen.mov is 4:4:4, full color detail, usually from screen recordings or graphics. Neither format keeps all of it. Most footage looks the same; fine colored text can soften." });
    const two = buildPlan(input([row("1", "/m/a.mov", full), row("2", "/m/b.mov", full)], M1_MAX));
    expect(fullColourNote(two)!.text).toMatch(/^2 files are 4:4:4, full color detail,/);
    expect(fullColourNote(buildPlan(input([row("1", "/m/a.mov")], M1_MAX)))).toBeNull();
  });
  it("gets no per-file question when the run's codec keeps as much as ProRes 422", () => {
    expect(buildPlan(input([row("1", "/m/a.mov", full)], M1_MAX))[0].decision).toBeNull();
  });
});

describe("the per-file questions (H5), grouped: only files deeper than 12-bit, which HEVC can't keep", () => {
  const four = [row("1", "/m/A.mov", deep16), row("2", "/m/B.mov", deep16), row("3", "/m/C.mov", deep16), row("4", "/m/D.mov", deep16), row("5", "/m/E.mov")];
  it("files with the same question are one group, with one answer stored per file", () => {
    const p = buildPlan(input(four, M1_MAX, "hevc"));
    const g = decisionGroups(p);
    expect(g).toHaveLength(1);
    expect(g[0].plans.map((x) => x.name)).toEqual(["A.mov", "B.mov", "C.mov", "D.mov"]);
    expect(g[0].choice).toBeNull();
    const answered = buildPlan(input(four, M1_MAX, "hevc", { chosenOutputs: { "/m/A.mov": "hevc", "/m/B.mov": "hevc", "/m/C.mov": "hevc", "/m/D.mov": "hevc" } }));
    expect(decisionGroups(answered)[0].choice).toBe("hevc");
    const mixed = buildPlan(input(four, M1_MAX, "hevc", { chosenOutputs: { "/m/A.mov": "hevc" } }));
    expect(decisionGroups(mixed)[0].choice).toBeNull();
  });
  it("the wording: names, reason, and each answer with its total", () => {
    const g = decisionGroups(buildPlan(input(four, M1_MAX, "hevc")))[0];
    const v = groupView(g, M1_MAX, "mac");
    expect(v.title).toBe("4 files have this question.");
    expect(v.names).toBe("A.mov, B.mov and 2 more.");
    expect(v.reason).toMatch(/^They are .+\. Small files \(HEVC\) would make them 12-bit 4:2:2\.$/);
    const hv = gb(g.plans.reduce((n, x) => n + x.decision!.options.find((o) => o.codec === "hevc")!.estimateBytes, 0));
    expect(v.options).toEqual([
      { choice: "hevc", label: "Small files (HEVC) anyway", aside: `About ${hv}.` },
      { choice: "skip", label: "Leave them as they are", aside: "" },
    ]);
  });
  it("a single file and a split group read per file", () => {
    const g = decisionGroups(buildPlan(input(four, M1_MAX, "hevc")))[0];
    const one = splitGroup(g);
    expect(one).toHaveLength(4);
    const v = groupView(one[0], M1_MAX, "win");
    expect(v.title).toBe("A.mov");
    expect(v.names).toBeNull();
    expect(v.reason).toMatch(/^is .+\. Small files \(HEVC\) would make it 12-bit 4:2:2\.$/);
    expect(v.options.map((o) => o.label)).toEqual(["Small files (HEVC) anyway", "Leave it as it is"]);
    expect(v.options[1].aside).toBe("");
  });
  it("no question about 10-bit or 12-bit, wherever HEVC plays, nor where only the hardware falls short: 4:2:2, a frame too large", () => {
    for (const probe of [M1_MAX, M1_MAX_PLAYBACK, { ...M1_MAX, playback: { hevc: { "10bit420": "software" as const } } }]) {
      expect(decisionGroups(buildPlan(input([row("1", "/m/a.mov", hlg), row("2", "/m/b.mov", deep12)], probe, "hevc")))).toEqual([]);
    }
    expect(decisionGroups(buildPlan(input([row("1", "/m/a.mov", tenBit422)], HEVC_420)))).toEqual([]);
    expect(decisionGroups(buildPlan(input([row("1", "/m/a.mov", md({ width: 12288, height: 6480 }))], M1_MAX, "hevc")))).toEqual([]);
  });
});

describe("10-bit files that may stutter here", () => {
  const NO_TEN: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "hardware", "10bit420": "software" } } };
  const view = (probe: ProbeResult, rows: ScanResult[], chosen: "hevc" | "prores" = "hevc", place: "mac" | "win" = "mac") =>
    codecOptionViews({ probe, probeState: "ready", place, byCodec: plansByCodec(input(rows, probe, chosen)), detailsLoading: false, chosen });
  it("names one file, says all, or counts some; nothing is asked and they stay 10-bit", () => {
    expect(view(NO_TEN, [row("1", "/m/IMG_1.MOV", hlg), row("2", "/m/b.mp4")])[0].tenBit).toBe("1 file is 10-bit and may stutter on this computer. It stays 10-bit: IMG_1.MOV. The rest should play smoothly.");
    expect(view(NO_TEN, [row("1", "/m/a.mov", hlg), row("2", "/m/b.mov", hlg)])[0].tenBit).toBe("Your files are 10-bit and may stutter on this computer. They stay 10-bit.");
    const rows = [1, 2, 3].map((i) => row(String(i), `/m/${i}.mov`, hlg)).concat([4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => row(String(i), `/m/${i}.mp4`)));
    expect(view(NO_TEN, rows, "hevc", "win")[0].tenBit).toBe("3 of 12 files are 10-bit and may stutter on this computer. They stay 10-bit. The rest should play smoothly.");
    const p = buildPlan(input(rows, NO_TEN, "hevc"));
    expect(decisionGroups(p)).toEqual([]);
    expect(tenBitStutters(p, NO_TEN).map((x) => x.format)).toEqual(["10bit420", "10bit420", "10bit420"]);
  });
  it("when the other files play smoothly, one line says so and there is no separate playback line", () => {
    const v = view(NO_TEN, [row("1", "/m/a.mov", hlg), row("2", "/m/b.mp4")]);
    expect(v[0].tenBit).toBe("1 file is 10-bit and may stutter on this computer. It stays 10-bit: a.mov. The rest should play smoothly.");
    expect(v[0].playback).toBeNull();
    const rows = [1, 2, 3, 4].map((i) => row(String(i), `/m/${i}.mov`, hlg)).concat([5, 6, 7, 8, 9, 10, 11, 12].map((i) => row(String(i), `/m/${i}.mp4`)));
    const some = view(NO_TEN, rows)[0];
    expect(some.tenBit).toBe("4 of 12 files are 10-bit and may stutter on this computer. They stay 10-bit. The rest should play smoothly.");
    expect(some.playback).toBeNull();
  });
  it("when every file is 10-bit, the Your files line stands alone", () => {
    const v = view(NO_TEN, [row("1", "/m/a.mov", hlg), row("2", "/m/b.mov", hlg)])[0];
    expect(v.tenBit).toBe("Your files are 10-bit and may stutter on this computer. They stay 10-bit.");
    expect(v.playback).toBeNull();
    expect(view(NO_TEN, [row("1", "/m/a.mov", hlg)])[0].playback).toBeNull();
  });
  it("only under a picked HEVC, never under ProRes, and not where 10-bit HEVC plays in hardware or before the test", () => {
    expect(view(NO_TEN, [row("1", "/m/a.mov", hlg)], "prores").map((o) => o.tenBit)).toEqual([null, null]);
    expect(view(M1_MAX_PLAYBACK, [row("1", "/m/a.mov", hlg)])[0].tenBit).toBeNull();
    expect(view(NO_TEN, [row("1", "/m/a.mp4")])[0].tenBit).toBeNull();
    expect(tenBitStutterLine(buildPlan(input([row("1", "/m/a.mov", hlg)], null, "hevc")), null, "mac")).toBeNull();
  });
  it("an older stored test with no playback data says isn't tested, never may stutter", () => {
    expect(view(M1_MAX, [row("1", "/m/a.mov", hlg)])[0].tenBit).toBe("1 file is 10-bit. Whether it plays smoothly here isn't tested: a.mov.");
    const rows = [1, 2, 3, 4].map((i) => row(String(i), `/m/${i}.mov`, hlg)).concat([5, 6, 7, 8, 9, 10, 11, 12].map((i) => row(String(i), `/m/${i}.mp4`)));
    const some = view(M1_MAX, rows)[0];
    expect(some.tenBit).toBe("4 of 12 files are 10-bit. Whether they play smoothly here isn't tested.");
    expect(some.playback).toBe("Playback here not tested.");
    expect(view(M1_MAX, [row("1", "/m/a.mov", hlg), row("2", "/m/b.mov", hlg)])[0].tenBit).toBe("Your files are 10-bit. Whether they play smoothly here isn't tested.");
    for (const o of [some, view(M1_MAX, [row("1", "/m/a.mov", hlg)])[0]]) expect(`${o.tenBit} ${o.playback}`).not.toMatch(/stutter/);
    const p = buildPlan(input(rows, M1_MAX, "hevc"));
    expect(tenBitStutters(p, M1_MAX)).toEqual([]);
    expect(tenBitUntested(p, M1_MAX).length).toBe(4);
  });
  it("files that may stutter and files not tested each get their line", () => {
    // 4:2:0 10-bit decoded in software; 4:2:2 10-bit never played.
    const probe: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "hardware", "10bit420": "software" } } };
    const tenBit422 = md({ format: "HEVC", bitDepth: 10, chroma: "4:2:2" });
    const v = view(probe, [row("1", "/m/a.mov", hlg), row("2", "/m/b.mov", tenBit422), row("3", "/m/c.mp4")])[0];
    expect(v.tenBit).toBe("1 file is 10-bit and may stutter on this computer. It stays 10-bit: a.mov. 1 file is 10-bit. Whether it plays smoothly here isn't tested: b.mov. The rest should play smoothly.");
    expect(v.playback).toBeNull();
  });
});

describe("How HEVC is made: Fast or Smaller, slower", () => {
  // 4K 8-bit, a class where libx265 writes smaller than the Mac hardware.
  const uhd = (durationSec: number) => md({ width: 3840, height: 2160, durationSec });
  const files = [row("1", "/m/a.mp4", uhd(10)), row("2", "/m/b.mp4", uhd(20))];
  const ways = (probe: ProbeResult, rows = files) => hevcWays(input(rows, probe, "hevc"));
  const view = (probe: ProbeResult, mode: "fast" | "smaller" = "fast", place: "mac" | "win" = "mac", rows = files, chosen: "hevc" | "prores" = "hevc") =>
    hevcWaysView({ probe, place, ways: ways(probe, rows), detailsLoading: false, mode: effectiveHevcMode(mode, probe, ways(probe, rows)), chosen });
  it("Fast first and recommended, each with what makes it and its own size", () => {
    const w = ways(M1_MAX);
    const v = view(M1_MAX)!;
    expect(v.label).toBe("How HEVC is made");
    expect(v.chosen).toBe("fast");
    expect(v.ways.map((x) => [x.mode, x.label])).toEqual([["fast", "Fast (recommended)"], ["smaller", "Smaller, slower"]]);
    expect(v.ways[0].line).toBe(`Made by the graphics hardware. Up to about ${gb(totalBytes(w.fast))}.`);
    expect(v.ways[1].line).toBe(`Made in software, which takes several times as long. Up to about ${gb(totalBytes(w.smaller))}.`);
    expect(totalBytes(w.smaller)).toBeLessThan(totalBytes(w.fast));
    expect(v.ways.map((x) => x.software)).toEqual([null, null]);
  });
  it("a PC says graphics card", () => {
    // Quick Sync, whose 4K 8-bit figure is above libx265's (NVIDIA's is below it in every class).
    const pc: ProbeResult = { ...M1_MAX, platform: "win", hardware: { hevc: { encoder: "hevc_qsv", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
    expect(view(pc, "fast", "win")!.ways[0].line).toMatch(/^Made by the graphics card\. Up to about /);
  });
  it("under Fast, how many files the hardware can't make; nothing is asked", () => {
    const rows = [row("1", "/m/a.mp4", uhd(10)), row("2", "/m/b.mov", { ...tenBit422, durationSec: 10 })];
    const v = view(HEVC_420, "fast", "mac", rows)!;
    expect(v.ways[0].software).toBe("1 of 2 files is made in software, which is slower.");
    expect(v.ways[1].software).toBeNull();
    expect(decisionGroups(ways(HEVC_420, rows).fast)).toEqual([]);
  });
  it("the remembered Smaller, slower is used while it is offered", () => {
    expect(view(M1_MAX, "smaller")!.chosen).toBe("smaller");
    expect(effectiveHevcMode("smaller", M1_MAX, ways(M1_MAX))).toBe("smaller");
    expect(effectiveHevcMode("fast", M1_MAX, ways(M1_MAX))).toBe("fast");
  });
  it("hidden, and Fast used, when Smaller isn't smaller or no size is known", () => {
    const unknown = [row("1", "/m/a.mp4", md({ durationSec: 0 }))];
    expect(smallerSaves(ways(M1_MAX, unknown))).toBe(false);
    expect(view(M1_MAX, "smaller", "mac", unknown)).toBeNull();
    expect(effectiveHevcMode("smaller", M1_MAX, ways(M1_MAX, unknown))).toBe("fast");
    // A machine whose hardware already writes as small as libx265 (AMF is untested, so it is software either way).
    const amf: ProbeResult = { ...M1_MAX, platform: "win", hardware: { hevc: { encoder: "hevc_amf", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
    expect(smallerSaves(ways(amf))).toBe(false);
    expect(view(amf, "smaller", "win")).toBeNull();
  });
  it("no hardware HEVC at all: no group, and the HEVC option says it is made in software", () => {
    expect(view(PC_NONE, "smaller", "win")).toBeNull();
    expect(effectiveHevcMode("smaller", PC_NONE, ways(PC_NONE))).toBe("fast");
    const o = codecOptionViews({ probe: PC_NONE, probeState: "ready", place: "win", byCodec: plansByCodec(input(files, PC_NONE)), detailsLoading: false, chosen: "hevc" });
    expect(o[0].software).toBe("Made in software on this computer, which is slower.");
  });
  it("only while HEVC is picked, and only once tested", () => {
    expect(view(M1_MAX, "fast", "mac", files, "prores")).toBeNull();
    expect(hevcWaysView({ probe: null, place: "mac", ways: ways(M1_MAX), detailsLoading: false, mode: "fast", chosen: "hevc" })).toBeNull();
  });
  it("while the group shows, the size and the software line are in the Fast and Smaller rows only, not on the HEVC option", () => {
    const rows = [row("1", "/m/a.mp4", uhd(10)), row("2", "/m/b.mov", { ...tenBit422, durationSec: 10 })];
    const w = ways(HEVC_420, rows);
    const o = codecOptionViews({ probe: HEVC_420, probeState: "ready", place: "mac", byCodec: { prores: plansByCodec(input(rows, HEVC_420)).prores, hevc: w.smaller }, detailsLoading: false, chosen: "hevc", hevcWaysShown: true });
    expect(o[0].size).toBeNull();
    expect(o[0].software).toBeNull();
    expect(o[1].size).toMatch(/^Up to about /);
    // Without the group the HEVC option keeps its size.
    const plain = codecOptionViews({ probe: HEVC_420, probeState: "ready", place: "mac", byCodec: { prores: plansByCodec(input(rows, HEVC_420)).prores, hevc: w.fast }, detailsLoading: false, chosen: "hevc" });
    expect(plain[0].size).toBe(`Up to about ${gb(totalBytes(w.fast))}.`);
  });
  it("Smaller, slower picked but not offered for these files: one line under HEVC says so", () => {
    expect(SMALLER_GONE_LINE).toBe("Smaller, slower isn't offered for these files; it wouldn't save space here.");
    const unknown = [row("1", "/m/a.mp4", md({ durationSec: 0 }))];
    expect(smallerDropped("smaller", M1_MAX, ways(M1_MAX, unknown), "hevc")).toBe(true);
    // Not when Fast was the pick, while the group shows, under ProRes, or with no hardware HEVC.
    expect(smallerDropped("fast", M1_MAX, ways(M1_MAX, unknown), "hevc")).toBe(false);
    expect(smallerDropped(undefined, M1_MAX, ways(M1_MAX, unknown), "hevc")).toBe(false);
    expect(smallerDropped("smaller", M1_MAX, ways(M1_MAX), "hevc")).toBe(false);
    expect(smallerDropped("smaller", M1_MAX, ways(M1_MAX, unknown), "prores")).toBe(false);
    expect(smallerDropped("smaller", PC_NONE, ways(PC_NONE), "hevc")).toBe(false);
    const opts = (dropped: boolean, chosen: "hevc" | "prores" = "hevc") =>
      codecOptionViews({ probe: M1_MAX, probeState: "ready", place: "mac", byCodec: plansByCodec(input(unknown, M1_MAX)), detailsLoading: false, chosen, smallerDropped: dropped });
    expect(opts(true).map((o) => o.smallerGone)).toEqual([SMALLER_GONE_LINE, null]);
    expect(opts(false).map((o) => o.smallerGone)).toEqual([null, null]);
    expect(opts(true, "prores").map((o) => o.smallerGone)).toEqual([null, null]);
  });
});

describe("seven files made on a Windows computer with NVIDIA hardware", () => {
  // That computer's stored test: hevc_nvenc, 8-bit and 10-bit 4:2:0, both played back in hardware.
  const NVENC: ProbeResult = {
    platform: "win", machine: "Intel Core i7",
    hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 4320 } },
    software: { prores: "prores_ks" },
    playback: { hevc: { "8bit420": "hardware", "10bit420": "hardware" } },
  };
  const hlgPhone = { format: "HEVC", transfer: "HLG", primaries: "BT.2020", matrix: "BT.2020 non-constant" } as const;
  const rr = (over: Partial<MediaDetails>) => md({ transfer: "HLG", primaries: "BT.2020", matrix: "BT.2020 non-constant", ...over });
  // Each source as FFprobe reads it on that computer: size, rates, length and audio tracks.
  const sevenFiles = [
    row("1", "/m/IMG_3113 VFR.mp4", md({ ...hlgPhone, width: 2160, height: 3840, frameRate: 18.053, frameRateMin: 8, frameRateMax: 24, streamFrameRate: 24, durationSec: 6.918, audioTracks: 1 })),
    row("2", "/m/HEVC HDR iPhone video IMG_2079.MOV", md({ ...hlgPhone, width: 3840, height: 2160, bitDepth: 10, frameRate: 23.997, frameRateMin: 23.08, frameRateMax: 24, streamFrameRate: 24, durationSec: 26.92, audioTracks: 2 })),
    row("3", "/m/RR/RR - Img 1127.mp4", md({ frameRate: 28.546, frameRateMax: 30, streamFrameRate: 120, durationSec: 6.876, audioTracks: 1 })),
    row("4", "/m/RR/RR - Img 1163.mp4", rr({ frameRate: 25.698, frameRateMin: 24, frameRateMax: 30, streamFrameRate: 24.083, durationSec: 38.127, audioTracks: 1 })),
    row("5", "/m/RR/RR - Img 1441.mp4", rr({ frameRate: 29.985, frameRateMin: 29.98, frameRateMax: 29.99, streamFrameRate: 29.97, durationSec: 32.317, audioTracks: 0 })),
    row("6", "/m/RR/RR - Img 1447 (1).mp4", rr({ frameRate: 29.992, frameRateMin: 29.99, frameRateMax: 30, streamFrameRate: 30, durationSec: 5.805, audioTracks: 1 })),
    row("7", "/m/RR/RR - Gx012658.mp4", md({ width: 2704, height: 1520, frameRate: 29.939, frameRateMin: 18.39, frameRateMax: 30, streamFrameRate: 30, durationSec: 29.44, audioTracks: 1 })),
  ];
  // The seven files that computer made, in bytes: 52.7 MB (in MiB) Fast, 75.3 MB Smaller, slower.
  const MADE_FAST = 20201276 + 3256809 + 11539746 + 3555118 + 5473913 + 8099690 + 3128906;
  const MADE_SMALLER = 33675369 + 4348276 + 13666035 + 8409879 + 4647671 + 8723481 + 5460928;
  const ways = () => hevcWays(input(sevenFiles, NVENC, "hevc"));
  it("are planned at the rates that computer made them, Fast in hardware and Smaller, slower in software", () => {
    const w = ways();
    expect(w.fast.map((p) => p.rate && p.rate.label)).toEqual(["24", "24", "30", "30", "30", "30", "30"]);
    expect(w.fast.every((p) => !p.skip && p.codec === "hevc")).toBe(true);
    expect(w.smaller.every((p) => !p.skip)).toBe(true);
  });
  it("Fast's estimate is at or above the files that computer made, and within 1.6 times of them", () => {
    const fast = totalBytes(ways().fast);
    expect(fast).toBeGreaterThanOrEqual(MADE_FAST);
    expect(fast).toBeLessThanOrEqual(MADE_FAST * 1.6);
  });
  it("Smaller, slower's estimate is at or above the files that computer made", () => {
    expect(totalBytes(ways().smaller)).toBeGreaterThanOrEqual(MADE_SMALLER);
  });
  it("Smaller, slower isn't offered: its estimate is not smaller", () => {
    const w = ways();
    expect(totalBytes(w.smaller)).toBeGreaterThanOrEqual(totalBytes(w.fast));
    expect(smallerSaves(w)).toBe(false);
    expect(hevcWaysView({ probe: NVENC, place: "win", ways: w, detailsLoading: false, mode: "smaller", chosen: "hevc" })).toBeNull();
    expect(effectiveHevcMode("smaller", NVENC, w)).toBe("fast");
  });
});

describe("the codec of a run follows the setting", () => {
  it("a pick saved as the setting is read back, so a later change in Settings wins", () => {
    expect(runCodec("prores", { codec: "hevc", codecPicked: true }, M1_MAX, true)).toBe("hevc");
  });
  it("without a way to save, the pick made on Fix counts", () => {
    expect(runCodec("prores", { codec: "hevc", codecPicked: true }, M1_MAX, false)).toBe("prores");
  });
});

describe("Settings offers Fast and Smaller, slower only where Fix can", () => {
  const nvenc: ProbeResult = { ...M1_MAX, platform: "win", hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
  it("on the Mac's hardware HEVC, software is smaller in some class: offered", () => {
    expect(smallerEverOffered(M1_MAX)).toBe(true);
  });
  it("on an NVIDIA card software is larger in every class: not offered", () => {
    expect(smallerEverOffered(nvenc)).toBe(false);
  });
  it("untested: not offered", () => {
    expect(smallerEverOffered(null)).toBe(false);
  });
});

describe("How HEVC is made holds its place while the files are sized", () => {
  const files = [row("1", "/m/a.mp4", md({ width: 3840, height: 2160, durationSec: 10 }))];
  const w = hevcWays(input(files, M1_MAX, "hevc"));
  it("pending while sizing where Smaller, slower can be offered", () => {
    const v = hevcWaysView({ probe: M1_MAX, place: "mac", ways: w, detailsLoading: true, mode: "fast", chosen: "hevc" })!;
    expect(v.pending).toBe(true);
    expect(v.ways.map((x) => x.mode)).toEqual(["fast", "smaller"]);
  });
  it("nothing held where it can't be (an NVIDIA card)", () => {
    const nvenc: ProbeResult = { ...M1_MAX, platform: "win", hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
    expect(hevcWaysView({ probe: nvenc, place: "win", ways: hevcWays(input(files, nvenc, "hevc")), detailsLoading: true, mode: "fast", chosen: "hevc" })).toBeNull();
  });
});
