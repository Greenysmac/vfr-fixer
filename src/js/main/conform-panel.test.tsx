/** The Conform step as first drawn, with no FFmpeg: Media Encoder can't be sent unchecked files. */
import { describe, it, expect } from "vitest";
import React from "react";
import { createRequire } from "module";
import { renderToStaticMarkup } from "react-dom/server";
import ConformPanel from "./ConformPanel";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { M1_MAX } from "../../shared/conform/fixtures";
import { NO_ALPHA_CHECK_LINE } from "./media-encoder";
import { finishedCard } from "./guide";
import { buildRunReport } from "./run-report";
import type { ScanResult } from "../../shared/types";

const req = createRequire(import.meta.url);
const result: ScanResult = {
  id: "1", name: "a.mp4", binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "/p/Show.prproj", path: "/m/a.mp4",
  media: { format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: null, transfer: null, matrix: null, hdrFormat: null, frameRate: 28.5, frameRateOriginal: null,
    frameRateMin: 6.7, frameRateMax: 30, frameRateMode: "VFR", frameCount: 196, durationSec: 6.9, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null },
};
const draw = (ffmpeg: string | null) => renderToStaticMarkup(
  <ConformPanel results={[result]} projects={[{ id: "/p/Show.prproj", name: "Show.prproj", path: "/p/Show.prproj" }]} bridge={{} as any} engine={null} isCepMode
    machine={{ req, ffmpeg, probe: M1_MAX, probeError: null, ffmpegInfo: null }} settings={DEFAULT_SETTINGS} onOpenPreferences={() => {}} />
);
// 0.70: Send to Media Encoder instead is the third item of More with these clips, on the Scan step.
const drawMore = (ffmpeg: string | null) => renderToStaticMarkup(
  <ConformPanel view="scan" more={<div />} results={[result]} projects={[{ id: "/p/Show.prproj", name: "Show.prproj", path: "/p/Show.prproj" }]} bridge={{} as any} engine={null} isCepMode
    machine={{ req, ffmpeg, probe: M1_MAX, probeError: null, ffmpegInfo: null }} settings={DEFAULT_SETTINGS} onOpenPreferences={() => {}} />
);
const meButton = (html: string) => (html.match(/<button[^>]*>Send to Media Encoder instead<\/button>/) || [""])[0];

