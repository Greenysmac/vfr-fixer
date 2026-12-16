/** The update notice (E1 to E5): the once-a-day check, the version compare, the header chip and the Settings lines. */
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { createRequire } from "module";
import { readFileSync } from "fs";
import { renderToStaticMarkup } from "react-dom/server";
import {
  RELEASES_API, UPDATE_KEY, UPDATE_CHECK_LABEL, releaseVersion, isNewer, checkDue, checkLatest, afterCheck, updateView,
  runDailyCheck, readRecord, chipTitle,
} from "./update-check";
import type { Fetcher, UpdateRecord } from "./update-check";
import { Header, UpdateChipContext, UpdateChip } from "./Chrome";
import { Flow, FlowProps } from "./App";
import { DEFAULT_SETTINGS, loadSettings } from "../lib/settings";
import { M1_MAX } from "../../shared/conform/fixtures";
import { SHOWN_VERSION } from "../../shared/panel-version";

const req = createRequire(import.meta.url);

/** A fake GitHub answering with one release. */
const answer = (tag: unknown, extra: any = {}, status = 200): Fetcher => async () => ({ status, body: JSON.stringify({ tag_name: tag, html_url: `https://github.com/Greenysmac/vfr-fixer/releases/tag/${tag}`, draft: false, ...extra }) });
const memStore = () => { const m = new Map<string, string>(); return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, v); } }; };
// Wed 12/16 9:14am and the next morning, local time.
const AT = new Date(2026, 11, 16, 9, 14).getTime();
const LATER = new Date(2026, 11, 16, 17, 2).getTime();
const NEXT_DAY = new Date(2026, 11, 17, 8, 0).getTime();

afterEach(() => { vi.useRealTimers(); });

describe("the version compare", () => {
  it("compares the two-digit minor as a number, with or without the v", () => {
    expect(isNewer("v0.72", "0.71")).toBe(true);
    expect(isNewer("0.80", "0.79")).toBe(true);
    expect(isNewer("v0.79", "0.71")).toBe(true);
    expect(isNewer("v0.80", "0.8")).toBe(true);
    expect(isNewer("v1.0", "0.99")).toBe(true);
    expect(isNewer("V0.72.0", "0.71")).toBe(true);
  });
  it("the same version, written either way, is not newer", () => {
    expect(isNewer("v0.71", "0.71")).toBe(false);
    expect(isNewer("0.71.0", "0.71")).toBe(false);
  });
  it("an older release is not newer", () => {
    expect(isNewer("v0.70", "0.71")).toBe(false);
    expect(isNewer("v0.7", "0.71")).toBe(false);
  });
  it("a tag that isn't a version doesn't parse", () => {
    expect(isNewer("v0.72-beta", "0.71")).toBeNull();
    expect(isNewer("latest", "0.71")).toBeNull();
    expect(isNewer(undefined, "0.71")).toBeNull();
    expect(releaseVersion("v0.72")).toBe("0.72");
    expect(releaseVersion("0.72.0")).toBe("0.72");
    expect(releaseVersion("")).toBeNull();
  });
});

describe("one check", () => {
  it("asks GitHub's latest release of Greenysmac/vfr-fixer and nothing else", async () => {
    const asked: string[] = [];
    const r = await checkLatest(async (u) => { asked.push(u); return answer("v0.72")(u); });
    expect(asked).toEqual(["https://api.github.com/repos/Greenysmac/vfr-fixer/releases/latest"]);
    expect(RELEASES_API).toBe(asked[0]);
    expect(r).toEqual({ ok: true, tag: "v0.72", url: "https://github.com/Greenysmac/vfr-fixer/releases/tag/v0.72" });
  });
  it("offline: failed", async () => {
    expect((await checkLatest(async () => { throw new Error("getaddrinfo ENOTFOUND api.github.com"); })).ok).toBe(false);
  });
  it("an error answer: failed", async () => {
    expect((await checkLatest(answer("v0.72", {}, 500))).ok).toBe(false);
    expect((await checkLatest(answer("v0.72", {}, 404))).ok).toBe(false);
    expect((await checkLatest(async () => ({ status: 200, body: "<html>" }))).ok).toBe(false);
  });
  it("rate limited (403): failed", async () => {
    const r = await checkLatest(async () => ({ status: 403, body: '{"message":"API rate limit exceeded"}' }));
    expect(r).toEqual({ ok: false, why: "rate limited" });
  });
  it("no answer in 5 seconds: failed", async () => {
    vi.useFakeTimers();
    const p = checkLatest(() => new Promise(() => {}));
    vi.advanceTimersByTime(4999);
    let done = false;
    void p.then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await p).toEqual({ ok: false, why: "timeout" });
  });
  it("a tag that doesn't parse, a draft, or a page off GitHub: failed", async () => {
    expect((await checkLatest(answer("nightly"))).ok).toBe(false);
    expect((await checkLatest(answer("v0.72", { draft: true }))).ok).toBe(false);
    expect((await checkLatest(answer("v0.72", { html_url: "https://example.com/x" }))).ok).toBe(false);
  });
});

