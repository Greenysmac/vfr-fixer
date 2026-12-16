import { describe, it, expect } from "vitest";
import { buildPlan, collisions, uniqueOutputs, isScreenRecording, estimateBytes, outputRoots, outputDirs, isUnwritableRoot, mirrorRoot, choiceKey, pruneChoices, ConformSettings, needsChoice, missingSources, MISSING_LINE } from "./plan";
import type { ProbeResult, PictureFormat } from "./encode";
import { ffmpegArgs, encoderFor } from "./encode";
import { outputContainer } from "./container";
import { M1_MAX, M1_MAX_PLAYBACK } from "./fixtures";
import { commonDir, relativeDir, onSystemDrive, join } from "./paths";
import { duplicatePath, backupPath, projectMode, isConformedCopy, hasCopyName } from "./project";
import { verifyOutput } from "./verify";
import { parseProgress, fractionDone } from "./progress";
import { buildWarnings, WARNING_GROUPS, canStart, needByDrive, driveName, cutMiddle, LOSS_ID } from "./warnings";
import { rateByLabel } from "./rates";
import type { MediaDetails, ScanResult } from "../types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0",
  primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", hdrFormat: null,
  frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (id: string, path: string, media: MediaDetails = md(), name = path.split("/").pop()!): ScanResult => ({
  id, name, binPath: "P/Footage", mediaKind: "movie", frameRate: String(media.frameRate), reason: "", tagged: true,
  selected: true, projectId: "/p/P.prproj", path, media,
});
const settings = (over: Partial<ConformSettings> = {}): ConformSettings => ({
  codec: "prores", destination: "/Volumes/Media/CFR", layout: "flat", includeInUse: false, ...over,
});
/** 16-bit 4:2:2: more than HEVC holds (libx265 stops at 12-bit), the one thing still asked about. */
const deep16 = md({ format: "ProRes", width: 3840, height: 2160, bitDepth: 16, chroma: "4:2:2", frameRate: 24, frameRateMin: 23, frameRateMax: 24, durationSec: 20 });
/** 12-bit 4:2:2: libx265 keeps it, so nothing is asked. */
const deep12 = md({ format: "ProRes", width: 3840, height: 2160, bitDepth: 12, chroma: "4:2:2", frameRate: 24, frameRateMin: 23, frameRateMax: 24, durationSec: 20 });
const hlg = md({ format: "HEVC", width: 3840, height: 2160, bitDepth: 10, primaries: "BT.2020", transfer: "HLG", matrix: "BT.2020 non-constant", frameRate: 24, frameRateMin: 23.077, frameRateMax: 24, durationSec: 26.92 });

describe("the conform plan", () => {
  it("one entry per media file, with every clip that uses it", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/a.mp4"), row("3", "/m/b.mp4")], usage: [], settings: settings(), probe: M1_MAX });
    expect(p).toHaveLength(2);
    expect(p[0].clipIds).toEqual(["1", "2"]);
    expect(p[0].output).toBe("/Volumes/Media/CFR/a CFR 30.mov");
  });
  it("leaves clips in sequences alone unless the user says yes", () => {
    const usage = [{ nodeId: "1", trackItems: 3, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false }];
    const off = buildPlan({ results: [row("1", "/m/a.mp4")], usage, settings: settings(), probe: M1_MAX });
    expect(off[0].inUse).toBe(true);
    expect(off[0].skip).toMatch(/already used in a sequence/);
    const on = buildPlan({ results: [row("1", "/m/a.mp4")], usage, settings: settings({ includeInUse: true }), probe: M1_MAX });
    expect(on[0].skip).toBeNull();
  });
  it("screen recordings take the hardware path like any other file (H6)", () => {
    const p = buildPlan({ results: [row("1", "/m/Screen Recording 2024-09-06 at 9.08.19 AM.mov")], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX });
    expect(p[0].screenRecording).toBe(true);
    expect(p[0].speed).toBe("hardware");
    expect(p[0].codec).toBe("hevc");
    expect(p[0].decision).toBeNull();
  });
  it("a 10-bit HLG clip under HEVC is made as 10-bit HEVC whatever this machine plays, and nothing is asked", () => {
    for (const probe of [M1_MAX_PLAYBACK, M1_MAX, { ...M1_MAX, playback: { hevc: { "10bit420": "software" as const } } }]) {
      const p = buildPlan({ results: [row("1", "/m/IMG_2079.MOV", hlg)], usage: [], settings: settings({ codec: "hevc" }), probe });
      expect(p[0].decision).toBeNull();
      expect([p[0].codec, p[0].speed, p[0].format]).toEqual(["hevc", "hardware", "10bit420"]);
      expect(needsChoice(p[0])).toBe(false);
    }
    // A 12-bit file goes to libx265 at 12-bit, still without a question.
    const deep = buildPlan({ results: [row("1", "/m/A001.mov", deep12)], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX_PLAYBACK });
    expect([deep[0].decision, deep[0].speed, deep[0].format]).toEqual([null, "software", "12bit422"]);
    const pr = buildPlan({ results: [row("1", "/m/IMG_2079.MOV", hlg)], usage: [], settings: settings({ codec: "prores" }), probe: M1_MAX });
    expect(pr[0].decision).toBeNull();
  });
  it("the user's answer settles the decision, which stays for the screen with the answer", () => {
    const p = buildPlan({ results: [row("1", "/m/A001.mov", deep16)], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs: { "/m/A001.mov": "hevc" } });
    expect(p[0].decision).not.toBeNull();
    expect(p[0].choice).toBe("hevc");
    expect(needsChoice(p[0])).toBe(false);
    expect(p[0].codec).toBe("hevc");
    expect(p[0].speed).toBe("software");
    expect(p[0].format).toBe("12bit422");
  });
  const outs = (paths: string[], over: Partial<ConformSettings>) =>
    buildPlan({ results: paths.map((x, i) => row(String(i), x)), usage: [], settings: settings(over), probe: M1_MAX }).map((x) => x.output);
  it("mirror: one CFR folder next to the highest shared folder, subfolders mirrored inside", () => {
    expect(outs(["/Volumes/T/Shoot/Day 1/a.mp4", "/Volumes/T/Shoot/Day 2/b.mp4"], { layout: "mirror" })).toEqual([
      "/Volumes/T/Shoot CFR/Day 1/a CFR 30.mov",
      "/Volumes/T/Shoot CFR/Day 2/b CFR 30.mov",
    ]);
  });
  it("mirror: files from one folder share one CFR folder beside it", () => {
    expect(outs(["/Users/j/_Media/VFR files RR/a.mp4", "/Users/j/_Media/VFR files RR/b.mp4"], { layout: "mirror", homeDir: "/Users/j" })).toEqual([
      "/Users/j/_Media/VFR files RR CFR/a CFR 30.mov",
      "/Users/j/_Media/VFR files RR CFR/b CFR 30.mov",
    ]);
  });
  it("mirror: a drive's top or the home folder can't be written beside, so each file goes in a CFR conform folder next to it", () => {
    expect(outs(["/Volumes/Card/Day 1/clip.mp4", "/Volumes/Card/Day 2/clip.mp4"], { layout: "mirror", destination: "" })).toEqual([
      "/Volumes/Card/Day 1/CFR conform/clip CFR 30.mov",
      "/Volumes/Card/Day 2/CFR conform/clip CFR 30.mov",
    ]);
    expect(outs(["/Users/j/Pictures/a.mov", "/Users/j/_Media/b.mp4"], { layout: "mirror", destination: "", homeDir: "/Users/j" })).toEqual([
      "/Users/j/Pictures/CFR conform/a CFR 30.mov",
      "/Users/j/_Media/CFR conform/b CFR 30.mov",
    ]);
  });
  it("mirror: the roots a normal user can't write are all caught", () => {
    for (const root of ["/", "/Users", "/Volumes", "/Users/j", "/Volumes/Card", "C:\\", "C:", "C:\\Users", "C:\\Users\\j", "\\\\srv\\share"]) expect(isUnwritableRoot(root)).toBe(true);
    for (const root of ["/Users/j/Movies", "/Volumes/Card/Shoot", "D:\\Shoot", "/Media", "\\\\srv\\share\\Footage"]) expect(isUnwritableRoot(root)).toBe(false);
    expect(mirrorRoot("/Volumes/Card/Shoot")).toBe("/Volumes/Card/Shoot CFR");
    expect(mirrorRoot("/Users")).toBeNull();
  });
  it("mirror: two sources straight under / or /Users never get a folder there", () => {
    expect(outs(["/a.mp4", "/b.mp4"], { layout: "mirror", destination: "" })).toEqual(["/CFR conform/a CFR 30.mov", "/CFR conform/b CFR 30.mov"]);
    expect(outs(["/Users/a.mp4"], { layout: "mirror", destination: "" })).toEqual(["/Users/CFR conform/a CFR 30.mov"]);
  });
  it("mirror: the user's chosen folder is the fallback when there is one", () => {
    expect(outs(["/Volumes/Card/Day 1/clip.mp4", "/Volumes/Card/Day 2/clip.mp4"], { layout: "mirror", destination: "/Volumes/Media/CFR" })).toEqual([
      "/Volumes/Media/CFR/clip CFR 30.mov",
      "/Volumes/Media/CFR/clip CFR 30.mov",
    ]);
    expect(outputRoots(["/Volumes/Card/Day 1/clip.mp4", "/Volumes/Card/Day 2/clip.mp4"], { layout: "mirror", destination: "/Volumes/Media/CFR" })).toEqual(["/Volumes/Media/CFR"]);
    expect(outputRoots(["/Volumes/Card/Day 1/clip.mp4", "/Volumes/Card/Day 2/clip.mp4"], { layout: "mirror", destination: "" })).toEqual(["/Volumes/Card/Day 1/CFR conform", "/Volumes/Card/Day 2/CFR conform"]);
  });
  it("mirror: each drive gets its own", () => {
    expect(outs(["/Volumes/A/x/a.mp4", "/Users/j/Movies/b.mp4"], { layout: "mirror", homeDir: "/Users/j" })).toEqual([
      "/Volumes/A/x CFR/a CFR 30.mov",
      "/Users/j/Movies CFR/b CFR 30.mov",
    ]);
    expect(outputRoots(["/Volumes/A/x/a.mp4", "/Users/j/Movies/b.mp4"], { layout: "mirror", destination: "", homeDir: "/Users/j" })).toEqual(["/Volumes/A/x CFR", "/Users/j/Movies CFR"]);
  });
  it("beside: one CFR conform folder in each source folder", () => {
    expect(outs(["/m/Day 1/a.mp4", "/m/Day 1/b.mp4", "/m/Day 2/c.mp4"], { layout: "beside" })).toEqual([
      "/m/Day 1/CFR conform/a CFR 30.mov",
      "/m/Day 1/CFR conform/b CFR 30.mov",
      "/m/Day 2/CFR conform/c CFR 30.mov",
    ]);
  });
  it("Windows paths mirror too", () => {
    expect(outs(["D:\\Shoot\\Day 1\\a.mp4", "D:\\Shoot\\Day 2\\b.mp4"], { layout: "mirror" })).toEqual([
      "D:\\Shoot CFR\\Day 1\\a CFR 30.mov",
      "D:\\Shoot CFR\\Day 2\\b CFR 30.mov",
    ]);
  });
  it("flat layout finds the collision, and uniqueOutputs names around it and around existing files", () => {
    const p = buildPlan({ results: [row("1", "/Volumes/Card/Day 1/clip.mp4"), row("2", "/Volumes/Card/Day 2/clip.mp4")], usage: [], settings: settings(), probe: M1_MAX });
    expect(collisions(p)).toHaveLength(1);
    const u = uniqueOutputs(p, (f) => f === "/Volumes/Media/CFR/clip CFR 30.mov");
    expect(u.map((x) => x.output)).toEqual(["/Volumes/Media/CFR/clip CFR 30 (2).mov", "/Volumes/Media/CFR/clip CFR 30 (3).mov"]);
  });
  it("a file with no clear rate waits for the user's rate", () => {
    const odd = md({ frameRate: 18.2, frameRateMax: 33.3 });
    const p = buildPlan({ results: [row("1", "/m/a.mp4", odd)], usage: [], settings: settings(), probe: M1_MAX });
    expect(p[0].rate).toBeNull();
    const q = buildPlan({ results: [row("1", "/m/a.mp4", odd)], usage: [], settings: settings(), probe: M1_MAX, chosenRates: { "/m/a.mp4": { ...rateByLabel("30")!, from: "user" } } });
    expect(q[0].rate!.label).toBe("30");
  });
});

