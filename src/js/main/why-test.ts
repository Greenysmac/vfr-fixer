/**
 * "Why test this Mac?": the in-panel view that explains the test. The words and the chart are here so each can be tested; WhyTest.tsx
 * draws them. Also the small state that opens the view and brings the person back to where they were.
 */
import type { ProbeResult } from "../../shared/conform/encode";
import { clockTime } from "./conform-lines";
import { placeWord } from "./codec-choice";
import type { Place } from "./codec-choice";
import { checkedWhen, playsRows, PLAYS_LABEL, tenBitVerdict } from "./machine-lines";
import type { MachineFacts, TenBitVerdict } from "./machine-lines";

/** The public page with the hardware table. */
export const WHY_PAGE_URL = "https://github.com/Greenysmac/vfr-fixer/blob/main/docs/how-files-are-made.md";

export const WHY_GITHUB_LINE = "More, with a table of which hardware plays which formats, on GitHub.";

/** One answer under a question box: a mono label, then the text. `mark` is the "This Mac" chip on the matching one. */
export interface WhyAnswer {
  label: string;
  text: string;
}

export interface WhyStep {
  n: number;
  title: string;
  sub: string | null;
  /** A question: dashed box, title ending in "?". */
  question: boolean;
  answers: WhyAnswer[];
  /** The "This Mac: ..." chip on the step, from the stored test; null when not tested. */
  chip: string | null;
}

/** The chip on step 5 (Made as HEVC), from the 10-bit verdict; none when not tested or the result has no playback. */
export function hevcChip(v: TenBitVerdict | null, place: Place): string | null {
  const word = placeWord(place);
  if (v === "yes") return `This ${word}: 10-bit plays smoothly`;
  if (v === "partly") return `This ${word}: most 10-bit plays smoothly`;
  if (v === "no") return `This ${word}: 10-bit may stutter`;
  return null;
}

/** The chart, in order: seven steps, two of them questions. */
export function whyChart(place: Place, probe: ProbeResult | null): WhyStep[] {
  const word = placeWord(place);
  const gear = place === "win" ? "graphics card" : "graphics hardware";
  const step = (n: number, title: string, sub: string | null, answers: WhyAnswer[] = [], chip: string | null = null): WhyStep =>
    ({ n, title, sub, question: /\?$/.test(title), answers, chip });
  return [
    step(1, `Test this ${word}`, "Once, the first time. The result is saved."),
    step(2, "Scan reads each file", "Your project and files don't change."),
    step(3, "Finds the variable frame rate files", "And tells you which ones are 10-bit."),
    step(4, "Is the original already ProRes?", null, [
      { label: "Yes", text: "Made as ProRes 422, the largest files." },
      { label: "No", text: "Go on to 5." },
    ]),
    step(5, "Made as HEVC", "Much smaller files. 10-bit files stay 10-bit.", [], hevcChip(probe ? tenBitVerdict(probe) : null, place)),
    step(6, "Quality set by the kind of file", "The smallest setting that still looks like the original, for each of five kinds of file."),
    step(7, "Fast, or smaller and slower?", "When the hardware can't make a file, software makes it without asking.", [
      { label: "Fast", text: `The ${gear} makes it. This is the default.` },
      { label: "Smaller, slower", text: "Software makes it, in its fastest mode." },
    ]),
  ];
}

/** The view's paragraphs, by section. */
export function whyText(place: Place) {
  const word = placeWord(place);
  return {
    title: `Why test this ${word}?`,
    intro: [
      `Every computer has different video hardware. The test makes a few seconds of video and plays it back, to see what this ${word} makes fast and plays smoothly.`,
      "It runs once and the result is saved. After the panel or the system is updated, it runs again by itself.",
    ],
    chartLabel: "How each file is made",
    smallLabel: "How the panel keeps files small",
    small: [
      "A VFR file has to be made again at a constant frame rate. ProRes is the safe choice, and its files are huge.",
      "So the panel makes each new file as small as it can while it still looks like the original. It compares the detail in every frame of the copy with the original, and judges by the worst frames, not the average.",
      "One setting for every file would waste space. So each file is sorted into one of five kinds: 50 fps or faster, up to 1080p, up to 2.7K, 4K 8-bit, and 4K 10-bit. Each kind gets the smallest setting that kept its test clips looking like the original.",
    ],
    figures: [
      { label: "As shot", value: "610 MB" },
      { label: "As ProRes 422", value: "7,222 MB" },
      { label: "As the panel's HEVC", value: "174 MB" },
    ],
    figuresCaption: "Ten test clips, made by one computer's graphics hardware.",
    tenBitLabel: "What 10-bit means",
    tenBit: `10-bit video holds many more shades of each color, so skies and gradients stay smooth. iPhones record it when HDR is on, and many cameras record it. The panel keeps 10-bit files 10-bit. Some computers can't play 10-bit HEVC smoothly; the test finds out, and the panel tells you.`,
    machineLabel: `This ${word}`,
  };
}

