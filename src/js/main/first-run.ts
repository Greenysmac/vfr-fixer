/**
 * The first run and the test screens: which screen the panel
 * shows, the four tiles of what plays in real time here, the "Making new files" line, and the words. "This computer"
 * throughout, never Mac or PC.
 *
 * Screens: "test" (never tested here and first-run setup not done), "testing", "results" (the test just finished, or
 * failed; it stays until closed), "home", and "settings" (the gear). Closing the results the first time sets
 * setupDone with the recommended settings. A failed test still lets the person continue, since ProRes 422 needs no
 * test, with Try again beside it. Opening the test again from Settings is a separate entry: Close goes back to Settings.
 */
import type { Codec, PictureFormat, ProbeResult } from "../../shared/conform/encode";
import { encoderFor } from "../../shared/conform/encode";
import { DEFAULT_SETTINGS } from "../lib/settings";
import type { PanelSettings } from "../lib/settings";
import type { ProbeState } from "./useMachine";
import { clockTime } from "./conform-lines";

/** Where people report problems. */
export const ISSUES_URL = "https://github.com/Greenysmac/vfr-fixer/issues";
export const REPO_URL = "https://github.com/Greenysmac/vfr-fixer";

export type PanelScreen = "test" | "testing" | "results" | "home" | "settings";

export interface ScreenState {
  screen: PanelScreen;
  /** Where the test was opened from: the first run, or Settings (then closing the results goes back there). */
  from: "first-run" | "settings";
}

/** What the panel knows when it opens. `hasStoredTest`: a test result is stored for this computer (probe-store). */
export interface OpenFacts {
  setupDone: boolean;
  probeState: ProbeState;
  hasStoredTest: boolean;
}

/**
 * The screen the panel opens on. First-run setup done: home (a stored test is used; with none, useMachine runs the test
 * quietly, as before). Not done: the test is running, or a result (or a failure) waits to be closed, or the first screen.
 */
export function initialScreen(f: OpenFacts): ScreenState {
  if (f.setupDone) return { screen: "home", from: "first-run" };
  if (f.probeState === "checking") return { screen: "testing", from: "first-run" };
  // A result is there (just run, or stored before the results were closed), or the test failed: the results wait to be closed.
  if (f.probeState === "failed" || f.probeState === "ready" || (f.probeState === "idle" && f.hasStoredTest)) return { screen: "results", from: "first-run" };
  return { screen: "test", from: "first-run" };
}

export type ScreenEvent =
  | "start-test" // Test, Test again (Settings) or Try again
  | "test-ended" // the test finished or failed
  | "close-results" // Continue
  | "open-settings" // the gear
  | "back"; // Back from Settings

/** The next screen. Events that don't apply to the screen shown change nothing. */
export function nextScreen(s: ScreenState, e: ScreenEvent): ScreenState {
  switch (e) {
    case "start-test":
      if (s.screen === "test" || s.screen === "results") return { screen: "testing", from: s.from };
      if (s.screen === "settings") return { screen: "testing", from: "settings" };
      return s;
    case "test-ended":
      return s.screen === "testing" ? { screen: "results", from: s.from } : s;
    case "close-results":
      if (s.screen !== "results") return s;
      return s.from === "settings" ? { screen: "settings", from: "settings" } : { screen: "home", from: "first-run" };
    case "open-settings":
      return s.screen === "home" ? { screen: "settings", from: "settings" } : s;
    case "back":
      return s.screen === "settings" ? { screen: "home", from: "first-run" } : s;
  }
  return s;
}

/** The settings to save when the first results are closed: the recommended ones, with setup done. Null from Settings (nothing to save). */
export function settingsOnClose(s: ScreenState): PanelSettings | null {
  return s.screen === "results" && s.from === "first-run" ? { ...DEFAULT_SETTINGS, setupDone: true } : null;
}

export type TileResult = "real-time" | "may-stutter" | "not-known" | "waiting";

export interface Tile {
  /** "8-bit HEVC". */
  title: string;
  /** "Most phone video". */
  use: string;
  result: TileResult;
  /** "Real time", "May stutter here", "Not tested here", "Testing". */
  words: string;
  /** Lit up: plays in real time here. */
  lit: boolean;
}

const KINDS: Array<{ codec: Codec; format: PictureFormat; title: string; use: string }> = [
  { codec: "hevc", format: "8bit420", title: "8-bit HEVC", use: "Most phone video" },
  { codec: "hevc", format: "10bit420", title: "10-bit HEVC", use: "iPhone HDR" },
  { codec: "hevc", format: "10bit422", title: "10-bit 4:2:2 HEVC", use: "Some pro cameras" },
  { codec: "prores", format: "10bit422", title: "ProRes 422", use: "Editing files" },
];

/**
 * The four tiles, filled only with what the test measured: the test plays back each kind the graphics hardware made,
 * so a kind the hardware couldn't make (ProRes 422 on most PCs, 4:2:2 HEVC on many) has no result, and its tile says
 * "Not tested here" rather than guessing. While the test runs every tile says "Testing": the test doesn't report one
 * kind at a time.
 */
