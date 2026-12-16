/**
 * The "This Mac" section of Settings: the stored test, what each codec is made with and how it plays
 * here, and "Test this Mac again". Also the welcome's test block, the Conform lines before the test, what this
 * computer's hardware plays, and how new HEVC files are made.
 */
import type { Codec, ProbeResult, PictureFormat } from "../../shared/conform/encode";
import { FORMAT_NAMES, encoderFor, playsHere } from "../../shared/conform/encode";
import { PLAIN_CODEC_NAMES } from "../../shared/conform/warnings";
import { clockTime } from "./conform-lines";
import { placeWord } from "./codec-choice";
import type { Place } from "./codec-choice";
import type { ProbeState } from "./useMachine";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "today at 5:20 pm", or "Sun 13 Dec at 5:20 pm" on another day. */
export function checkedWhen(at: Date, now: Date): string {
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  return `${sameDay ? "today" : `${DAYS[at.getDay()]} ${at.getDate()} ${MONTHS[at.getMonth()]}`} at ${clockTime(at)}`;
}

/** The formats HEVC holds; the ones this machine's hardware doesn't make are made in software (encoderFor). */
const HOLDS: PictureFormat[] = ["8bit420", "10bit420", "12bit420", "8bit422", "10bit422", "12bit422"];

/** "a", "a and b", "a, b and c". */
function joined(xs: string[]): string {
  return xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/**
 * The kinds of file this machine makes as HEVC in software, in plain words: "12-bit files" when both chromas of a depth
 * are, "4:2:2 files" when more than one 4:2:2 format is left, else each one by name ("10-bit 4:2:2 files").
 */
export function softwareKinds(probe: ProbeResult): string[] {
  const sw = HOLDS.filter((f) => encoderFor("hevc", f, null, probe).speed === "software");
  const out: string[] = [];
  const left: PictureFormat[] = [];
  for (const depth of ["8", "10", "12"]) {
    const both = sw.indexOf(`${depth}bit420` as PictureFormat) >= 0 && sw.indexOf(`${depth}bit422` as PictureFormat) >= 0;
    if (both) out.push(`${depth}-bit files`);
    else for (const f of sw) if (f.indexOf(`${depth}bit`) === 0) left.push(f);
  }
  const four22 = left.filter((f) => f.indexOf("422") > 0);
  if (four22.length > 1) out.push("4:2:2 files");
  else if (four22.length === 1) out.push(`${FORMAT_NAMES[four22[0]]} files`);
  for (const f of left) if (f.indexOf("420") > 0) out.push(`${f.split("bit")[0]}-bit files`);
  return out;
}

/**
 * One codec's "Makes" line in Settings: ProRes 422 in hardware or software; HEVC in hardware,
 * in hardware except some kinds of file, or in software. Playback is in the rows above it (playsRows).
 */
export function codecMachineLine(codec: Codec, probe: ProbeResult): string {
  const name = PLAIN_CODEC_NAMES[codec];
  if (codec === "prores") return `${name}: ${probe.hardware.prores ? "made in hardware" : "made in software, slower"}.`;
  const hw = HOLDS.some((f) => encoderFor("hevc", f, null, probe).speed === "hardware");
  if (!hw) return `${name}: made in software, slower.`;
  const kinds = softwareKinds(probe);
  if (!kinds.length) return `${name}: made in hardware.`;
  return `${name}: made in hardware, except ${joined(kinds)} in software, slower.`;
}

/** The three HEVC formats the test plays back, in the order of the rows, with the words for each. */
const PLAY_ROWS: Array<[PictureFormat, string]> = [
  ["8bit420", "8-bit HEVC, most phone video"],
  ["10bit420", "10-bit HEVC, iPhone HDR and many cameras"],
  ["10bit422", "10-bit 4:2:2 HEVC, some pro cameras"],
];

/** The mono label above the rows. */
export const PLAYS_LABEL = "Plays smoothly?";

/** What this computer's hardware plays: one row per HEVC format, from the stored test. */
export function playsRows(probe: ProbeResult): string[] {
  const said = { smooth: "plays smoothly", stutter: "may stutter", untested: "not tested" };
  return PLAY_ROWS.map(([f, words]) => `${words}: ${said[playsHere(probe, "hevc", f)]}.`);
}

/** How new HEVC files are made here, for the welcome. */
export function speedLine(probe: ProbeResult, place: Place): string {
  const gear = place === "win" ? "the graphics card" : "the graphics hardware";
  const hw = PLAY_ROWS.map(([f]) => encoderFor("hevc", f, null, probe).speed === "hardware");
  if (hw.every(Boolean)) return `New HEVC files are made by ${gear}, which is fast.`;
  if (hw.some(Boolean)) return `New HEVC files are made by ${gear} where it can, and in software where it can't, which is slower.`;
  return "New HEVC files are made in software here, which is slower. ProRes 422 is fast.";
}

export interface MachineSection {
  /** The fieldset's legend: "This Mac", "This PC". */
  heading: string;
  /** "Apple M1 Max. Tested today at 5:20 pm.", or "Not tested yet." */
  header: string | null;
  /** "Plays smoothly?" rows (playsRows), once tested. */
  playsRows: string[];
  /** The "Makes" lines: ProRes 422, then HEVC. */
  codecLines: string[];
  /** While the test runs (role="status"). */
  status: string | null;
  error: string | null;
  /** Outside Premiere, or no FFmpeg. */
  note: string | null;
  ffmpegLine: string | null;
  /** The test can be run from here. */
  canRecheck: boolean;
  /** The button: "Test this Mac", "Test this Mac again", or "Testing" while it runs. */
  button: string;
  checking: boolean;
}

export interface MachineFacts {
  hasNode: boolean;
  ffmpeg: string | null;
  probe: ProbeResult | null;
  probeState: ProbeState;
  probeError: string | null;
  probeCheckedAt: string | null;
  probeStartedAt: string | null;
  probeStampChanged: boolean;
  probeFromStore: boolean;
  ffmpegLine: string | null;
}

export function machineSection(m: MachineFacts, place: Place, now: Date): MachineSection {
  const word = placeWord(place);
  const out: MachineSection = {
    heading: `This ${word}`, header: null, playsRows: [], codecLines: [], status: null, error: null, note: null,
    ffmpegLine: m.ffmpegLine, canRecheck: false, checking: false, button: `Test this ${word}`,
  };
  if (!m.hasNode) return { ...out, note: "The test runs inside Premiere.", ffmpegLine: null };
  if (!m.ffmpeg) return { ...out, note: "FFmpeg isn't installed yet; the panel needs it to fix clips." };
  out.canRecheck = true;
  out.checking = m.probeState === "checking";
  out.button = out.checking ? "Testing" : m.probe || m.probeState === "failed" ? `Test this ${word} again` : `Test this ${word}`;
  if (m.probe) {
    const again = m.probeStampChanged && !m.probeFromStore ? ", again after the panel, the system or FFmpeg changed" : "";
    const when = m.probeCheckedAt ? ` Tested ${checkedWhen(new Date(m.probeCheckedAt), now)}${again}.` : again ? ` Tested again after the panel, the system or FFmpeg changed.` : "";
    out.header = `${m.probe.machine}.${when}`;
    out.playsRows = playsRows(m.probe);
    out.codecLines = (["prores", "hevc"] as Codec[]).map((c) => codecMachineLine(c, m.probe!));
  } else if (m.probeState === "untested") {
    out.header = "Not tested yet.";
  }
  if (out.checking) out.status = `Testing this ${word}.${m.probeStartedAt ? ` Started at ${clockTime(new Date(m.probeStartedAt))}, done in less than a minute.` : " Done in less than a minute."}`;
  if (m.probeState === "failed" && m.probeError) {
    const err = m.probeError.replace(/[.\s]+$/, "");
    out.error = m.probe ? `The test didn't finish: ${err}. The last good result is kept.` : `The test didn't finish: ${err}. ProRes 422 works without it; HEVC needs it.`;
  }
  return out;
}

/**
 * The test's start line for the Conform step while it runs, or null. `again` is the quiet re-test after the panel,
 * the system or FFmpeg changed.
 */
export function checkingLine(state: ProbeState, startedAt: string | null, place: Place, again = false): string | null {
  if (state !== "checking") return null;
  return `Testing this ${placeWord(place)}${again ? " again after an update" : ""}.${startedAt ? ` Started at ${clockTime(new Date(startedAt))}.` : ""}`;
}

/** The Conform format fieldset's line when this machine was never tested (the welcome was passed without it). */
export function untestedLine(place: Place): string {
  return `This ${placeWord(place)} isn't tested yet. ProRes 422 works now. HEVC needs the test, which takes less than a minute.`;
}

/** The link to the view that explains the test. */
export function whyTestLabel(place: Place): string {
  return `Why test this ${placeWord(place)}?`;
}

// ---- The welcome's test block ----

/** What the test says about 10-bit playback: "unknown" when the result has no playback in it. */
export type TenBitVerdict = "yes" | "partly" | "no" | "unknown";

/** The 10-bit verdict: whether the HEVC formats 10-bit files are made in played back in hardware in the test. */
export function tenBitVerdict(probe: ProbeResult): TenBitVerdict {
  const plays = (f: PictureFormat) => playsHere(probe, "hevc", encoderFor("hevc", f, null, probe).format);
  const p420 = plays("10bit420");
  const p422 = plays("10bit422");
  // Read from playsHere, as the rows and the Conform lines are: a 4:2:0 file not tested is Not known, never No.
  if (p420 === "untested") return p422 === "stutter" ? "no" : "unknown";
  if (p420 === "stutter") return "no";
  return p422 === "smooth" ? "yes" : "partly";
}

/** The 10-bit verdict in plain words, for the Why view's This Mac block. Nothing is asked either way. */
export function tenBitLine(v: TenBitVerdict, place: Place): string {
  const word = placeWord(place);
  if (v === "yes") return `This ${word} plays 10-bit HEVC smoothly. 10-bit files stay 10-bit.`;
  if (v === "partly") return `This ${word} plays most 10-bit HEVC smoothly; 10-bit 4:2:2 camera files may stutter. 10-bit files stay 10-bit.`;
  if (v === "no") return `10-bit HEVC may stutter on this ${word}. 10-bit files still stay 10-bit.`;
  return "Playback of 10-bit video wasn't tested.";
}

/**
 * Step 3's aside over the list when a VFR clip is 10-bit, by the 10-bit verdict; null is not
 * tested or failed. A result with no playback in it reads as not tested.
 */
export function tenBitScanAside(v: TenBitVerdict | null, place: Place): string {
  const word = placeWord(place);
  const lead = "10-bit files hold more shades of color.";
  if (v === "yes") return `${lead} They stay 10-bit, and this ${word} plays them smoothly.`;
  if (v === "partly") return `${lead} They stay 10-bit; some camera files may stutter on this ${word}.`;
  if (v === "no") return `${lead} They stay 10-bit, but may stutter on this ${word}. ProRes 422 plays smoothly.`;
  return `${lead} They stay 10-bit. Test this ${word} to see if they play smoothly.`;
}

export interface WelcomeTestView {
  /** The sentence before the test; null once it is done, or where it can't run. */
  sentence: string | null;
  /** "Test this Mac", "Testing" or "Try again"; null when there is no button. */
  button: string | null;
  /** The one green button on screen, only before the test starts. */
  buttonPrimary: boolean;
  buttonDisabled: boolean;
  /** The status lines (role="status"): the running line, the tested line, the failed line, or the reason it can't run. */
  lines: string[];
  /** Once tested: the "Plays smoothly?" rows (playsRows) under their label, then the speed line. */
  rows: string[];
  rowsLabel: string | null;
  speed: string | null;
  /** The lines are the failed line (red). */
  isError: boolean;
  /** "Why test this Mac?" */
  link: string;
  /** The block's label: "First, test this Mac", or "This Mac" once tested. */
  label: string;
}

/** The welcome's test block, by state. */
export function welcomeTestView(m: MachineFacts, place: Place): WelcomeTestView {
  const word = placeWord(place);
  const out: WelcomeTestView = { sentence: null, button: null, buttonPrimary: false, buttonDisabled: false, lines: [], rows: [], rowsLabel: null, speed: null, isError: false, link: whyTestLabel(place), label: `First, test this ${word}` };
  if (!m.hasNode) return { ...out, lines: ["The test runs inside Premiere."] };
  if (!m.ffmpeg) return { ...out, lines: ["FFmpeg isn't installed, so the test can't run. The panel needs it to make new files."] };
  const sentence = `The panel tests what this ${word} can make and play smoothly. It runs once, takes less than a minute, and the result is saved.`;
  if (m.probeState === "checking") {
    const started = m.probeStartedAt ? ` Started at ${clockTime(new Date(m.probeStartedAt))}, done in less than a minute.` : " Done in less than a minute.";
    return { ...out, sentence, button: "Testing", buttonDisabled: true, lines: [`Testing this ${word}.${started} You can go on while it runs.`] };
  }
  if (m.probe) return { ...out, label: `This ${word}`, lines: ["Tested. The result is saved, so this runs once."], rowsLabel: PLAYS_LABEL, rows: playsRows(m.probe), speed: speedLine(m.probe, place) };
  if (m.probeState === "failed") {
    const err = (m.probeError || "it stopped").replace(/[.\s]+$/, "");
    return { ...out, sentence, button: "Try again", isError: true, lines: [`The test didn't finish: ${err}. ProRes 422 works without it; HEVC needs it.`] };
  }
  if (m.probeState === "untested") return { ...out, sentence, button: `Test this ${word}`, buttonPrimary: true };
  // Not looked at yet (the stored result is read in a moment): the sentence alone.
  return { ...out, sentence };
}