describe("loss lines for the codec actually used", () => {
  const src444 = md({ chroma: "4:4:4", bitDepth: 8 });
  const sw = (over: Partial<ConformSettings> = {}) => buildPlan({ results: [row("1", "/m/a.mp4", src444)], usage: [], settings: settings({ codec: "hevc", ...over }), probe: M1_MAX, chosenOutputs: { "/m/a.mp4": "hevc" } });
  it("a 4:4:4 source in HEVC plans 10-bit 4:2:2 and warns about it in the loss line", () => {
    const p = sw();
    expect(p[0].format).toBe("10bit422");
    const w = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", noFolder: false, conformedCopy: false, turnedOff: [] });
    const loss = w.find((x) => x.id.indexOf("loss:") === 0)!;
    expect(loss.lead).toBe("Quality lost in encoding.");
    expect(loss.text).toBe(`1 file: 4:4:4 becomes 10-bit 4:2:2 in HEVC: ${p[0].name}.`);
  });
  it("verification accepts the planned 10-bit 4:2:2 output", () => {
    const p = sw()[0];
    const out = md({ frameRateMode: "CFR", frameRate: 30, frameRateMin: null, frameRateMax: null, durationSec: 6.876, bitDepth: 10, chroma: "4:2:2" });
    expect(verifyOutput({ source: p.details, output: out, rate: p.rate!, format: p.format })).toEqual([]);
  });
  it("a file that loses nothing gets no loss line", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX });
    const w = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", noFolder: false, conformedCopy: false, turnedOff: [] });
    expect(w.some((x) => x.id.indexOf("loss:") === 0)).toBe(false);
  });
  it("a 4:4:4 source keeps its warning before ProRes 422 too (H10)", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4", src444)], usage: [], settings: settings({ codec: "prores" }), probe: M1_MAX });
    expect(p[0].decision).toBeNull();
    const w = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate" });
    expect(w.find((x) => x.id === "loss:run")!.text).toBe(`1 file: 4:4:4 becomes 10-bit 4:2:2 in ProRes 422: ${p[0].name}.`);
  });
  it("a 4:4:4 file in HEVC gets no per-file question, as ProRes 422 keeps no more (the codec choice says it once)", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4", src444)], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX });
    expect(p[0].decision).toBeNull();
    const ten = buildPlan({ results: [row("1", "/m/a.mp4", md({ chroma: "4:4:4", bitDepth: 10 }))], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX });
    expect(ten[0].decision).toBeNull();
  });
  it("uniqueOutputs picks new names once the earlier files are on disk", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings(), probe: M1_MAX });
    const first = uniqueOutputs(p, () => false)[0].output;
    const again = uniqueOutputs(p, (f) => f === first)[0].output;
    expect(again).toBe(first.replace(/\.mov$/, " (2).mov"));
  });
});

describe("estimates", () => {
  it("ProRes 422 for 7 s of 2160 x 3840 at 24 is about the measured 409 MB", () => {
    const b = estimateBytes("prores", md({ width: 2160, height: 3840, durationSec: 7, audioTracks: 0 }), 24, false);
    expect(b / 1e6).toBeGreaterThan(380);
    expect(b / 1e6).toBeLessThan(440);
  });
});

describe("screen recordings", () => {
  it("by name and by recorder", () => {
    expect(isScreenRecording("Screen Recording 2024-09-06 at 9.08.19 AM.mov")).toBe(true);
    expect(isScreenRecording("talk.mp4", md({ encodedApplication: "OBS Studio 30.1" }))).toBe(true);
    expect(isScreenRecording("IMG_2079.MOV", md({ encodedLibrary: "Apple QuickTime" }))).toBe(false);
  });
});