describe("once a day", () => {
  it("checks on the first open of the day, not again that day, and again the next day", async () => {
    const store = memStore();
    const f = vi.fn(answer("v0.72"));
    await runDailyCheck({ enabled: true, fetcher: f, now: () => AT, store });
    await runDailyCheck({ enabled: true, fetcher: f, now: () => LATER, store });
    expect(f).toHaveBeenCalledTimes(1);
    await runDailyCheck({ enabled: true, fetcher: f, now: () => NEXT_DAY, store });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("keeps the result, so a later open that day shows the chip without asking", async () => {
    const store = memStore();
    await runDailyCheck({ enabled: true, fetcher: answer("v0.72"), now: () => AT, store });
    const f = vi.fn(answer("v0.73"));
    const rec = await runDailyCheck({ enabled: true, fetcher: f, now: () => LATER, store });
    expect(f).not.toHaveBeenCalled();
    expect(JSON.parse(store.getItem(UPDATE_KEY)!)).toEqual({ tag: "v0.72", url: "https://github.com/Greenysmac/vfr-fixer/releases/tag/v0.72", checkedAt: AT });
    expect(updateView(rec, { enabled: true, installed: "0.71", now: LATER }).chip).toEqual({ version: "0.72", url: "https://github.com/Greenysmac/vfr-fixer/releases/tag/v0.72" });
  });
  it("a failed check doesn't use up the day: the next open tries again", async () => {
    const store = memStore();
    const rec = await runDailyCheck({ enabled: true, fetcher: async () => { throw new Error("offline"); }, now: () => AT, store });
    expect(rec).toEqual({ failedAt: AT });
    expect(checkDue(rec, LATER)).toBe(true);
    const f = vi.fn(answer("v0.72"));
    await runDailyCheck({ enabled: true, fetcher: f, now: () => LATER, store });
    expect(f).toHaveBeenCalledTimes(1);
    expect(readRecord(store).checkedAt).toBe(LATER);
  });
  it("turned off, it never asks", async () => {
    const f = vi.fn(answer("v0.72"));
    const rec = await runDailyCheck({ enabled: false, fetcher: f, now: () => AT, store: memStore() });
    expect(f).not.toHaveBeenCalled();
    expect(rec).toEqual({});
  });
  it("a failure keeps the last good answer and notes the time", () => {
    const good: UpdateRecord = { tag: "v0.72", url: "u", checkedAt: AT };
    expect(afterCheck(good, { ok: false, why: "offline" }, NEXT_DAY)).toEqual({ ...good, failedAt: NEXT_DAY });
  });
  it("a stored record that isn't one reads as never checked", () => {
    const store = memStore();
    store.setItem(UPDATE_KEY, "{not json");
    expect(readRecord(store)).toEqual({});
    expect(readRecord(null)).toEqual({});
  });
});

describe("what shows", () => {
  const ok = (tag: string, at = AT): UpdateRecord => ({ tag, url: `https://github.com/Greenysmac/vfr-fixer/releases/tag/${tag}`, checkedAt: at });
  const view = (rec: UpdateRecord, enabled = true, now = LATER) => updateView(rec, { enabled, installed: "0.71", now });
  it("newer: the chip and the Settings line with its link", () => {
    const v = view(ok("v0.72"));
    expect(v.chip).toEqual({ version: "0.72", url: "https://github.com/Greenysmac/vfr-fixer/releases/tag/v0.72" });
    expect(v.line).toEqual({ text: "0.72 is out.", link: { label: "Get it on GitHub", url: "https://github.com/Greenysmac/vfr-fixer/releases/tag/v0.72" } });
  });
  it("the same version: no chip, Up to date with the time", () => {
    expect(view(ok("v0.71"))).toEqual({ chip: null, line: { text: "Up to date. Checked today at 9:14am." } });
    expect(view(ok("v0.71", new Date(2026, 11, 16, 14, 5).getTime())).line.text).toBe("Up to date. Checked today at 2:05pm.");
    expect(view(ok("v0.71", new Date(2026, 11, 16, 0, 30).getTime())).line.text).toBe("Up to date. Checked today at 12:30am.");
  });
  it("the installed version is newer: no chip", () => {
    expect(view(ok("v0.70")).chip).toBeNull();
  });
  it("offline or any failure: no chip, Couldn't reach GitHub with the last check", () => {
    expect(view({ ...ok("v0.72", new Date(2026, 11, 14, 9, 0).getTime()), failedAt: AT })).toEqual({ chip: null, line: { text: "Couldn't reach GitHub. Last checked Mon 12/14." } });
    expect(view({ failedAt: AT })).toEqual({ chip: null, line: { text: "Couldn't reach GitHub. Not checked yet." } });
  });
  it("a result from another day shows no chip until today's check answers", () => {
    expect(view(ok("v0.72"), true, NEXT_DAY).chip).toBeNull();
    expect(view(ok("v0.71"), true, NEXT_DAY).line.text).toBe("Up to date. Checked Wed 12/16 at 9:14am.");
  });
  it("an unparseable stored tag: no chip", () => {
    expect(view(ok("nightly")).chip).toBeNull();
  });
  it("never checked, and turned off", () => {
    expect(view({})).toEqual({ chip: null, line: { text: "Not checked yet." } });
    expect(view(ok("v0.72"), false)).toEqual({ chip: null, line: { text: "Not checking for updates." } });
  });
  it("the check is on by default, and a stored older settings value reads as on", () => {
    expect(DEFAULT_SETTINGS.updateCheck).toBe(true);
    const s = { getItem: () => JSON.stringify({ setupDone: true }), setItem: () => {} };
    expect(loadSettings(s).updateCheck).toBe(true);
  });
});

// ---- Drawn ----

const media = { format: "HEVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: null, transfer: null, matrix: null, hdrFormat: null,
  frameRate: 29.9, frameRateOriginal: null, frameRateMin: 18, frameRateMax: 30, frameRateMode: "VFR", frameCount: 1800, durationSec: 60,
  rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null };
const row = (id: string): any => ({ id, name: `${id}.mov`, binPath: "Test.prproj/Footage", mediaKind: "movie", frameRate: "29.9", reason: "FrameRate range: 18-30",
  tagged: false, selected: true, projectId: "0", path: `/m/${id}.mov`, media });
// A release well past any installed version, so these stay true as versions go up.
const FAR = "v9.10";
const FAR_URL = "https://github.com/Greenysmac/vfr-fixer/releases/tag/v9.10";
const NOW = Date.now();
const base: FlowProps = {
  isCepMode: true, engineReady: true, engineError: null, projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }], projectsError: null,
  selectedProjectIds: ["0"], scannedProjectIds: ["0"], onProjectsChange: () => {}, onRefreshProjects: () => {}, scanning: false, progress: null,
  summary: { totalVfr: 2, uniquePaths: 2, candidatesVisited: 9, alreadyTagged: 0, errors: 0 }, unreadable: [], scanError: null, onScan: () => {},
  results: [row("a"), row("b")], onToggleSelect: () => {}, onSetAll: () => {}, choice: { field: "comment", label: false, labelIndex: 7, searchBin: true },
  tagging: false, tagProgress: null, onTag: () => {}, tagOutcome: null, undoBatch: null, onUndo: () => {},
  settings: { ...DEFAULT_SETTINGS, setupDone: true },
  machine: { req, ffmpeg: "/usr/local/bin/ffmpeg", probe: M1_MAX, probeState: "ready", probeError: null, ffmpegInfo: null },
  update: { tag: FAR, url: FAR_URL, checkedAt: NOW },
  updateNow: NOW,
};
const draw = (p: Partial<FlowProps> = {}) => renderToStaticMarkup(<Flow {...base} {...p} />);
const chipHtml = `<button type="button" class="update-chip" title="${chipTitle("9.10")}" aria-label="${chipTitle("9.10")}">Update 9.10</button>`;