describe("Send to Media Encoder without FFmpeg", () => {
  it("is turned off, and the panel says FFmpeg is needed to check for alpha channels", () => {
    const html = drawMore(null);
    expect(meButton(html)).toContain("disabled");
    expect(html).toContain(NO_ALPHA_CHECK_LINE.replace(/'/g, "&#x27;"));
  });
  it("is turned off while the clip usage is still being read, even with FFmpeg", () => {
    // A static draw never runs the effects, so the usage read is still pending.
    expect(meButton(drawMore("/usr/local/bin/ffmpeg"))).toContain("disabled");
  });
  it("is not blocked for that reason when FFmpeg is there", () => {
    expect(drawMore("/usr/local/bin/ffmpeg")).not.toContain("Media Encoder needs FFmpeg too.");
  });
});

describe("the Conform step's wording (A9, A11)", () => {
  it("names Send to Media Encoder instead, in More with these clips only, not on Fix", () => {
    const more = drawMore("/usr/local/bin/ffmpeg");
    expect(more).toContain("<summary>More with these clips</summary>");
    expect(more).toContain(">Send to Media Encoder instead</button>");
    expect(more).toContain("Media Encoder makes ProRes 422 copies. It doesn&#x27;t relink the project, and VFR Fixer can&#x27;t put them back.");
    expect(draw("/usr/local/bin/ffmpeg")).not.toContain("Media Encoder instead");
    expect(draw("/usr/local/bin/ffmpeg")).not.toContain("<summary>More</summary>");
  });
  it("without FFmpeg only one red line says so, the top one", () => {
    const html = draw(null);
    const red = html.match(/class="note is-error">[^<]*/g) || [];
    expect(red.filter((x) => /FFmpeg/.test(x))).toHaveLength(1);
    expect(red[0]).toContain("FFmpeg isn&#x27;t installed.");
  });
});

describe("the codec choice in the Conform step (H4)", () => {
  const drawWith = (machine: any, settings = DEFAULT_SETTINGS) => renderToStaticMarkup(
    <ConformPanel results={[result]} projects={[{ id: "/p/Show.prproj", name: "Show.prproj", path: "/p/Show.prproj" }]} bridge={{} as any} engine={null} isCepMode
      machine={{ req, ffmpeg: "/usr/local/bin/ffmpeg", probeError: null, ffmpegInfo: null, ...machine }} settings={settings} onOpenPreferences={() => {}} />
  );
  // 0.70: Quality is the first of the three choices on Fix; "Small files (HEVC)" and
  // "Editing files (ProRes 422)" replace the codec names, and the two other choices replace the settings line.
  const radio = (html: string, name: string) => (html.match(new RegExp(`<label class="choice[^"]*"><input type="radio" name="codec"[^>]*value="${name === "HEVC" ? "hevc" : "prores"}"[^>]*>(?:(?!</label>).)*</label>`)) || [""])[0];
  it("comes first, before where the files go and which project plays them, with HEVC preselected on a first run", () => {
    const html = drawWith({ probe: M1_MAX, probeState: "ready" });
    expect(html).toContain('<h3 id="q-quality">Quality</h3>');
    expect(html.indexOf("q-quality")).toBeLessThan(html.indexOf("q-place"));
    expect(html.indexOf("q-place")).toBeLessThan(html.indexOf("q-project"));
    expect(radio(html, "HEVC")).toContain('class="choice on"');
    expect(radio(html, "HEVC")).toContain("checked");
    expect(radio(html, "HEVC")).toContain("Small files (HEVC)");
    expect(html).toMatch(/<label class="choice slim on"><input type="radio" name="where"[^>]*checked=""[^>]*value="mirror"\/><b>Next to the original files<\/b>/);
    expect(html).toMatch(/<label class="choice on"><input type="radio" name="link"[^>]*checked=""[^>]*\/><b>A copy\. Leave Show alone\.<\/b>/);
  });
  it("keeps a remembered ProRes pick", () => {
    const html = drawWith({ probe: M1_MAX, probeState: "ready" }, { ...DEFAULT_SETTINGS, codec: "prores", codecPicked: true });
    expect(radio(html, "ProRes 422")).toContain("checked");
  });
  it("while the test runs, HEVC is off and ProRes is chosen", () => {
    const html = drawWith({ probe: null, probeState: "checking", probeStartedAt: new Date(2026, 11, 13, 17, 20).toISOString() });
    expect(html).toContain("Testing this computer. Started at 5:20 pm.");
    expect(html).not.toContain("again after an update");
    expect(radio(html, "HEVC")).toContain("disabled");
    expect(radio(html, "ProRes 422")).toContain("checked");
  });
  it("after a failed test, ProRes still works and Try again sits under the red line", () => {
    const html = drawWith({ probe: null, probeState: "failed", probeError: "it broke" });
    expect(html).toContain("The test of this computer didn&#x27;t finish: it broke. ProRes 422 still works.");
    expect(html).toContain("The test didn&#x27;t finish.");
    expect(html).toMatch(/<p class="note is-error">The test of this computer[^<]*<\/p><div class="actions"><button type="button" class="btn2"[^>]*>Try again<\/button><button type="button" class="lnk small">Why test this computer\?<\/button><\/div>/);
    const live = drawWith({ probe: null, probeState: "failed", probeError: "it broke", recheck: () => {} });
    expect(live).toContain('<button type="button" class="btn2">Try again</button>');
  });
  it("never tested: ProRes chosen and Start fixing open, with Test this computer and the link in the Quality group", () => {
    const html = drawWith({ probe: null, probeState: "untested", recheck: () => {} });
    expect(html).toContain("This computer isn&#x27;t tested yet. ProRes 422 works now. HEVC needs the test, which takes less than a minute.");
    expect(html).toContain('<button type="button" class="btn2">Test this computer</button><button type="button" class="lnk small">Why test this computer?</button>');
    expect(html.indexOf("Test this computer</button>")).toBeGreaterThan(html.indexOf("q-quality"));
    expect(html.indexOf("Test this computer</button>")).toBeLessThan(html.indexOf("q-place"));
    expect(radio(html, "ProRes 422")).toContain("checked");
    expect(radio(html, "HEVC")).toContain("Needs the test of this computer.");
    expect(html).not.toContain("is-error");
  });
  it("while the test started there runs: Testing, waiting", () => {
    const html = drawWith({ probe: null, probeState: "checking", probeStartedAt: new Date(2026, 11, 13, 17, 20).toISOString(), recheck: () => {} });
    expect(html).toContain('<button type="button" class="btn2" disabled="">Testing</button>');
    expect(radio(html, "HEVC")).toContain("Testing this computer. HEVC opens when it ends.");
  });
  it("the quiet re-test after an update says so, with no button", () => {
    const html = drawWith({ probe: null, probeState: "checking", probeStampChanged: true, probeStartedAt: new Date(2026, 11, 13, 17, 20).toISOString(), recheck: () => {} });
    expect(html).toContain("Testing this computer again after an update. Started at 5:20 pm.");
    expect(html).not.toContain(">Testing</button>");
  });
});

describe("How HEVC is made at Conform", () => {
  // 4K 8-bit, a class where libx265 writes smaller than the Mac hardware.
  const uhd: ScanResult = { ...result, media: { ...result.media!, width: 3840, height: 2160 } };
  // Drawn with the files' look done (no FFmpeg run to wait for), the state the group settles in; "while sizing" below
  // draws the first moments, with FFmpeg still looking at the files.
  const drawWith = (settings = DEFAULT_SETTINGS, probe: any = M1_MAX, ffmpeg: string | null = null) => renderToStaticMarkup(
    <ConformPanel results={[uhd]} projects={[{ id: "/p/Show.prproj", name: "Show.prproj", path: "/p/Show.prproj" }]} bridge={{} as any} engine={null} isCepMode
      machine={{ req, ffmpeg, probeError: null, ffmpegInfo: null, probe, probeState: "ready" }} settings={settings} onOpenPreferences={() => {}} />
  );
  // 0.70: Fast and Smaller, slower sit under HEVC as two radios, with one line on what Smaller, slower saves,
  // worked out from the two estimates (no invented figure), and "takes longer" instead of how many times as long.
  const group = (html: string) => (html.match(/<div class="ways"[^>]*>(?:(?!<\/div><\/div>).)*<\/div>(?:(?!<\/div>).)*<\/div>/) || [""])[0];
  it("sits right under the HEVC option, its own radio group, with Fast picked", () => {
    const html = drawWith();
    const g = group(html);
    expect(g).toMatch(/<input type="radio" name="hevc-mode" checked=""[^>]*\/>Fast<\/label>/);
    expect(g).toContain("Smaller, slower</label>");
    expect(g).toMatch(/Smaller, slower makes files about \d+% smaller and takes longer\./);
    expect(html.indexOf('value="hevc"')).toBeLessThan(html.indexOf('class="ways"'));
    expect(html.indexOf('class="ways"')).toBeLessThan(html.indexOf('value="prores"'));
    expect(html).toContain('role="radiogroup" aria-label="How HEVC is made"');
  });
  it("keeps a remembered Smaller, slower", () => {
    const html = drawWith({ ...DEFAULT_SETTINGS, hevcMode: "smaller" });
    const g = group(html);
    expect(g).toMatch(/<input type="radio" name="hevc-mode" checked=""[^>]*\/>Smaller, slower<\/label>/);
    expect(html).not.toContain("Smaller, slower isn't offered");
  });
  it("a remembered Smaller, slower that isn't offered for these files gets one line under HEVC", () => {
    const noLength = { ...result, media: { ...result.media!, durationSec: 0 } };
    const draw2 = (settings: any) => renderToStaticMarkup(
      <ConformPanel results={[noLength]} projects={[{ id: "/p/Show.prproj", name: "Show.prproj", path: "/p/Show.prproj" }]} bridge={{} as any} engine={null} isCepMode
        machine={{ req, ffmpeg: null, probeError: null, ffmpegInfo: null, probe: M1_MAX, probeState: "ready" }} settings={settings} onOpenPreferences={() => {}} />
    );
    const html = draw2({ ...DEFAULT_SETTINGS, hevcMode: "smaller" });
    expect(group(html)).toBe("");
    const hevc = html.slice(html.indexOf('value="hevc"'), html.indexOf('value="prores"'));
    expect(hevc).toContain("These files are made Fast. Smaller, slower isn&#x27;t offered for them.");
    expect(draw2(DEFAULT_SETTINGS)).not.toContain("Smaller, slower isn");
  });
  it("while sizing, it holds its place with both choices off, so the cards under it don't move", () => {
    const g = group(drawWith(DEFAULT_SETTINGS, M1_MAX, "/usr/local/bin/ffmpeg"));
    expect(g).toContain("Sizing the files.");
    expect(g).toContain('name="hevc-mode" disabled="" checked=""/>Fast</label>');
    expect(g).toContain("Smaller, slower</label>");
  });
  it("is not there under ProRes, or on a machine with no hardware HEVC", () => {
    expect(group(drawWith({ ...DEFAULT_SETTINGS, codec: "prores", codecPicked: true }))).toBe("");
    const pc = { platform: "win", machine: "Intel Core i7", hardware: {}, software: { prores: "prores_ks" } };
    const html = drawWith({ ...DEFAULT_SETTINGS, hevcMode: "smaller" }, pc);
    expect(group(html)).toBe("");
    expect(html).toContain("Made in software on this computer, which is slower.");
  });
});

// 0.70: the finished card shows on Done; "When it's done" and the summary line left the Fix card, whose
// project choice and Start fixing line say the same. These now check the Done step and the start line.
describe("Done and the Fix start line", () => {
  const card = finishedCard({ mode: "in-place", done: 1, partly: 0, failed: 0, openPath: "/p/Show.prproj", otherPath: "/p/Show backup.prproj", layout: "flat", folders: ["/m/CFR"] });
  const report = buildRunReport({
    panelVersion: "0.70.0", projectPath: "/p/Show.prproj", mode: "in-place",
    outcome: { statuses: [{ source: "/m/a.mp4", name: "a.mp4", state: "relinked", detail: "", fraction: 1 } as any], relinkedProjectPath: "/p/Show.prproj", backup: "/p/Show backup.prproj" },
    plans: [{ source: "/m/a.mp4", name: "a.mp4", clipIds: ["1"], estimateBytes: 1e8, skip: null, output: "/m/CFR/a.mov" } as any],
    rows: [{ id: "1", name: "a.mp4", path: "/m/a.mp4", selected: true }],
    startedAt: new Date(2026, 11, 15, 13, 0), endedAt: new Date(2026, 11, 15, 13, 3), codec: "hevc", hevcMode: "fast", layout: "flat", folder: "/m/CFR", folders: ["/m/CFR"],
    mayStutter: [], noMetadata: [], sizeOf: () => 1e8,
  });
  const drawLeft = (results: ScanResult[], finished: boolean) => renderToStaticMarkup(
    <ConformPanel view={finished ? "done" : "fix"} results={results} projects={[{ id: "/p/Show.prproj", name: "Show.prproj", path: "/p/Show.prproj" }]} bridge={{} as any} engine={null} isCepMode
      machine={{ req, ffmpeg: "/usr/local/bin/ffmpeg", probe: M1_MAX, probeState: "ready", probeError: null, ffmpegInfo: null } as any} settings={DEFAULT_SETTINGS} onOpenPreferences={() => {}}
      onBackToClips={() => {}} initialFinished={finished ? { card, converted: 1, report } : undefined} />
  );
  it("after a run with nothing left: the finished card, and no way back to clips", () => {
    const html = drawLeft([], true);
    expect(html).toContain('class="next donecard');
    expect(html).not.toContain("Back to the");
    expect(html).not.toContain("Start fixing");
  });
  it("after a run with a clip still to fix: a way back to it", () => {
    const html = drawLeft([result], true);
    expect(html).toContain("Back to the clip left");
  });
  it("before any run, with no files: nothing to fix", () => {
    const html = drawLeft([], false);
    expect(html).toContain("Fix 0 clips");
    expect(html).toContain('<button type="button" class="btn" disabled="">Start fixing</button>');
  });
});

describe("unticked clips are not fixed", () => {
  const two = (selectedB: boolean) => renderToStaticMarkup(
    <ConformPanel results={[result, { ...result, id: "2", name: "b.mp4", path: "/m/b.mp4", selected: selectedB }]} projects={[{ id: "/p/Show.prproj", name: "Show.prproj", path: "/p/Show.prproj" }]} bridge={{} as any} engine={null} isCepMode
      machine={{ req, ffmpeg: null, probe: M1_MAX, probeError: null, ffmpegInfo: null }} settings={DEFAULT_SETTINGS} onOpenPreferences={() => {}} />
  );
  it("the start line counts only the ticked clips", () => {
    expect(two(true)).toMatch(/<span class="sum">2 clips, about [^,]+, in a copy of the project\./);
    expect(two(false)).toMatch(/<span class="sum">1 clip, about [^,]+, in a copy of the project\./);
    expect(two(true)).toContain("Fix 2 clips");
    expect(two(false)).toContain("Fix 1 clip");
  });
});