describe("paths", () => {
  it("common folder and relative folders, Mac and Windows", () => {
    expect(commonDir(["/Volumes/Card/Day 1/a.mp4", "/Volumes/Card/Day 2/b.mp4"])).toBe("/Volumes/Card");
    expect(relativeDir("/Volumes/Card", "/Volumes/Card/Day 1/a.mp4")).toBe("Day 1");
    expect(commonDir(["C:\\Footage\\a.mp4", "D:\\Footage\\b.mp4"])).toBe("");
    expect(relativeDir("", "D:\\Footage\\b.mp4")).toBe("D\\Footage");
    expect(join("C:\\Media", "Day 1", "a.mov")).toBe("C:\\Media\\Day 1\\a.mov");
  });
  it("a Windows network share keeps its double-backslash root", () => {
    const a = "\\\\srv\\share\\Footage\\Day 1\\a.mp4";
    const b = "\\\\srv\\share\\Footage\\Day 2\\b.mp4";
    expect(commonDir([a, b])).toBe("\\\\srv\\share\\Footage");
    expect(relativeDir("\\\\srv\\share\\Footage", a)).toBe("Day 1");
    expect(commonDir([a, "\\\\other\\share\\Footage\\c.mp4"])).toBe("");
    expect(relativeDir("", a)).toBe("srv\\share\\Footage\\Day 1");
    expect(commonDir(["//srv/share/Footage/a.mp4", "//srv/share/Footage/x/b.mp4"])).toBe("//srv/share/Footage");
  });
  it("a folder name that only starts like the root is not inside it", () => {
    expect(relativeDir("/Volumes/Card/Day", "/Volumes/Card/Day 2/a.mp4")).toBe("Volumes/Card/Day 2");
  });
  it("mirror layout on a share stays on the share", () => {
    const a = "\\\\srv\\share\\Footage\\Day 1\\a.mp4";
    const b = "\\\\srv\\share\\Footage\\Day 2\\b.mp4";
    const dirOf = outputDirs([a, b], { layout: "mirror", destination: "" });
    expect(dirOf(a)).toBe("\\\\srv\\share\\Footage CFR\\Day 1");
    expect(dirOf(b)).toBe("\\\\srv\\share\\Footage CFR\\Day 2");
    expect(outputRoots([a, b], { layout: "mirror", destination: "" })).toEqual(["\\\\srv\\share\\Footage CFR"]);
    expect(onSystemDrive(a)).toBe(false);
  });
  it("start-up drive", () => {
    expect(onSystemDrive("/Users/editor/Documents/x")).toBe(true);
    expect(onSystemDrive("/Volumes/Media/x")).toBe(false);
    expect(onSystemDrive("C:\\Users\\editor")).toBe(true);
    expect(onSystemDrive("E:\\Media")).toBe(false);
  });
});

describe("project names and mode", () => {
  it("the developer's names, never over an existing file", () => {
    expect(duplicatePath("/p/Show.prproj")).toBe("/p/Show_linked to CFR media.prproj");
    expect(backupPath("/p/Show.prproj", (f) => f === "/p/Show_link to original VFR.prproj")).toBe("/p/Show_link to original VFR 2.prproj");
  });
  it("new footage relinks in place; clips in use go to the duplicate unless the preference says otherwise", () => {
    expect(projectMode(false)).toBe("duplicate");
    expect(projectMode(true)).toBe("in-place");
  });
  it("a project named ..._linked to CFR media with its record of relinks beside it relinks in place whatever the preference says", () => {
    const recorded = (f: string) => / VFR Fixer relinks\.json$/.test(f);
    expect(hasCopyName("/p/Show_linked to CFR media.prproj")).toBe(true);
    expect(hasCopyName("/p/Show.prproj")).toBe(false);
    expect(hasCopyName("/p/Show_linked to CFR media 2.prproj")).toBe(true);
    expect(hasCopyName("/p/Show_linked to CFR media 12.prproj")).toBe(true);
    expect(hasCopyName("/p/Show_linked to CFR media x.prproj")).toBe(false);
    expect(hasCopyName("/p/Show 2.prproj")).toBe(false);
    expect(isConformedCopy("/p/Show_linked to CFR media.prproj", recorded)).toBe(true);
    expect(isConformedCopy("/p/Show.prproj", recorded)).toBe(false);
    expect(projectMode(false, "/p/Show_linked to CFR media 3.prproj", recorded)).toBe("in-place");
    expect(isConformedCopy(duplicatePath("/p/Show.prproj", (f) => f === "/p/Show_linked to CFR media.prproj"), recorded)).toBe(true);
    expect(projectMode(false, "/p/Show.prproj", recorded)).toBe("duplicate");
  });
  it("a copy left without a relink (its Save As went through, the relink never ran) is not taken for a finished CFR copy", () => {
    const files = new Set(["/p/Show_linked to CFR media 3.prproj"]);
    const exists = (f: string) => files.has(f);
    expect(isConformedCopy("/p/Show_linked to CFR media 3.prproj", exists)).toBe(false);
    expect(projectMode(false, "/p/Show_linked to CFR media 3.prproj", exists)).toBe("duplicate");
    files.add("/p/Show_linked to CFR media 3 VFR Fixer relinks.json");
    expect(isConformedCopy("/p/Show_linked to CFR media 3.prproj", exists)).toBe(true);
    expect(projectMode(false, "/p/Show_linked to CFR media 3.prproj", exists)).toBe("in-place");
  });
  it("a project with a record but not the copy's name is not a conformed copy", () => {
    expect(isConformedCopy("/p/Show.prproj", () => true)).toBe(false);
  });
});

describe("checking the output", () => {
  const rate = { ...rateByLabel("30")!, from: "maximum" as const };
  const good = md({ frameRateMode: "CFR", frameRate: 30, frameRateMin: null, frameRateMax: null, durationSec: 6.9, bitDepth: 10, chroma: "4:2:2" });
  it("passes a good ProRes conform of RR Img 1127 (6876 to 6900 ms)", () => {
    expect(verifyOutput({ source: md(), output: good, rate, format: "10bit422" })).toEqual([]);
  });
  it("catches the silent 8-bit downconvert", () => {
    expect(verifyOutput({ source: md(), output: { ...good, bitDepth: 8, chroma: "4:2:0" }, rate, format: "10bit422" })[0]).toMatch(/8-bit 4:2:0, not 10-bit 4:2:2/);
  });
  it("catches still-VFR, wrong rate, wrong length, lost HLG", () => {
    const bad = verifyOutput({ source: hlg, output: { ...good, frameRateMode: "VFR", frameRate: 29.97, durationSec: 20, transfer: "BT.709" }, rate, format: "10bit422" });
    expect(bad).toHaveLength(4);
  });
});

describe("FFmpeg progress", () => {
  it("reads out_time_us and the end", () => {
    let p = parseProgress("frame=60\nout_time_us=2000000\nspeed=4.1x\nprogress=continue\n");
    expect(fractionDone(p, 8)).toBeCloseTo(0.25);
    p = parseProgress("progress=end\n", p);
    expect(fractionDone(p, 8)).toBe(1);
  });
  it("reads a line cut between two chunks whole, so the time never jumps back to a cut-off number", () => {
    let p = parseProgress("frame=200\nout_time_us=79");
    expect(fractionDone(p, 1)).toBe(0);
    p = parseProgress("00000\nprogress=continue\nout_time_us=9", p);
    expect(p.outTimeSec).toBeCloseTo(7.9);
    p = parseProgress("900000\n", p);
    expect(p.outTimeSec).toBeCloseTo(9.9);
  });
});