describe("the header chip, drawn", () => {
  it("shows Update 9.10 left of How it works, with its tooltip and name", () => {
    const html = draw();
    expect(html).toContain(chipHtml);
    expect(chipTitle("0.72")).toBe("VFR Fixer 0.72 is out. Opens its page on GitHub.");
    const head = html.slice(html.indexOf('<header class="head">'), html.indexOf("</header>"));
    expect(head.indexOf("update-chip")).toBeGreaterThan(-1);
    expect(head.indexOf("update-chip")).toBeLessThan(head.indexOf('aria-label="How it works"'));
  });
  it("opens the release's own page in the default browser", () => {
    const opened: string[] = [];
    const prev = (globalThis as any).window;
    (globalThis as any).window = { cep: { util: { openURLInDefaultBrowser: (u: string) => opened.push(u) } } };
    try {
      (UpdateChip({ version: "9.10", url: FAR_URL }) as any).props.onClick();
    } finally {
      (globalThis as any).window = prev;
    }
    expect(opened).toEqual([FAR_URL]);
  });
  it("is on Settings and the first screen too", () => {
    expect(draw({ initialScreen: "settings" })).toContain(chipHtml);
    expect(draw({ initialScreen: "test", settings: { ...DEFAULT_SETTINGS, setupDone: false } })).toContain(chipHtml);
  });
  it("hides while anything runs: a scan, marking, a fix, a put-back", () => {
    expect(draw({ scanning: true })).not.toContain("update-chip");
    expect(draw({ tagging: true })).not.toContain("update-chip");
    expect(draw({ conforming: true })).not.toContain("update-chip");
    expect(draw({ putBackBusy: true })).not.toContain("update-chip");
    expect(renderToStaticMarkup(<UpdateChipContext.Provider value={{ version: "9.10", url: FAR_URL }}><Header onHelp={() => {}} onSettings={() => {}} locked /></UpdateChipContext.Provider>)).not.toContain("update-chip");
  });
  it("hides during the test of this computer", () => {
    expect(draw({ initialScreen: "testing", machine: { ...base.machine!, probe: null, probeState: "checking" } })).not.toContain("update-chip");
  });
  it("hides when the check is off, failed, or nothing newer is out", () => {
    expect(draw({ settings: { ...DEFAULT_SETTINGS, setupDone: true, updateCheck: false } })).not.toContain("update-chip");
    expect(draw({ update: { tag: FAR, url: FAR_URL, checkedAt: NOW - 1000, failedAt: NOW } })).not.toContain("update-chip");
    expect(draw({ update: { tag: `v${SHOWN_VERSION}`, url: FAR_URL, checkedAt: NOW } })).not.toContain("update-chip");
    expect(draw({ update: undefined })).not.toContain("update-chip");
  });
  it("no chip without a provider (a header drawn on its own)", () => {
    expect(renderToStaticMarkup(<Header onHelp={() => {}} onSettings={() => {}} />)).not.toContain("update-chip");
  });
});