/** The view's "This Mac" block, by the state of the test. */
export interface WhyThisMac {
  rowsLabel: string | null;
  rows: string[];
  /** "Tested today at 5:20 pm.", "Not tested yet.", or why the test can't run here. */
  line: string | null;
  /** While the test runs (role="status"). */
  status: string | null;
  error: string | null;
  /** "Test this Mac", "Test this Mac again", "Testing" or "Try again"; null where the test can't run. */
  button: string | null;
  buttonPrimary: boolean;
  buttonDisabled: boolean;
}

export function whyThisMac(m: MachineFacts, place: Place, now: Date): WhyThisMac {
  const word = placeWord(place);
  const out: WhyThisMac = { rowsLabel: null, rows: [], line: null, status: null, error: null, button: null, buttonPrimary: false, buttonDisabled: false };
  if (!m.hasNode) return { ...out, line: "The test runs inside Premiere." };
  if (!m.ffmpeg) return { ...out, line: "FFmpeg isn't installed, so the test can't run. The panel needs it to make new files." };
  const checking = m.probeState === "checking";
  if (checking) {
    const started = m.probeStartedAt ? ` Started at ${clockTime(new Date(m.probeStartedAt))}, done in less than a minute.` : " Done in less than a minute.";
    out.status = `Testing this ${word}.${started}`;
    out.button = "Testing";
    out.buttonDisabled = true;
  }
  const err = m.probeState === "failed" ? (m.probeError || "it stopped").replace(/[.\s]+$/, "") : null;
  if (m.probe) {
    out.rowsLabel = PLAYS_LABEL;
    out.rows = playsRows(m.probe);
    if (m.probeCheckedAt) out.line = `Tested ${checkedWhen(new Date(m.probeCheckedAt), now)}.`;
    if (err) out.error = `The test didn't finish: ${err}. The last good result is kept.`;
    if (!checking) out.button = `Test this ${word} again`;
    return out;
  }
  if (err) return { ...out, error: `The test didn't finish: ${err}. ProRes 422 works without it; HEVC needs it.`, button: "Try again" };
  if (checking) return out;
  // Not tested yet: the only green button on this view.
  return { ...out, line: "Not tested yet.", button: `Test this ${word}`, buttonPrimary: true };
}

// ---- Opening the view and coming back ----

/** Where "Why test this Mac?" was pressed: the welcome (or How it works), Settings, or the flow. */
export type WhyCaller = "welcome" | "prefs" | "flow";

export interface WhyNav {
  open: boolean;
  from: WhyCaller | null;
  /** The page's scroll when the view opened, put back on Back. */
  scrollY: number;
}

export const WHY_CLOSED: WhyNav = { open: false, from: null, scrollY: 0 };

export function openWhy(from: WhyCaller, scrollY: number): WhyNav {
  return { open: true, from, scrollY: Math.max(0, scrollY || 0) };
}

/** Back: the view closes; the caller, never changed while it was open, shows again at its scroll. */
export function backFromWhy(nav: WhyNav): { nav: WhyNav; to: WhyCaller | null; scrollY: number } {
  return { nav: WHY_CLOSED, to: nav.from, scrollY: nav.scrollY };
}

// ---- Focus: the view opens at its title, Back returns to the link that opened it ----

/** What focus needs of an element; the DOM's elements have it, and the tests pass plain objects. */
export interface Focusable {
  focus(): void;
  isConnected?: boolean;
  textContent?: string | null;
}

/** What focus needs of the document. */
export interface FocusDoc {
  activeElement: unknown;
  body: unknown;
  querySelectorAll(sel: string): ArrayLike<Focusable>;
}

/** The view's title takes focus when it opens, so a keyboard or screen reader user starts there. */
export function focusWhyTitle(title: Focusable | null): void {
  if (title) title.focus();
}

/** The control that opened the view: what has focus when "Why test this Mac?" is pressed; null when nothing does. */
export function whyOpener(doc: FocusDoc | null): Focusable | null {
  if (!doc) return null;
  const a = doc.activeElement as Focusable | null;
  return a && a !== doc.body && typeof a.focus === "function" ? a : null;
}

/**
 * On Back, focus returns to the control that opened the view; when it is gone (or nothing had focus), to the
 * "Why test this Mac?" link in the body that shows again. Returns what took focus, or null.
 */
export function focusAfterWhy(opener: Focusable | null, doc: FocusDoc | null, label: string): Focusable | null {
  if (opener && opener.isConnected !== false) {
    opener.focus();
    return opener;
  }
  if (!doc) return null;
  const buttons = Array.from(doc.querySelectorAll(".app-body button"));
  const link = buttons.find((b) => (b.textContent || "").trim() === label) || null;
  if (link) link.focus();
  return link;
}