describe("warnings", () => {
  const warn = (plans: any[], over = {}) => buildWarnings({ plans, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", ...over });
  it("no HLG to 8-bit caution any more: nothing is made 8-bit from 10-bit", () => {
    for (const probe of [M1_MAX, M1_MAX_PLAYBACK]) {
      const p = buildPlan({ results: [row("1", "/m/x.mp4", hlg)], usage: [], settings: settings({ codec: "hevc" }), probe });
      expect(p[0].format).toBe("10bit420");
      expect(warn(p).map((x) => x.id)).not.toContain("hlg-8bit");
    }
  });
  it("no loss caution when ProRes 422 takes a 10-bit 4:2:0 clip up to 4:2:2", () => {
    const p = buildPlan({ results: [row("1", "/m/IMG_2079.MOV", hlg)], usage: [], settings: settings(), probe: M1_MAX });
    expect(warn(p).some((x) => x.id.indexOf("loss:") === 0)).toBe(false);
  });
  it("plenty of room: only the two-projects line, no size line", () => {
    const p = buildPlan({ results: [row("1", "/Volumes/T/m/a.mp4")], usage: [], settings: settings({ layout: "mirror" }), probe: M1_MAX });
    const w = warn(p, { space: [{ drive: "/Volumes/T", needBytes: 1e9, freeBytes: 1e12 }] });
    expect(w.map((x) => x.id)).toEqual(["project"]);
    expect(w[0].lead).toBe("Two projects.");
    expect(w[0].text).toMatch(/Premiere switches to the copy/);
    expect(warn(p, { mode: "in-place" })[0].text).toMatch(/a backup keeps the original files/);
  });
  it("ProRes on the start-up drive gets the media-drive caution", () => {
    const p = buildPlan({ results: [row("1", "/Users/j/m/a.mp4")], usage: [], settings: settings({ layout: "mirror" }), probe: M1_MAX });
    expect(warn(p).map((x) => x.id)).toContain("drive");
  });
  it("tight space cautions, no room stops, per drive by name", () => {
    const p = buildPlan({ results: [row("1", "/Volumes/T/m/a.mp4", hlg)], usage: [], settings: settings({ layout: "mirror" }), probe: M1_MAX });
    const tight = warn(p, { space: [{ drive: "/Volumes/Media", needBytes: 6e9, freeBytes: 10e9 }] });
    expect(tight[0].id).toBe("tight:/Volumes/Media");
    expect(tight[0].text).toBe("About 6.0 GB of new media leaves 4.0 GB free on Media.");
    const full = warn(p, { space: [{ drive: "/Volumes/Media", needBytes: 35e9, freeBytes: 13e9 }] });
    expect(full[0].lead).toBe("Not enough room.");
    expect(canStart(full)).toBe(false);
  });
  it("the flat layout with no folder chosen stops", () => {
    expect(canStart(warn([], { noFolder: true }))).toBe(false);
  });
  it("cautions on clips in use, speed changes and After Effects; a proxy adds none", () => {
    const usage = [{ nodeId: "1", trackItems: 2, speedChanged: true, inMulticam: false, inMerged: false, hasProxy: true }];
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage, settings: settings({ includeInUse: true }), probe: M1_MAX });
    const ids = warn(p, { afterEffectsComps: 2 }).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(["in-use", "speed", "after-effects", "project"]));
    expect(ids).not.toContain("proxy");
  });
  it("merged clips in the project: no caution for 0, a counted caution for 1 and 2", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings(), probe: M1_MAX });
    const find = (over: object) => warn(p, over).find((x) => x.id === "merged-project");
    expect(find({ mergedClips: 0 })).toBeUndefined();
    const one = find({ mergedClips: 1 })!;
    expect(one.level).toBe("caution");
    expect(one.canTurnOff).toBe(true);
    expect(one.lead).toBe("Merged clips.");
    expect(one.text).toBe("This project has 1 merged clip. They keep playing the original files; Premiere doesn't let them be relinked. Merge them again from the new files.");
    expect(find({ mergedClips: 2 })!.text).toMatch(/^This project has 2 merged clips\. /);
  });
  it("no per-file merged warning, even for a clip noted as merged", () => {
    const usage = [{ nodeId: "1", trackItems: 0, speedChanged: false, inMulticam: false, inMerged: true, hasProxy: false }];
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage, settings: settings({ includeInUse: true }), probe: M1_MAX });
    expect(warn(p).map((x) => x.id)).not.toContain("merged");
  });
  it("multicam wording agrees with the count", () => {
    const mk = (ids: string[]) => buildPlan({ results: ids.map((i) => row(i, `/m/${i}.mp4`)), usage: ids.map((i) => ({ nodeId: i, trackItems: 0, speedChanged: false, inMulticam: true, inMerged: false, hasProxy: false })), settings: settings({ includeInUse: true }), probe: M1_MAX });
    const one = warn(mk(["1"])).find((x) => x.id === "multicam")!;
    expect(one.lead).toBe("Multicam.");
    expect(one.text).toBe("1 file is an angle in a multicam source sequence. Positions hold; check sync between angles after fixing.");
    expect(warn(mk(["1", "2", "3"])).find((x) => x.id === "multicam")!.text).toMatch(/^3 files are angles in a multicam source sequence\. Positions hold/);
  });
  it("in-use never turns off; the stops can't be turned off", () => {
    const usage = [{ nodeId: "1", trackItems: 2, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false }];
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage, settings: settings({ includeInUse: true }), probe: M1_MAX });
    const everything = WARNING_GROUPS.map((g) => g.key);
    const w = warn(p, { turnedOff: everything, noFolder: true });
    expect(w.find((x) => x.id === "in-use")!.canTurnOff).toBe(false);
    expect(w.map((x) => x.id)).toEqual(expect.arrayContaining(["in-use", "no-folder"]));
  });
  it("a warning turned off doesn't show; the rest do", () => {
    const usage = [{ nodeId: "1", trackItems: 0, speedChanged: true, inMulticam: true, inMerged: false, hasProxy: false }];
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage, settings: settings({ includeInUse: true }), probe: M1_MAX });
    const ids = (off: string[]) => warn(p, { turnedOff: off, mergedClips: 1, afterEffectsComps: 1 }).map((x) => x.id);
    expect(ids([])).toEqual(expect.arrayContaining(["speed", "multicam", "merged-project", "after-effects", "project"]));
    expect(ids(["speed", "project", "merged-project"])).toEqual(expect.not.arrayContaining(["speed", "project", "merged-project"]));
    expect(ids(["speed"])).toContain("multicam");
  });
  it("one checkbox covers the loss warning, which is one for the whole run", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4", deep16), row("2", "/m/b.mp4", deep16)], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs: { "/m/a.mp4": "hevc", "/m/b.mp4": "hevc" } });
    const losses = warn(p).filter((x) => x.id.indexOf("loss:") === 0);
    expect(losses).toHaveLength(1);
    expect(losses[0].text).toMatch(/^2 files: .* becomes 12-bit 4:2:2 in HEVC: .* and .*\.$/);
    expect(warn(p, { turnedOff: ["loss"] }).filter((x) => x.id.indexOf("loss:") === 0)).toHaveLength(0);
  });
  it("the groups: seven checkboxes, none for the stops or in-use, and HLG to 8-bit is gone", () => {
    expect(WARNING_GROUPS.map((g) => g.key)).toEqual(["drive", "speed", "multicam", "merged-project", "after-effects", "project", "loss"]);
    for (const id of ["no-folder", "rate", "decide", "in-use"]) expect(WARNING_GROUPS.some((g) => g.covers(id))).toBe(false);
    expect(WARNING_GROUPS.find((g) => g.key === "loss")!.label).toBe("Quality lost in encoding");
  });
  it("a project that is already the CFR copy gets its own Two projects text", () => {
    const w = warn([], { mode: "in-place", conformedCopy: true }).find((x) => x.id === "project")!;
    expect(w.text).toBe("This project is already a copy made by VFR Fixer, so it plays the new files itself; a backup keeps the original files.");
  });
  it("adds up the new media per drive", () => {
    const p = buildPlan({ results: [row("1", "/Volumes/A/x/a.mp4"), row("2", "/Users/j/m/b.mp4")], usage: [], settings: settings({ layout: "mirror", homeDir: "/Users/j" }), probe: M1_MAX });
    expect(needByDrive(p).map((d) => d.drive)).toEqual(["/Volumes/A", "/"]);
    expect(driveName("/")).toBe("the start-up drive");
  });
});