describe("Settings' update lines, drawn", () => {
  const settingsHtml = (p: Partial<FlowProps> = {}) => draw({ initialScreen: "settings", ...p });
  const after = (html: string) => html.slice(html.indexOf('<p class="version">'));
  it("under the version: the release is out, with Get it on GitHub, then the checkbox, on", () => {
    const html = after(settingsHtml());
    expect(html).toContain(`<p class="version">VFR Fixer ${SHOWN_VERSION}</p><p class="update-line">9.10 is out. <button type="button" class="lnk">Get it on GitHub</button></p>`);
    expect(html).toContain(`<label class="check-row update-check"><input type="checkbox" checked=""/>${UPDATE_CHECK_LABEL}</label>`);
    expect(UPDATE_CHECK_LABEL).toBe("Check GitHub for a new version once a day");
  });
  it("up to date, failed, never checked, and off", () => {
    const at = new Date(NOW);
    const hm = `${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, "0")}${at.getHours() < 12 ? "am" : "pm"}`;
    expect(after(settingsHtml({ update: { tag: `v${SHOWN_VERSION}`, url: FAR_URL, checkedAt: NOW } }))).toContain(`<p class="update-line">Up to date. Checked today at ${hm}.</p>`);
    expect(after(settingsHtml({ update: { failedAt: NOW } }))).toContain('<p class="update-line">Couldn&#x27;t reach GitHub. Not checked yet.</p>');
    expect(after(settingsHtml({ update: {} }))).toContain('<p class="update-line">Not checked yet.</p>');
    const off = after(settingsHtml({ settings: { ...DEFAULT_SETTINGS, setupDone: true, updateCheck: false } }));
    expect(off).toContain('<p class="update-line">Not checking for updates.</p>');
    expect(off).toContain(`<input type="checkbox"/>${UPDATE_CHECK_LABEL}`);
  });
});

describe("the chip's look", () => {
  const css = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  it("one line, at least 24 px tall, outlined in the highlight blue, normal text, never shrunk; the title may wrap instead", () => {
    const rule = /\.update-chip \{([^}]*)\}/.exec(css)![1];
    expect(rule).toContain("white-space: nowrap");
    expect(rule).toContain("min-height: 24px");
    expect(rule).toContain("border: 1px solid var(--blue-hi)");
    expect(rule).toContain("color: var(--text)");
    expect(rule).toContain("background: transparent");
    expect(rule).toContain("flex: none");
    expect(css).toContain(".head .name { min-width: 0; }");
  });
});

describe("the technical notes", () => {
  it("say the panel checks GitHub once a day, sends nothing else, and Settings turns it off", () => {
    const doc = readFileSync(new URL("../../../docs/technical.md", import.meta.url), "utf8");
    expect(doc).toMatch(/once a day/);
    expect(doc).toContain(RELEASES_API);
    expect(doc).toMatch(/sends nothing else/);
  });
});