export function testTiles(probe: ProbeResult | null, probeState: ProbeState): Tile[] {
  return KINDS.map((k) => {
    if (probeState === "checking") return { title: k.title, use: k.use, result: "waiting", words: "Testing", lit: false };
    const pb = probe && probe.playback && probe.playback[k.codec] ? probe.playback[k.codec]![k.format] : undefined;
    if (pb === "hardware") return { title: k.title, use: k.use, result: "real-time", words: "Real time", lit: true };
    if (pb === "software") return { title: k.title, use: k.use, result: "may-stutter", words: "May stutter here", lit: false };
    return { title: k.title, use: k.use, result: "not-known", words: "Not tested here", lit: false };
  });
}

/**
 * "Making new files: fast, on the graphics hardware." from how each kind would be made here (encoderFor). Null before
 * a test result.
 */
export function makingLine(probe: ProbeResult | null): string | null {
  if (!probe) return null;
  const hevc = (["8bit420", "10bit420", "10bit422"] as PictureFormat[]).map((f) => encoderFor("hevc", f, null, probe).speed === "hardware");
  const prores = encoderFor("prores", "10bit422", null, probe).speed === "hardware";
  if (hevc.every(Boolean) && prores) return "Making new files: fast, on the graphics hardware.";
  if (hevc.every(Boolean)) return "Making new files: fast, on the graphics hardware. ProRes 422 is made in software, which is slower.";
  if (hevc.some(Boolean)) return "Making new files: fast on the graphics hardware for most kinds, and in software, which is slower, for the rest.";
  return "Making new files: in software, which is slower.";
}

export interface FirstRunWords {
  title: string;
  what: string;
  heading: string;
  say: string;
  button: string;
  settingsTip: string;
  /** "VFR Fixer by Jeff Greenberg. Free to use." */
  credit: string;
  /** "Problems? Tell me on GitHub:", followed by the link. */
  problems: string;
  problemsUrl: string;
}

/** The first screen's words. */
export function firstRunWords(): FirstRunWords {
  return {
    title: "VFR Fixer",
    what: "Finds clips whose frame rate wanders, so picture and sound drift apart, and makes steady copies.",
    heading: "Let's test this computer",
    say: "It plays a short file of each kind to see what runs in real time here, so every new file is the right kind. It takes less than a minute.",
    button: "Test",
    settingsTip: "This is Settings, top right. Run the test again from there any time.",
    credit: "VFR Fixer by Jeff Greenberg. Free to use.",
    problems: "Problems? Tell me on GitHub:",
    problemsUrl: ISSUES_URL,
  };
}

export interface TestScreenWords {
  heading: string;
  say: string;
  tiles: Tile[];
  /** "Making new files: ..." once there is a result, else null. */
  making: string | null;
  /** The main button: "Continue" (results), or none while testing. */
  button: string | null;
  /** "Try again" after a failed test, else null. */
  retry: string | null;
  /** The tip under the results, or null. */
  tip: string | null;
}

/**
 * The testing and results screens' words. `error` is why a failed test failed (machine.probeError). From Settings the
 * button reads "Done" and no tip is shown.
 */
export function testScreenWords(o: { screen: "testing" | "results"; from: "first-run" | "settings"; probe: ProbeResult | null; probeState: ProbeState; error?: string | null }): TestScreenWords {
  const tiles = testTiles(o.probe, o.probeState);
  if (o.screen === "testing" || o.probeState === "checking") {
    return { heading: "Testing this computer", say: "It takes less than a minute.", tiles, making: null, button: null, retry: null, tip: null };
  }
  const fromSettings = o.from === "settings";
  if (o.probeState === "failed" || !o.probe) {
    const why = o.error ? ` ${o.error.replace(/[.\s]+$/, "")}.` : "";
    return {
      heading: "The test didn't finish",
      say: `${why.trim() ? `${why.trim()} ` : ""}VFR Fixer can still make Editing files (ProRes 422).`,
      tiles,
      making: null,
      button: fromSettings ? "Done" : "Continue",
      retry: "Try again",
      tip: fromSettings ? null : "Test again any time from Settings, top right.",
    };
  }
  return {
    heading: "What plays in real time here",
    say: "Lit up means it plays smoothly on this computer. VFR Fixer uses this to pick the kind of file it makes.",
    tiles,
    making: makingLine(o.probe),
    button: fromSettings ? "Done" : "Continue",
    retry: null,
    tip: fromSettings ? null : "See this again, or test again, from Settings, top right.",
  };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Settings, "This computer": "Tested Tue 12/15 at 2:31 pm. Lit up means it plays in real time here.", or "Not tested yet." */
export function settingsTestLine(checkedAt: string | null): string {
  if (!checkedAt) return "Not tested yet.";
  const d = new Date(checkedAt);
  if (isNaN(d.getTime())) return "Not tested yet.";
  return `Tested ${WEEKDAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()} at ${clockTime(d)}. Lit up means it plays in real time here.`;
}

/** Settings' block for the test: its heading and its button. */
export const SETTINGS_TEST = { heading: "This computer", button: "Test again" };