describe("alpha files", () => {
  const alphaSources = new Set(["/m/a.webm"]);
  const usage = [{ nodeId: "1", trackItems: 3, speedChanged: false, inMulticam: false, inMerged: false, hasProxy: false }];
  it("are skipped, ahead of the other skip reasons, and never ask a question", () => {
    const noRate = md({ frameRate: 0, frameRateMin: 0, frameRateMax: 0 });
    const p = buildPlan({ results: [row("1", "/m/a.webm", hlg), row("2", "/m/b.mp4", noRate)], usage, settings: settings({ codec: "hevc" }), probe: M1_MAX, alphaSources, chosenOutputs: { "/m/a.webm": "skip" } });
    expect(p[0].alpha).toBe(true);
    expect(p[0].skip).toBe("It has see-through areas (an alpha channel) the new file would lose, so it's left as it is.");
    expect(p[0].decision).toBeNull();
    expect(p[1].alpha).toBe(false);
  });
  it("leave other files alone", () => {
    const p = buildPlan({ results: [row("1", "/m/b.mp4")], usage: [], settings: settings(), probe: M1_MAX, alphaSources });
    expect(p[0].alpha).toBe(false);
    expect(p[0].skip).toBeNull();
  });
  it("get one caution warning that can't be turned off", () => {
    const one = buildPlan({ results: [row("1", "/m/a.webm")], usage: [], settings: settings(), probe: M1_MAX, alphaSources });
    const wi = (plans: typeof one) => ({ plans, alphaPlans: plans.filter((x) => x.alpha), space: [], platform: "mac" as const, afterEffectsComps: 0, mode: "duplicate" as const, turnedOff: ["loss", "project"] });
    const w = buildWarnings(wi(one)).find((x) => x.id === "alpha")!;
    expect(w.level).toBe("caution");
    expect(w.canTurnOff).toBe(false);
    expect(w.lead).toBe("Alpha channel.");
    expect(w.text).toBe("a.webm has an alpha channel, which ProRes 422 and HEVC both drop. It's left as it is.");
    expect(canStart(buildWarnings(wi(one)))).toBe(true);
    const names = ["a", "b", "c", "d", "e", "f", "g"].map((x) => `/m/${x}.webm`);
    const many = buildPlan({ results: names.map((n, i) => row(String(i), n)), usage: [], settings: settings(), probe: M1_MAX, alphaSources: new Set(names) });
    expect(buildWarnings(wi(many)).find((x) => x.id === "alpha")!.text).toBe("7 files have an alpha channel, which ProRes 422 and HEVC both drop. They're left as they are: a.webm, b.webm, c.webm, d.webm, e.webm and 2 more.");
    const two = buildPlan({ results: [row("1", "/m/a.webm"), row("2", "/m/b.webm")], usage: [], settings: settings(), probe: M1_MAX, alphaSources: new Set(["/m/a.webm", "/m/b.webm"]) });
    expect(buildWarnings(wi(two)).find((x) => x.id === "alpha")!.text).toMatch(/^2 files have .* They're left as they are: a\.webm and b\.webm\.$/);
  });
});

describe("files whose alpha check failed", () => {
  const unchecked = new Set(["/m/a.webm"]);
  it("are skipped for every codec, with the plain reason", () => {
    for (const codec of ["prores", "hevc"] as const) {
      {
        const p = buildPlan({ results: [row("1", "/m/a.webm"), row("2", "/m/b.mp4")], usage: [], settings: settings({ codec }), probe: M1_MAX, alphaUnchecked: unchecked });
        expect(p[0].skip).toBe("Couldn't check it for an alpha channel, so it was left alone.");
        expect(p[0].alphaUnchecked).toBe(true);
        expect(p[0].decision).toBeNull();
        expect(p[1].skip).toBeNull();
        expect(p[1].alphaUnchecked).toBe(false);
      }
    }
  });
  it("get a caution warning that can't be turned off, and don't stop the run", () => {
    const p = buildPlan({ results: [row("1", "/m/a.webm")], usage: [], settings: settings(), probe: M1_MAX, alphaUnchecked: unchecked });
    const w = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", turnedOff: ["loss", "project"] });
    const x = w.find((y) => y.id === "alpha-unchecked")!;
    expect(x.level).toBe("caution");
    expect(x.canTurnOff).toBe(false);
    expect(x.text).toBe("FFmpeg couldn't check a.webm for an alpha channel. It's left as it is. Scan again to retry.");
    expect(canStart(w)).toBe(true);
  });
  it("a file that does have alpha keeps the alpha reason", () => {
    const p = buildPlan({ results: [row("1", "/m/a.webm")], usage: [], settings: settings(), probe: M1_MAX, alphaSources: unchecked, alphaUnchecked: unchecked });
    expect(p[0].skip).toMatch(/alpha channel\) the new file would lose/);
    expect(p[0].alphaUnchecked).toBe(false);
  });
});

describe("files with subtitle, caption or data streams", () => {
  const dropped = { "/m/a.mkv": ["subtitles"], "/m/b.mp4": ["data tracks", "captions"] };
  const wi = (plans: ReturnType<typeof buildPlan>) => ({ plans, space: [], platform: "mac" as const, afterEffectsComps: 0, mode: "duplicate" as const, turnedOff: ["loss", "project"] });
  it("get a caution warning naming the files, which can't be turned off or stop the run", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mkv"), row("2", "/m/b.mp4"), row("3", "/m/c.mp4")], usage: [], settings: settings(), probe: M1_MAX, droppedStreams: dropped });
    expect(p.map((x) => x.droppedStreams)).toEqual([["subtitles"], ["data tracks", "captions"], []]);
    const w = buildWarnings(wi(p)).find((x) => x.id === "extra-tracks")!;
    expect(w.level).toBe("caution");
    expect(w.canTurnOff).toBe(false);
    expect(w.text).toBe("Subtitles, data tracks and captions aren't carried into the new files of a.mkv and b.mp4.");
    expect(w.lead).toBe("Extra tracks.");
    expect(canStart(buildWarnings(wi(p)))).toBe(true);
  });
  it("no warning when nothing is dropped, or when the file is left alone anyway", () => {
    const none = buildPlan({ results: [row("1", "/m/a.mkv")], usage: [], settings: settings(), probe: M1_MAX });
    expect(buildWarnings(wi(none)).some((x) => x.id === "extra-tracks")).toBe(false);
    const skipped = buildPlan({ results: [row("1", "/m/a.mkv")], usage: [], settings: settings(), probe: M1_MAX, droppedStreams: dropped, alphaSources: new Set(["/m/a.mkv"]) });
    expect(buildWarnings(wi(skipped)).some((x) => x.id === "extra-tracks")).toBe(false);
  });
});

describe("iPhone timed metadata tracks and the helper", () => {
  const phone = (id: string, path: string, tracks = 2) => row(id, path, md({ timedMetadataTracks: tracks, encodedLibrary: null }));
  const build = () => buildPlan({ results: [phone("1", "/m/a.mov"), row("2", "/m/b.mp4"), phone("3", "/m/c.mov")], usage: [], settings: settings(), probe: M1_MAX });
  const wi = (platform: "mac" | "win", addMetadata?: boolean) => ({ plans: build(), space: [], platform, afterEffectsComps: 0, mode: "duplicate" as const, turnedOff: ["loss", "project"], addMetadata });
  const extra = (x: ReturnType<typeof wi>) => buildWarnings(x).find((y) => y.id === "extra-tracks");
  it("on the Mac without vfr-addmeta, the files with timed metadata are listed as losing it", () => {
    const w = extra(wi("mac", false))!;
    expect(w.level).toBe("caution");
    expect(w.canTurnOff).toBe(false);
    expect(w.text).toBe("iPhone location and camera details aren't carried into the new files of a.mov and c.mov.");
    expect(extra(wi("mac"))!.text).toBe(w.text);
  });
  it("on Windows it is listed whatever the file's encoder says", () => {
    expect(extra(wi("win", true))!.text).toBe("iPhone location and camera details aren't carried into the new files of a.mov and c.mov.");
    expect(extra(wi("win", true))!.lead).toBe("iPhone metadata.");
  });
  it("on the Mac with the helper, nothing is listed", () => {
    expect(extra(wi("mac", true))).toBeUndefined();
  });
  it("joins with the other dropped tracks in one warning", () => {
    const p = buildPlan({ results: [phone("1", "/m/a.mov"), row("2", "/m/b.mkv")], usage: [], settings: settings(), probe: M1_MAX, droppedStreams: { "/m/b.mkv": ["subtitles"] } });
    const w = buildWarnings({ ...wi("mac", false), plans: p }).filter((y) => y.id === "extra-tracks");
    expect(w).toHaveLength(1);
    expect(w[0].text).toBe("Subtitles aren't carried into the new files of b.mkv. iPhone location and camera details aren't carried into the new files of a.mov.");
    expect(w[0].lead).toBe("Extra tracks.");
  });
});

