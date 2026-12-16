import { describe, it, expect } from "vitest";
import { settingsTestLine, initialScreen, nextScreen, settingsOnClose, testTiles, makingLine, firstRunWords, testScreenWords, ISSUES_URL } from "./first-run";
import type { ScreenState } from "./first-run";
import { M1_MAX_PLAYBACK } from "../../shared/conform/fixtures";
import type { ProbeResult } from "../../shared/conform/encode";
import { DEFAULT_SETTINGS } from "../lib/settings";

/** A PC whose NVIDIA card makes and plays 8-bit and 10-bit HEVC, plays 4:2:2 only in software, and has no ProRes hardware. */
const PC: ProbeResult = {
  platform: "win", machine: "NVIDIA", software: { prores: "prores_ks" },
  hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } },
  playback: { hevc: { "8bit420": "hardware", "10bit420": "hardware" } },
};

describe("which screen the panel opens on", () => {
  it("never tested and setup not done: the test screen", () => {
    expect(initialScreen({ setupDone: false, probeState: "untested", hasStoredTest: false }).screen).toBe("test");
    expect(initialScreen({ setupDone: false, probeState: "idle", hasStoredTest: false }).screen).toBe("test");
  });
  it("a stored test and setup done: straight to home", () => {
    expect(initialScreen({ setupDone: true, probeState: "ready", hasStoredTest: true }).screen).toBe("home");
  });
  it("a result that wasn't closed yet, or a failed test, waits on the results", () => {
    expect(initialScreen({ setupDone: false, probeState: "idle", hasStoredTest: true }).screen).toBe("results");
    expect(initialScreen({ setupDone: false, probeState: "failed", hasStoredTest: false }).screen).toBe("results");
    expect(initialScreen({ setupDone: false, probeState: "checking", hasStoredTest: false }).screen).toBe("testing");
  });
});

describe("moving between the screens", () => {
  const first: ScreenState = { screen: "test", from: "first-run" };
  it("first run: Test, the results, then Continue to home with the recommended settings saved", () => {
    const testing = nextScreen(first, "start-test");
    expect(testing).toEqual({ screen: "testing", from: "first-run" });
    const results = nextScreen(testing, "test-ended");
    expect(results.screen).toBe("results");
    expect(nextScreen(results, "test-ended")).toBe(results);
    expect(settingsOnClose(results)).toEqual({ ...DEFAULT_SETTINGS, setupDone: true });
    expect(nextScreen(results, "close-results")).toEqual({ screen: "home", from: "first-run" });
  });
  it("a failed test offers Try again, and Continue still goes on", () => {
    const results: ScreenState = { screen: "results", from: "first-run" };
    expect(nextScreen(results, "start-test").screen).toBe("testing");
    expect(nextScreen(results, "close-results").screen).toBe("home");
  });
  it("from Settings the test is its own entry, and closing goes back to Settings without saving anything", () => {
    const settings = nextScreen({ screen: "home", from: "first-run" }, "open-settings");
    expect(settings).toEqual({ screen: "settings", from: "settings" });
    const results = nextScreen(nextScreen(settings, "start-test"), "test-ended");
    expect(results).toEqual({ screen: "results", from: "settings" });
    expect(settingsOnClose(results)).toBeNull();
    expect(nextScreen(results, "close-results")).toEqual({ screen: "settings", from: "settings" });
    expect(nextScreen(settings, "back").screen).toBe("home");
  });
  it("events that don't apply change nothing", () => {
    expect(nextScreen(first, "close-results")).toBe(first);
    expect(nextScreen(first, "back")).toBe(first);
  });
});