describe("a machine with no hardware encoder for the codec", () => {
  const WIN_NO_PRORES = { ...M1_MAX, platform: "win" as const, machine: "Intel PC", hardware: { hevc: M1_MAX.hardware.hevc } };
  it("ProRes uses prores_ks for every file and asks nothing", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4", hlg)], usage: [], settings: settings({ codec: "prores" }), probe: WIN_NO_PRORES });
    for (const x of p) {
      expect(x.decision).toBeNull();
      expect(x.speed).toBe("software");
    }
  });
  it("ignores a leftover answer that is no option for the file", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings({ codec: "prores" }), probe: WIN_NO_PRORES, chosenOutputs: { "/m/a.mp4": "hevc" } });
    expect(p[0].codec).toBe("prores");
    expect(p[0].choice).toBeNull();
  });
  it("still honors Leave this file as it is", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings({ codec: "prores" }), probe: WIN_NO_PRORES, chosenOutputs: { "/m/a.mp4": "skip" } });
    expect(p[0].skip).toMatch(/leave it/);
  });
  it("a 10-bit file under HEVC is made as 10-bit HEVC in hardware", () => {
    const p = buildPlan({ results: [row("1", "/m/IMG.MOV", hlg)], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX_PLAYBACK });
    expect(p[0].decision).toBeNull();
    expect([p[0].codec, p[0].speed, p[0].format]).toEqual(["hevc", "hardware", "10bit420"]);
  });
  it("another codec on the same machine keeps its hardware", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings({ codec: "hevc" }), probe: WIN_NO_PRORES });
    expect(p[0].speed).toBe("hardware");
    expect(p[0].codec).toBe("hevc");
  });
});

describe("a project with no saved path", () => {
  it("duplicatePath and backupPath refuse an empty path", () => {
    expect(() => duplicatePath("")).toThrow("Save the project first, then fix.");
    expect(() => backupPath("")).toThrow("Save the project first, then fix.");
    expect(() => duplicatePath("   ")).toThrow(/Save the project first/);
  });
  it("a saved path still works", () => {
    expect(duplicatePath("/p/Show.prproj")).toBe("/p/Show_linked to CFR media.prproj");
    expect(backupPath("/p/Show.prproj")).toBe("/p/Show_link to original VFR.prproj");
  });
});

describe("choices belong to the file they were made for", () => {
  const odd = md({ frameRate: 33.3, frameRateMin: 20, frameRateMax: 47, frameRateMode: "VFR" });
  const rate30 = { ...rateByLabel("30")!, from: "user" as const };
  it("a rate picked for a file applies while the file is unchanged", () => {
    const stamps = { "/m/a.mp4": "100:5" };
    const p = buildPlan({ results: [row("1", "/m/a.mp4", odd)], usage: [], settings: settings(), probe: M1_MAX, stamps, chosenRates: { [choiceKey("/m/a.mp4", "100:5")]: rate30 } });
    expect(p[0].rate!.label).toBe("30");
  });
  it("is asked again when another file now sits at that path", () => {
    const chosenRates = { [choiceKey("/m/a.mp4", "100:5")]: rate30 };
    const p = buildPlan({ results: [row("1", "/m/a.mp4", odd)], usage: [], settings: settings(), probe: M1_MAX, stamps: { "/m/a.mp4": "250:9" }, chosenRates });
    expect(p[0].rate).toBeNull();
  });
  it("a codec or skip choice is dropped the same way", () => {
    const old = { [choiceKey("/m/a.mp4", "100:5")]: "skip" as const };
    const same = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings(), probe: M1_MAX, stamps: { "/m/a.mp4": "100:5" }, chosenOutputs: old });
    expect(same[0].skip).toBe("You chose to leave it as it is.");
    const replaced = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings: settings(), probe: M1_MAX, stamps: { "/m/a.mp4": "250:9" }, chosenOutputs: old });
    expect(replaced[0].skip).toBeNull();
  });
  it("pruneChoices drops answers for a changed file and keeps the rest, returning the same object when nothing goes", () => {
    const c = { [choiceKey("/m/a.mp4", "1:1")]: 1, [choiceKey("/m/b.mp4", "2:2")]: 2, [choiceKey("/m/gone.mp4", "3:3")]: 3 };
    const out = pruneChoices(c, { "/m/a.mp4": "9:9", "/m/b.mp4": "2:2" });
    expect(Object.keys(out).sort()).toEqual([choiceKey("/m/b.mp4", "2:2"), choiceKey("/m/gone.mp4", "3:3")].sort());
    expect(pruneChoices(c, { "/m/b.mp4": "2:2" })).toBe(c);
  });
});

describe("files whose sound can't be carried", () => {
  it("are skipped with the reason, before any encoding", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mov"), row("2", "/m/b.mp4")], usage: [], settings: settings(), probe: M1_MAX, audioProblems: { "/m/a.mov": "Its sound (weird) can't go into a .mov as it is, and FFmpeg can't convert it, so it was left alone.", "/m/b.mp4": null } });
    expect(p[0].skip).toMatch(/Its sound \(weird\)/);
    expect(p[1].skip).toBeNull();
  });
});

describe("the plan groups sources by the key relinking uses", () => {
  it("two spellings of one Windows file are one encode with both clips", () => {
    const p = buildPlan({ results: [row("1", "C:\\Media\\A.mp4"), row("2", "c:/media/a.mp4")], usage: [], settings: settings(), probe: M1_MAX });
    expect(p).toHaveLength(1);
    expect(p[0].source).toBe("C:\\Media\\A.mp4");
    expect(p[0].clipIds).toEqual(["1", "2"]);
  });
  it("Mac paths that differ only in case stay separate", () => {
    const p = buildPlan({ results: [row("1", "/m/A.mp4"), row("2", "/m/a.mp4")], usage: [], settings: settings(), probe: M1_MAX });
    expect(p).toHaveLength(2);
  });
});

describe("a Mac folder whose name ends in a backslash", () => {
  it("keeps the backslash in the mirror folder's name", () => {
    expect(mirrorRoot("/Volumes/Card/Shoot\\")).toBe("/Volumes/Card/Shoot\\ CFR");
    expect(isUnwritableRoot("/Volumes/Card/Shoot\\")).toBe(false);
  });
  it("still trims trailing slashes, and both kinds on Windows paths", () => {
    expect(mirrorRoot("/Volumes/Card/Shoot/")).toBe("/Volumes/Card/Shoot CFR");
    expect(mirrorRoot("D:\\Shoot\\")).toBe("D:\\Shoot CFR");
    expect(isUnwritableRoot("C:\\Users\\")).toBe(true);
  });
});

describe("the quality loss warning (UX finding 11)", () => {
  it("names the first two files and counts the rest", () => {
    const src444 = md({ chroma: "4:4:4", bitDepth: 8 });
    const rows = ["a", "b", "c", "d", "e"].map((x, i) => row(String(i), `/m/${x}.mov`, src444));
    const p = buildPlan({ results: rows, usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs: Object.fromEntries(rows.map((r) => [r.path!, "hevc" as const])) });
    const w = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", noFolder: false, conformedCopy: false, turnedOff: [] });
    const losses = w.filter((x) => x.lead === "Quality lost in encoding.");
    expect(losses).toHaveLength(1);
    expect(losses[0].text).toBe(`5 files: 4:4:4 becomes 10-bit 4:2:2 in HEVC: ${p[0].name}, ${p[1].name} and 3 more.`);
  });
  it("cuts long names to 40 characters in the middle, keeping the extension", () => {
    const long = "Lakeside interview with the harbour master about the spring regatta, camera B, take 01 (graded, 10-bit HDR master).mov";
    const src444 = md({ chroma: "4:4:4", bitDepth: 8 });
    const rows = [0, 1, 2].map((i) => row(String(i), `/m/${i} ${long}`, src444));
    const p = buildPlan({ results: rows, usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs: Object.fromEntries(rows.map((r) => [r.path!, "hevc" as const])) });
    const text = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", noFolder: false, conformedCopy: false, turnedOff: [] }).find((x) => x.id === LOSS_ID)!.text;
    const cut = cutMiddle(p[0].name);
    expect(cut).toHaveLength(40);
    expect(cut).toMatch(/^0 Lakeside.*\u2026.*master\)\.mov$/);
    expect(text).toBe(`3 files: 4:4:4 becomes 10-bit 4:2:2 in HEVC: ${cut}, ${cutMiddle(p[1].name)} and 1 more.`);
  });
  it("leaves out files still waiting for an answer (the plan leaves them for later)", () => {
    const rows = ["a", "b", "c"].map((x, i) => row(String(i), `/m/${x}.mov`, { ...deep16, transfer: "HLG" }));
    const warnFor = (chosenOutputs: Record<string, any>) => {
      const p = buildPlan({ results: rows, usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs });
      return buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", noFolder: false, conformedCopy: false, turnedOff: [] });
    };
    const waiting = warnFor({});
    expect(waiting.find((x) => x.id === LOSS_ID)).toBeUndefined();
    expect(waiting.find((x) => x.id === "decide")!.text).toBe("3 files need a choice above.");
    const one = warnFor({ "/m/a.mov": "hevc" });
    expect(one.find((x) => x.id === LOSS_ID)!.text).toBe("1 file: 14-bit or 16-bit 4:2:2 becomes 12-bit 4:2:2 in HEVC: a.mov.");
    expect(one.find((x) => x.id === "decide")!.text).toBe("2 files need a choice above.");
    const left = warnFor({ "/m/a.mov": "skip", "/m/b.mov": "skip", "/m/c.mov": "skip" });
    expect(left.find((x) => x.id === "decide")).toBeUndefined();
  });
});