describe("the four tiles", () => {
  it("lit where the test measured real time", () => {
    expect(testTiles(M1_MAX_PLAYBACK, "ready").map((t) => [t.title, t.words, t.lit])).toEqual([
      ["8-bit HEVC", "Real time", true], ["10-bit HEVC", "Real time", true], ["10-bit 4:2:2 HEVC", "Real time", true], ["ProRes 422", "Real time", true],
    ]);
  });
  it("a kind the test didn't measure says so, and nothing is invented", () => {
    expect(testTiles(PC, "ready").map((t) => [t.title, t.result, t.words])).toEqual([
      ["8-bit HEVC", "real-time", "Real time"], ["10-bit HEVC", "real-time", "Real time"],
      ["10-bit 4:2:2 HEVC", "not-known", "Not tested here"], ["ProRes 422", "not-known", "Not tested here"],
    ]);
    const soft: ProbeResult = { ...PC, playback: { hevc: { "8bit420": "hardware", "10bit420": "software" } } };
    expect(testTiles(soft, "ready")[1]).toMatchObject({ result: "may-stutter", words: "May stutter here", lit: false });
    expect(testTiles(null, "untested").every((t) => t.words === "Not tested here")).toBe(true);
    expect(testTiles(null, "checking").every((t) => t.words === "Testing")).toBe(true);
  });
  it("the Making new files line", () => {
    expect(makingLine(M1_MAX_PLAYBACK)).toBe("Making new files: fast, on the graphics hardware.");
    expect(makingLine(PC)).toBe("Making new files: fast on the graphics hardware for most kinds, and in software, which is slower, for the rest.");
    expect(makingLine({ ...PC, hardware: {} })).toBe("Making new files: in software, which is slower.");
    expect(makingLine(null)).toBeNull();
  });
});

describe("the words", () => {
  const all = (o: object) => JSON.stringify(o);
  it("the first screen: test this computer, Settings named, the credit and the issues link", () => {
    const w = firstRunWords();
    expect(w.heading).toBe("Let's test this computer");
    expect(w.say).toContain("It takes less than a minute.");
    expect(w.settingsTip).toBe("This is Settings, top right. Run the test again from there any time.");
    expect(w.credit).toBe("VFR Fixer by Jeff Greenberg. Free to use.");
    expect(w.problemsUrl).toBe("https://github.com/Greenysmac/vfr-fixer/issues");
    expect(ISSUES_URL).toBe(w.problemsUrl);
  });
  it("results, testing and a failed test", () => {
    const r = testScreenWords({ screen: "results", from: "first-run", probe: M1_MAX_PLAYBACK, probeState: "ready" });
    expect([r.heading, r.button, r.retry, r.making]).toEqual(["What plays in real time here", "Continue", null, "Making new files: fast, on the graphics hardware."]);
    const t = testScreenWords({ screen: "testing", from: "first-run", probe: null, probeState: "checking" });
    expect([t.heading, t.say, t.button]).toEqual(["Testing this computer", "It takes less than a minute.", null]);
    const f = testScreenWords({ screen: "results", from: "first-run", probe: null, probeState: "failed", error: "FFmpeg stopped." });
    expect([f.heading, f.say, f.button, f.retry]).toEqual(["The test didn't finish", "FFmpeg stopped. VFR Fixer can still make Editing files (ProRes 422).", "Continue", "Try again"]);
    expect(testScreenWords({ screen: "results", from: "settings", probe: M1_MAX_PLAYBACK, probeState: "ready" }).button).toBe("Done");
  });
  it("never says Mac or PC, and has no exclamation marks or em dashes", () => {
    const text = all([firstRunWords(), testScreenWords({ screen: "results", from: "first-run", probe: PC, probeState: "ready" }), testScreenWords({ screen: "results", from: "first-run", probe: null, probeState: "failed" })]);
    expect(text).not.toMatch(/\bMac\b|\bPC\b|!|—/);
  });
});

describe("Settings, This computer", () => {
  it("says when the test ran, in the mock's form", () => {
    expect(settingsTestLine(new Date(2026, 11, 15, 14, 31).toISOString())).toBe("Tested Tue 12/15 at 2:31 pm. Lit up means it plays in real time here.");
    expect(settingsTestLine(null)).toBe("Not tested yet.");
  });
});