describe("the per-file choice (H5)", () => {
  const fx6 = md({ format: "HEVC", width: 3840, height: 2160, bitDepth: 10, chroma: "4:2:2", frameRate: 25, frameRateMin: 20, frameRateMax: 25, durationSec: 60, audioTracks: 0 });
  const HEVC_420: ProbeResult = { ...M1_MAX, hardware: { ...M1_MAX.hardware, hevc: { encoder: "hevc_videotoolbox", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
  const plan = (codec: "hevc" | "prores", d: MediaDetails, probe: ProbeResult = M1_MAX, chosenOutputs?: Record<string, any>, path = "/m/a.mov") =>
    buildPlan({ results: [row("1", path, d)], usage: [], settings: settings({ codec }), probe, chosenOutputs })[0];

  it("HEVC above 12-bit asks the one question left: HEVC with what it loses, or leave it", () => {
    const p = plan("hevc", deep16, M1_MAX_PLAYBACK);
    expect(p.decision!.options.map((o) => [o.codec, o.loss, o.isRunCodec])).toEqual([["hevc", "14-bit or 16-bit 4:2:2 becomes 12-bit 4:2:2", true]]);
    expect(p.decision!.runCodec).toBe("hevc");
    expect(p.decision!.reason).toBe("HEVC (H.265) can't keep it: 14-bit or 16-bit 4:2:2 becomes 12-bit 4:2:2.");
    expect(needsChoice(p)).toBe(true);
  });
  it("asks nothing about 10-bit, 12-bit, 4:2:2 or frame size: software makes what the hardware can't", () => {
    for (const [d, probe] of [[fx6, HEVC_420], [deep12, M1_MAX], [md({ width: 12288, height: 6480, durationSec: 10 }), M1_MAX], [md({ bitDepth: 10, durationSec: 10 }), { ...M1_MAX, playback: { hevc: { "10bit420": "software" as const } } }]] as Array<[MediaDetails, ProbeResult]>) {
      expect(plan("hevc", d, probe).decision).toBeNull();
    }
    const p = plan("hevc", fx6, HEVC_420);
    expect([p.speed, p.format]).toEqual(["software", "10bit422"]);
    const big = plan("hevc", md({ width: 12288, height: 6480, durationSec: 10 }));
    expect([big.codec, big.speed]).toEqual(["hevc", "software"]);
  });
  it("the option carries its own size estimate", () => {
    const p = plan("hevc", deep16);
    expect(p.decision!.options[0].estimateBytes).toBe(estimateBytes("hevc", deep16, 24, false, M1_MAX, "12bit422"));
  });
  it("an answer makes the file as answered; an answer the question doesn't offer is not taken", () => {
    const p = plan("hevc", deep16, M1_MAX, { "/m/a.mov": "hevc" });
    expect([p.codec, p.format, p.speed]).toEqual(["hevc", "12bit422", "software"]);
    expect(needsChoice(plan("hevc", deep16, M1_MAX, { "/m/a.mov": "prores" }))).toBe(true);
    const leave = plan("hevc", deep16, M1_MAX, { "/m/a.mov": "skip" });
    expect(leave.skip).toBe("You chose to leave it as it is.");
  });
  it("gives files with the same question the same group key, and others another", () => {
    const a = plan("hevc", deep16, M1_MAX, undefined, "/m/a.mov");
    const b = plan("hevc", { ...deep16, durationSec: 5 }, M1_MAX, undefined, "/m/b.mov");
    const c = plan("hevc", { ...deep16, chroma: "4:2:0" }, M1_MAX, undefined, "/m/c.mov");
    expect(a.decision!.groupKey).toBe(b.decision!.groupKey);
    expect(a.decision!.groupKey).not.toBe(c.decision!.groupKey);
  });
  it("one answer per file: answering one file of a group leaves the other waiting", () => {
    const rows = [row("1", "/m/a.mov", deep16), row("2", "/m/b.mov", deep16)];
    const p = buildPlan({ results: rows, usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs: { "/m/a.mov": "hevc" } });
    expect(p.map(needsChoice)).toEqual([false, true]);
    expect(p[0].decision!.groupKey).toBe(p[1].decision!.groupKey);
  });
  it("the Choice needed stop counts only the files without an answer", () => {
    const rows = [row("1", "/m/a.mov", deep16), row("2", "/m/b.mov", deep16)];
    const p = buildPlan({ results: rows, usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs: { "/m/a.mov": "hevc" } });
    const w = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate" });
    expect(w.find((x) => x.id === "decide")!.text).toBe("1 file needs a choice above.");
    const done = buildPlan({ results: rows, usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, chosenOutputs: { "/m/a.mov": "hevc", "/m/b.mov": "skip" } });
    expect(canStart(buildWarnings({ plans: done, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate" }))).toBe(true);
  });
});

describe("a run whose codec this machine can't make in hardware", () => {
  const NO_HEVC: ProbeResult = { ...M1_MAX, hardware: { prores: M1_MAX.hardware.prores } };
  it("makes every file in that codec with software, asks nothing, and a note still shows once when given", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4", hlg)], usage: [], settings: settings({ codec: "hevc" }), probe: { ...NO_HEVC, playback: { hevc: { "10bit420": "hardware" } } } });
    for (const x of p) {
      expect([x.codec, x.speed]).toEqual(["hevc", "software"]);
      expect(x.decision).toBeNull();
    }
    const w = buildWarnings({ plans: p, space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", codecNote: "This machine has no hardware HEVC encoder, so these files become ProRes 422." });
    const notes = w.filter((x) => x.id === "no-hardware");
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe("This machine has no hardware HEVC encoder, so these files become ProRes 422.");
    expect(notes[0].level).toBe("caution");
  });
});

describe("the size estimate", () => {
  const d = md({ width: 1920, height: 1080, durationSec: 10, audioTracks: 0 });
  const bytes = (bpp: number) => Math.round((bpp * 1920 * 1080 * 30 * 10) / 8);
  const PC: ProbeResult = {
    platform: "win", machine: "Intel Core i7", software: { prores: "prores_ks" },
    hardware: {
      hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 },
    },
  };
  it("uses the measured figure for this machine's encoder, the file's class and the format it writes", () => {
    expect(estimateBytes("hevc", d, 30, false, M1_MAX, "8bit420")).toBe(bytes(0.13));
    expect(estimateBytes("hevc", d, 30, false, M1_MAX, "10bit422")).toBe(bytes(0.13));
    // The same 1080p file from a 120 fps stream is in the 50 fps class.
    expect(estimateBytes("hevc", { ...d, streamFrameRate: 120 }, 30, false, M1_MAX, "8bit420")).toBe(bytes(0.091));
    expect(estimateBytes("hevc", d, 30, false, PC, "10bit420")).toBe(bytes(0.067));
  });
  it("without a format, takes the encoder and format the file gets", () => {
    const tenBit422 = md({ width: 1920, height: 1080, durationSec: 10, audioTracks: 0, bitDepth: 10, chroma: "4:2:2" });
    expect(estimateBytes("hevc", tenBit422, 30, false, M1_MAX)).toBe(bytes(0.13));
    // NVENC can't write 4:2:2, so the file goes to libx265 at 10-bit 4:2:2.
    expect(estimateBytes("hevc", tenBit422, 30, false, PC)).toBe(bytes(0.12));
  });
  it("takes the software figures with no probe, and gives screen recordings the same figures (they were not measured)", () => {
    expect(estimateBytes("hevc", d, 30, false)).toBe(bytes(0.12));
    expect(estimateBytes("hevc", d, 30, true, M1_MAX, "8bit420")).toBe(estimateBytes("hevc", d, 30, false, M1_MAX, "8bit420"));
  });
  it("each file measured at its class value is estimated at or above its real size, and under three times it", () => {
    // Video only (no audio tracks), as the measurement wrote them; sizes from the Mac measurement.
    const files: Array<{ name: string; codec: "hevc"; d: MediaDetails; rate: number; real: number }> = [
      { name: "IMG_3113 in HEVC, q 57", codec: "hevc", d: md({ format: "HEVC", width: 2160, height: 3840, transfer: "HLG", durationSec: 6.918, audioTracks: 0 }), rate: 24, real: 5688531 },
      { name: "GoPro 2.7K in HEVC, q 64", codec: "hevc", d: md({ width: 2704, height: 1520, durationSec: 29.44, audioTracks: 0 }), rate: 30, real: 10.6e6 },
      { name: "IMG_7682 in HEVC, q 41", codec: "hevc", d: md({ format: "HEVC", width: 3840, height: 2160, bitDepth: 10, transfer: "HLG", durationSec: 9.167, audioTracks: 0 }), rate: 24, real: 18.9e6 },
    ];
    for (const f of files) {
      const est = estimateBytes(f.codec, f.d, f.rate, false, M1_MAX);
      expect(est, f.name).toBeGreaterThanOrEqual(f.real);
      expect(est, f.name).toBeLessThan(3 * f.real);
    }
  });
  it("a plan's estimate follows the encoder and format it will use", () => {
    const plans = buildPlan({ results: [row("1", "/m/a.mp4", d)], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX });
    const r = plans[0].rate!.rate;
    expect(plans[0].format).toBe("8bit420");
    expect(plans[0].estimateBytes).toBe(Math.round((0.13 * 1920 * 1080 * r * 10) / 8));
  });
});

describe("10-bit files: always HEVC at their depth, never asked about", () => {
  const ten = md({ bitDepth: 10, durationSec: 10 });
  const eight = md({ durationSec: 10 });
  const NVENC_PC: ProbeResult = {
    platform: "win", machine: "NVIDIA GeForce RTX 4070",
    hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } },
    software: { prores: "prores_ks" },
  };
  const plan = (codec: "hevc" | "prores", probe: ProbeResult, rows = [row("1", "/m/t.mov", ten), row("2", "/m/e.mp4", eight)], chosenOutputs?: Record<string, any>) =>
    buildPlan({ results: rows, usage: [], settings: settings({ codec }), probe, chosenOutputs });
  it("under HEVC, whether or not 10-bit HEVC plays here: 10-bit HEVC, no question; the 8-bit file stays 8-bit", () => {
    const sw: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "hardware", "10bit420": "software" } } };
    for (const probe of [M1_MAX_PLAYBACK, M1_MAX, sw, NVENC_PC]) {
      const [t, e] = plan("hevc", probe);
      expect([t.codec, t.format, t.speed, t.decision]).toEqual(["hevc", "10bit420", "hardware", null]);
      expect([e.codec, e.format, e.decision]).toEqual(["hevc", "8bit420", null]);
    }
  });
  it("ProRes picks never ask either", () => {
    expect(plan("prores", M1_MAX)[0].decision).toBeNull();
    expect(plan("prores", M1_MAX)[0].codec).toBe("prores");
  });
  it("no file 10-bit or deeper is made 8-bit, and no plan names libx264 or a hardware H.264 encoder", () => {
    const depths = [{}, { bitDepth: 10 }, { bitDepth: 12 }, { bitDepth: 16 }, { bitDepth: 10, chroma: "4:2:2" }, { bitDepth: 12, chroma: "4:2:2" }, { chroma: "4:2:2" }, { chroma: "4:4:4" }, { chroma: "4:4:4", bitDepth: 10 }, { bitDepth: 10, transfer: "HLG" }];
    const NONE: ProbeResult = { platform: "win", machine: "x", hardware: {}, software: { prores: "prores_ks" } };
    const rate = { ...rateByLabel("30")!, from: "average" as const };
    let seen = 0;
    for (const probe of [M1_MAX, M1_MAX_PLAYBACK, NVENC_PC, NONE]) {
      for (const pick of ["hevc", "prores"] as const) {
        for (const answer of [undefined, "hevc", "prores"]) {
          const rows = depths.map((x, i) => row(String(i), `/m/${i}.mov`, md(x as Partial<MediaDetails>)));
          const ps = buildPlan({ results: rows, usage: [], settings: settings({ codec: pick }), probe, chosenOutputs: answer ? Object.fromEntries(rows.map((r) => [r.path!, answer as "hevc" | "prores"])) : undefined });
          for (const p of ps) {
            if ((p.details!.bitDepth || 8) >= 10) expect(p.format).not.toMatch(/^8bit/);
            const enc = encoderFor(p.codec, p.format as PictureFormat, p.details, probe);
            const args = ffmpegArgs({ source: p.source, output: p.output, rate, codec: p.codec, container: outputContainer(p.source, p.codec).muxer, format: p.format, details: p.details, hardwareEncoder: p.speed === "hardware" ? enc.encoder : undefined }).join(" ");
            seen++;
            expect(args).not.toMatch(/libx264|h264_/);
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe("Smaller, slower in the plan", () => {
  // 4K 8-bit, a class where libx265 writes smaller than the Mac hardware.
  const d = md({ width: 3840, height: 2160, durationSec: 10, audioTracks: 0 });
  const plan = (hevcMode?: "fast" | "smaller", codec: "hevc" | "prores" = "hevc") =>
    buildPlan({ results: [row("1", "/m/a.mp4", d)], usage: [], settings: settings({ codec, hevcMode }), probe: M1_MAX })[0];
  it("makes HEVC in software and sizes it with the software figures", () => {
    const s = plan("smaller");
    expect([s.speed, s.format]).toEqual(["software", "8bit420"]);
    expect(s.estimateBytes).toBe(estimateBytes("hevc", d, s.rate!.rate, false, M1_MAX, "8bit420", "smaller"));
    expect(s.estimateBytes).toBeLessThan(plan("fast").estimateBytes);
    expect(plan().speed).toBe("hardware");
  });
  it("leaves a ProRes run as it was", () => {
    expect(plan("smaller", "prores")).toEqual(plan("fast", "prores"));
  });
});

describe("a file gone by fixing time", () => {
  it("says the original file wasn't found, not that the alpha check failed", () => {
    expect(missingSources({ "/m/a.mp4": null, "/m/b.mp4": "10:5", "/m/c.mp4": null }, [{ path: "/m/a.mp4", mediaStamp: "9:1" }, { path: "/m/b.mp4", mediaStamp: "10:5" }, { path: "/m/c.mp4" }])).toEqual(new Set(["/m/a.mp4"]));
    const p = buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings: settings({ codec: "hevc" }), probe: M1_MAX, alphaUnchecked: new Set(["/m/a.mp4"]), missing: new Set(["/m/a.mp4"]) });
    expect(p[0].skip).toBe(MISSING_LINE);
    expect(p[0].alphaUnchecked).toBe(false);
    expect(p[1].skip).toBeNull();
  });
});

describe("the sequences note names no Premiere version the tests don't record", () => {
  it("says edits are expected to stay, with no version", () => {
    const p = buildPlan({ results: [row("1", "/m/a.mp4")], usage: [{ clipId: "1", sequences: ["S"], inSequence: true } as any], settings: settings({ codec: "hevc", includeInUse: true }), probe: M1_MAX });
    const w = buildWarnings({ plans: p.map((x) => ({ ...x, inUse: true })), space: [], platform: "mac", afterEffectsComps: 0, mode: "duplicate", noFolder: false, conformedCopy: false, turnedOff: [] });
    const t = w.find((x) => x.id === "in-use")!.text;
    expect(t).toContain("Edits are expected to stay where they are;");
    expect(t).not.toMatch(/Premiere 20\d\d/);
  });
});
