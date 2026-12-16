/**
 * The codec choice in the Conform step and the per-file questions under it, as plain data for the screen.
 * Two formats, HEVC first and Recommended, and no 10-bit question.
 */
import type { Codec, PictureFormat, ProbeResult, Playback, HevcMode } from "../../shared/conform/encode";
import { outputFormat, FORMAT_NAMES, codecAvailability, encoderFor, playsHere, BITS_PER_PIXEL, FILE_CLASSES } from "../../shared/conform/encode";
import type { Decision, FileChoice, FilePlan } from "../../shared/conform/plan";
import { needsChoice, sourceDepth } from "../../shared/conform/plan";
import { gb, shortNameList, PLAIN_CODEC_NAMES } from "../../shared/conform/warnings";
import type { ProbeState } from "./useMachine";

export type Place = "mac" | "win" | "other";

/** The two formats, in the order the choice shows them. */
export const CODECS: Codec[] = ["hevc", "prores"];

/**
 * The word for this machine in every line people read: "computer", on a Mac and on Windows alike ("Test this
 * computer", "This computer"), with no Mac or PC wording. `place` stays for callers that pick other
 * words by platform (Finder or Explorer).
 */
export function placeWord(_place: Place): string {
  return "computer";
}

/** Which kind of machine this is: from the test when there is one, else from Node, else a Mac. */
export function placeOf(probe: ProbeResult | null, req: ((m: string) => any) | null): Place {
  if (probe) return probe.platform;
  try {
    const os = req ? String(req("os").platform()) : "";
    return os === "win32" ? "win" : os === "darwin" || !os ? "mac" : "other";
  } catch {
    return "mac";
  }
}

/**
 * HEVC whenever it can be made, in hardware or in software: once the test is done. Before the test (or when it failed
 * with no result kept) ProRes 422, the one every machine makes. The "Recommended" tag is on HEVC either way.
 */
export function recommendedCodec(probe: ProbeResult | null): Codec {
  return probe && canMake("hevc", probe) ? "hevc" : "prores";
}

/** True when this machine can make the codec: ProRes always; HEVC once the test is done (in hardware where it keeps the file, else libx265). */
export function canMake(codec: Codec, probe: ProbeResult | null): boolean {
  return codecAvailability(codec, probe).available;
}

/**
 * The codec the choice starts on: the remembered pick if this machine can still make it, otherwise the recommended
 * one. Until the test is done (or when it failed) that is ProRes 422, the one every machine makes.
 */
/**
 * The codec of a run. A pick made on Fix is saved as the setting when the panel can save (`saves`), so the setting is the
 * one truth: a pick kept only in Fix would outlive a later change in Settings, and Scan's line would say ProRes 422 with
 * Small files set. Without a way to save, the pick made here counts.
 */
export function runCodec(picked: Codec | null, s: { codec: Codec; codecPicked: boolean }, probe: ProbeResult | null, saves: boolean): Codec {
  return picked && !saves && canMake(picked, probe) ? picked : preselectedCodec(s, probe);
}

export function preselectedCodec(s: { codec: Codec; codecPicked: boolean }, probe: ProbeResult | null): Codec {
  if (!probe) return "prores";
  if (s.codecPicked && canMake(s.codec, probe)) return s.codec;
  return recommendedCodec(probe);
}

const depthOf = (f: PictureFormat, d?: { bitDepth?: number | null } | null) =>
  f === "444" ? (d && d.bitDepth && d.bitDepth > 8 ? 10 : 8) : f.indexOf("8bit") === 0 ? 8 : f.indexOf("16bit") === 0 ? 16 : f.indexOf("12bit") === 0 ? 12 : 10;
const chromaOf = (f: PictureFormat) => (f === "444" ? 3 : f.indexOf("422") > 0 ? 2 : 1);
const depthWord = (depth: number) => (depth >= 14 ? "14 or 16" : String(depth));

const count = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
const hasLength = (p: FilePlan) => !!p.details && !!p.details.durationSec && p.details.durationSec > 0;

/** The size line for one option: the total for the files that conform, and how many have no length yet. */
export function sizeLine(plans: FilePlan[], detailsLoading: boolean): string {
  const live = plans.filter((p) => !p.skip);
  const known = live.filter(hasLength);
  const unknown = live.length - known.length;
  if (known.length === 0) return detailsLoading ? "Size: working it out." : "Size not known.";
  const bytes = known.reduce((n, p) => n + p.estimateBytes, 0);
  // The figures lean high, so the size reads as a ceiling.
  if (unknown === 0) return `Up to about ${gb(bytes)}.`;
  return `Up to about ${gb(bytes)}, not counting ${count(unknown, "file whose length isn't", "files whose length isn't")} known yet.`;
}

const playbackOf = (probe: ProbeResult, codec: Codec, f: PictureFormat): Playback | undefined => {
  const pb = probe.playback && probe.playback[codec];
  return pb ? pb[f] : undefined;
};

/** The HEVC files that conform and are 10-bit or deeper, by how the test says they play here (playsHere). None before the test. */
function tenBitBy(plans: FilePlan[], probe: ProbeResult | null, how: "stutter" | "untested"): FilePlan[] {
  if (!probe) return [];
  return plans.filter((p) => !p.skip && p.codec === "hevc" && sourceDepth(p.sourceFormat, p.details) >= 10 && playsHere(probe, "hevc", p.format) === how);
}

/**
 * The HEVC files that are 10-bit or deeper and that the test says may stutter here: the format they are made in
 * played back in software. A format the test didn't play (or a stored test with no playback data) isn't counted.
 */
export function tenBitStutters(plans: FilePlan[], probe: ProbeResult | null): FilePlan[] {
  return tenBitBy(plans, probe, "stutter");
}

/**
 * The Scan aside's verdict for these files, or null when none of them may stutter: "no" when every 10-bit file may,
 * "partly" when some do. Judged per file by the format it is made in, never by a kind none of them is.
 */
export function scanTenBitVerdict(plans: FilePlan[], probe: ProbeResult | null): "no" | "partly" | null {
  const seen = new Set<string>();
  const once = plans.filter((p) => (seen.has(p.source) ? false : (seen.add(p.source), true)));
  // 10-bit and 12-bit only: a deeper file is asked about at Fix.
  const tenOrTwelve = (p: FilePlan) => { const d = sourceDepth(p.sourceFormat, p.details); return d >= 10 && d <= 12; };
  const deep = once.filter((p) => !p.skip && p.codec === "hevc" && tenOrTwelve(p));
  const st = tenBitStutters(once, probe).filter(tenOrTwelve).length;
  if (st === 0) return null;
  return st === deep.length ? "no" : "partly";
}

/** The HEVC files that are 10-bit or deeper whose playback here the test didn't try (playsHere "untested"). */
export function tenBitUntested(plans: FilePlan[], probe: ProbeResult | null): FilePlan[] {
  return tenBitBy(plans, probe, "untested");
}

/**
 * Under the HEVC option's playback line while HEVC is picked: the 10-bit files that may stutter here, which stay 10-bit
 * all the same, then the 10-bit files whose playback isn't tested. Null when there are none.
 * A plain aside: ProRes is the other option right below.
 */
export function tenBitStutterLine(plans: FilePlan[], probe: ProbeResult | null, place: Place): string | null {
  const live = plans.filter((p) => !p.skip);
  const ten = tenBitStutters(live, probe);
  const untested = tenBitUntested(live, probe);
  const where = `this ${placeWord(place)}`;
  const lines: string[] = [];
  if (ten.length === 1) lines.push(`1 file is 10-bit and may stutter on ${where}. It stays 10-bit: ${ten[0].name}.`);
  else if (ten.length && ten.length === live.length) lines.push(`Your files are 10-bit and may stutter on ${where}. They stay 10-bit.`);
  else if (ten.length) lines.push(`${ten.length} of ${live.length} files are 10-bit and may stutter on ${where}. They stay 10-bit.`);
  if (untested.length === 1) lines.push(`1 file is 10-bit. Whether it plays smoothly here isn't tested: ${untested[0].name}.`);
  else if (untested.length && untested.length === live.length) lines.push("Your files are 10-bit. Whether they play smoothly here isn't tested.");
  else if (untested.length) lines.push(`${untested.length} of ${live.length} files are 10-bit. Whether they play smoothly here isn't tested.`);
  return lines.length ? lines.join(" ") : null;
}

const SMOOTH_LINE = "Should play smoothly here.";

/** How the new files would play on this machine, from the formats they'd come out in. */
export function playbackLine(codec: Codec, plans: FilePlan[], probe: ProbeResult | null, place: Place): string {
  const live = plans.filter((p) => !p.skip);
  if (codec === "prores") {
    const big = live.some((p) => ((p.details && p.details.width) || 0) * ((p.details && p.details.height) || 0) >= 3840 * 2160);
    return big ? "Plays smoothly on most machines. Needs a fast drive for 4K." : "Plays smoothly on most machines.";
  }
  if (!probe) return "Playback here not tested.";
  const where = `this ${placeWord(place)}`;
  // The test stores how this machine plays each picture format, whoever made the file, so every file is read by the
  // format it comes out in (p.format, Fast or Smaller, slower), as tenBitBy does.
  const formats: PictureFormat[] = live.length ? live.map((p) => p.format) : ["8bit420"];
  const states = formats.map((f) => playbackOf(probe, codec, f));
  if (states.some((s) => s === "software")) {
    return playbackOf(probe, codec, "8bit420") === "hardware"
      ? `May stutter here: ${where} decodes only 8-bit HEVC in hardware.`
      : `May stutter here: ${where} decodes HEVC without hardware help.`;
  }
  if (states.length > 0 && states.every((s) => s === "hardware")) return SMOOTH_LINE;
  return "Playback here not tested.";
}

/**
 * The caution lines under an option, only when they apply: the files HEVC itself can't keep (deeper than 12-bit),
 * which are asked about below. Nothing is asked about 10-bit, color detail or frame size any more.
 */
export function codecNotes(codec: Codec, plans: FilePlan[], _probe: ProbeResult): string[] {
  if (codec === "prores") return [];
  const loses = plans.filter((p) => !!p.decision && (!p.skip || p.choice === "skip"));
  if (!loses.length) return [];
  return [loses.length === 1 ? "1 file loses some color detail. Choose for it under Needs your answer." : `${loses.length} files lose some color detail. Choose for them under Needs your answer.`];
}

export interface CodecOptionView {
  codec: Codec;
  name: string;
  enabled: boolean;
  /** "Recommended" (HEVC, always), or null. */
  tag: string | null;
  tagIsOff: boolean;
  /** Lines 2 to 4 (gloss, size, playback) when the option is on. */
  gloss: string | null;
  size: string | null;
  /** Under the size: how many of the files are made in software here (softwareLine); null when none is. */
  software: string | null;
  playback: string | null;
  /** Under the playback line, HEVC only and only while it is picked: the 10-bit files that may stutter here (tenBitStutterLine). */
  tenBit: string | null;
  /** Line 5: cautions. */
  notes: string[];
  /** HEVC only, while it is picked: Smaller, slower was the pick but isn't offered for these files (SMALLER_GONE_LINE). */
  smallerGone: string | null;
  /** The one line that replaces lines 2 to 5 when the option is off. */
  off: string | null;
}

const GLOSS: Record<Codec, string> = {
  hevc: "Much smaller files that still look like the original. 10-bit files stay 10-bit.",
  prores: "Apple's editing format. The largest files; keeps everything.",
};

export interface ChoiceInput {
  probe: ProbeResult | null;
  probeState: ProbeState;
  place: Place;
  /** The same files planned under each codec (plansByCodec). */
  byCodec: Record<Codec, FilePlan[]>;
  /** File details are still being read, so sizes may come. */
  detailsLoading: boolean;
  /** The codec picked now: the 10-bit line shows only under a picked HEVC. */
  chosen?: Codec;
  /** The How HEVC is made group shows (hevcWaysView): its Fast and Smaller ways carry the size and the software line, not the HEVC option. */
  hevcWaysShown?: boolean;
  /** The stored pick is Smaller, slower and the group is hidden for these files (smallerDropped). */
  smallerDropped?: boolean;
}

/** True when the test found a hardware HEVC encoder the panel uses (an 8-bit 4:2:0 file goes to it). */
export function hasHardwareHevc(probe: ProbeResult | null): boolean {
  return !!probe && encoderFor("hevc", "8bit420", null, probe).speed === "hardware";
}

/** The two options, in order, as the screen shows them. */
export function codecOptionViews(c: ChoiceInput): CodecOptionView[] {
  const word = placeWord(c.place);
  return CODECS.map((codec) => {
    const name = PLAIN_CODEC_NAMES[codec];
    // HEVC is the recommended one always, even before the test, when it is off (the tag points at the test).
    const tag = codec === "hevc" ? "Recommended" : null;
    const base: CodecOptionView = { codec, name, enabled: false, tag, tagIsOff: false, gloss: null, size: null, software: null, playback: null, tenBit: null, notes: [], smallerGone: null, off: null };
    if (!canMake(codec, c.probe)) {
      base.off = c.probeState === "checking" ? `Testing this ${word}. HEVC opens when it ends.` : c.probeState === "failed" ? "The test didn't finish." : `Needs the test of this ${word}.`;
      return base;
    }
    const plans = c.byCodec[codec] || [];
    // While the How HEVC is made group shows, the size is in its Fast and Smaller rows only.
    const size = codec === "hevc" && c.hevcWaysShown ? null : sizeLine(plans, c.detailsLoading);
    const software = codec === "prores"
      ? (c.probe && !c.probe.hardware.prores ? `Made in software on this ${word}, which is slower.` : null)
      : !c.probe ? null : !hasHardwareHevc(c.probe) ? `Made in software on this ${word}, which is slower.` : c.hevcWaysShown ? null : softwareLine(plans);
    // While HEVC is picked, its 10-bit files that may stutter get their own line, and the playback line speaks for the rest.
    const ten = codec === "hevc" && c.chosen === "hevc" ? tenBitStutterLine(plans, c.probe, c.place) : null;
    const named = ten ? tenBitStutters(plans, c.probe).concat(tenBitUntested(plans, c.probe)) : [];
    const rest = ten ? plans.filter((p) => named.indexOf(p) < 0) : plans;
    let playback: string | null = ten && !rest.some((p) => !p.skip) ? null : playbackLine(codec, rest, c.probe, c.place);
    // The rest play smoothly: one line says both, so "Should play smoothly here." never sits over a may-stutter line.
    let tenBit = ten;
    if (ten && playback === SMOOTH_LINE) {
      tenBit = `${ten} The rest should play smoothly.`;
      playback = null;
    }
    return {
      ...base,
      enabled: true,
      software,
      gloss: GLOSS[codec],
      size,
      playback,
      tenBit,
      notes: c.probe ? codecNotes(codec, plans, c.probe) : [],
      smallerGone: codec === "hevc" && c.chosen === "hevc" && c.smallerDropped ? SMALLER_GONE_LINE : null,
    };
  });
}

// ---- How HEVC is made: Fast or Smaller, slower ----

/** The live files' total under each way, over the files whose length is known in both; null when none is. */
function wayTotals(ways: Record<HevcMode, FilePlan[]>): { fast: number; smaller: number } | null {
  const known = (ps: FilePlan[]) => ps.filter((p) => !p.skip && hasLength(p));
  const fast = known(ways.fast);
  const smaller = known(ways.smaller);
  if (!fast.length || fast.length !== smaller.length) return null;
  const sum = (ps: FilePlan[]) => ps.reduce((n, p) => n + p.estimateBytes, 0);
  return { fast: sum(fast), smaller: sum(smaller) };
}

/** True when Smaller, slower's estimate is known and smaller than Fast's: only then is it offered. */
export function smallerSaves(ways: Record<HevcMode, FilePlan[]>): boolean {
  const t = wayTotals(ways);
  return !!t && t.smaller < t.fast;
}

/** The way HEVC is made in this run: the remembered pick while Smaller, slower is offered, otherwise Fast. */
export function effectiveHevcMode(stored: HevcMode | undefined, probe: ProbeResult | null, ways: Record<HevcMode, FilePlan[]>): HevcMode {
  return stored === "smaller" && hasHardwareHevc(probe) && smallerSaves(ways) ? "smaller" : "fast";
}

/**
 * Whether Fix can ever offer Smaller, slower on this machine, for Settings, which has no files to size:
 * hardware HEVC here, and software HEVC smaller than this encoder in some class of file. Judged on 8-bit 4:2:0,
 * the one format measured on every encoder; on an NVIDIA card software is larger in every class, so it isn't offered.
 */
export function smallerEverOffered(probe: ProbeResult | null): boolean {
  if (!probe || !hasHardwareHevc(probe)) return false;
  const hw = BITS_PER_PIXEL.hardware[encoderFor("hevc", "8bit420", null, probe).encoder || ""];
  const sw = BITS_PER_PIXEL.software.libx265;
  if (!hw || !sw) return true;
  return FILE_CLASSES.some((c) => sw[c]["8bit420"] < hw[c]["8bit420"]);
}

/** Under a picked HEVC when Smaller, slower was the pick and these files go back to Fast. */
export const SMALLER_GONE_LINE = "Smaller, slower isn't offered for these files; it wouldn't save space here.";

/**
 * True when the stored pick is Smaller, slower and the How HEVC is made group is hidden for these files: HEVC picked,
 * hardware HEVC here, and Smaller, slower wouldn't be smaller (or its size isn't known).
 */
export function smallerDropped(stored: HevcMode | undefined, probe: ProbeResult | null, ways: Record<HevcMode, FilePlan[]>, chosen: Codec): boolean {
  return stored === "smaller" && chosen === "hevc" && hasHardwareHevc(probe) && !smallerSaves(ways);
}

export interface HevcWayView {
  mode: HevcMode;
  label: string;
  /** What makes it, then its own size: "Made by the graphics hardware. Up to about 3.1 GB." */
  line: string;
  /** Under Fast only: how many files the hardware can't make (softwareLine), or null. */
  software: string | null;
}

export interface HevcWaysView {
  label: string;
  chosen: HevcMode;
  ways: HevcWayView[];
  /**
   * The files' sizes aren't known yet, so whether Smaller, slower saves space isn't either: the group holds its place with
   * both choices off, so the cards under it don't move when the sizes come in.
   */
  pending?: boolean;
}

export const SIZING_LINE = "Sizing the files.";

/**
 * The How HEVC is made group under the HEVC option, or null when it doesn't show: HEVC not picked, no test, no
 * hardware HEVC, or Smaller, slower not smaller (or not known).
 */
export function hevcWaysView(c: { probe: ProbeResult | null; place: Place; ways: Record<HevcMode, FilePlan[]>; detailsLoading: boolean; mode: HevcMode; chosen: Codec }): HevcWaysView | null {
  if (c.chosen !== "hevc" || !c.probe || !hasHardwareHevc(c.probe)) return null;
  const gear = c.place === "win" ? "the graphics card" : "the graphics hardware";
  // Only while the files are still being looked at: a size that stays unknown afterwards hides the group, as before.
  if (c.detailsLoading && smallerEverOffered(c.probe)) {
    return {
      label: "How HEVC is made",
      chosen: c.mode,
      pending: true,
      ways: [
        { mode: "fast", label: "Fast (recommended)", line: SIZING_LINE, software: null },
        { mode: "smaller", label: "Smaller, slower", line: SIZING_LINE, software: null },
      ],
    };
  }
  if (!smallerSaves(c.ways)) return null;
  return {
    label: "How HEVC is made",
    chosen: c.mode,
    ways: [
      { mode: "fast", label: "Fast (recommended)", line: `Made by ${gear}. ${sizeLine(c.ways.fast, c.detailsLoading)}`, software: softwareLine(c.ways.fast) },
      { mode: "smaller", label: "Smaller, slower", line: `Made in software, which takes several times as long. ${sizeLine(c.ways.smaller, c.detailsLoading)}`, software: null },
    ],
  };
}

/**
 * Whether the files that conform in this codec are made in software here (no hardware encoder for them), so they take
 * longer: null when none is, the plain line when all are, the count when some are.
 */
export function softwareLine(plans: FilePlan[]): string | null {
  const live = plans.filter((p) => !p.skip);
  const sw = live.filter((p) => p.speed === "software").length;
  if (sw === 0) return null;
  if (sw === live.length) return "Made in software, which is slower.";
  return `${sw} of ${live.length} files ${sw === 1 ? "is" : "are"} made in software, which is slower.`;
}

/** The 4:4:4 note, lead and text, or null when no file that conforms is 4:4:4. */
export function fullColourNote(plans: FilePlan[]): { lead: string; text: string } | null {
  const full = plans.filter((p) => !p.skip && p.sourceFormat === "444");
  if (full.length === 0) return null;
  const rest = "usually from screen recordings or graphics. Neither format keeps all of it. Most footage looks the same; fine colored text can soften.";
  return {
    lead: "Full color source.",
    text: full.length === 1 ? `${full[0].name} is 4:4:4, full color detail, ${rest}` : `${full.length} files are 4:4:4, full color detail, ${rest}`,
  };
}

/** The red line in the Conform step when the test failed and no earlier result is kept; "Try again" sits after it. */
export function checkFailedLine(error: string, place: Place): string {
  return `The test of this ${placeWord(place)} didn't finish: ${error.replace(/[.\s]+$/, "")}. ProRes 422 still works.`;
}

// ---- Files the chosen encoder can't keep ----

export interface DecisionGroup {
  key: string;
  plans: FilePlan[];
  decision: Decision;
  /** The answer every file in the group has, or null when none or they differ. */
  choice: FileChoice | null;
}

/** The files with a question to show (waiting, or answered), grouped by their question, in the plans' order. */
export function decisionGroups(plans: FilePlan[]): DecisionGroup[] {
  const by = new Map<string, FilePlan[]>();
  for (const p of plans) {
    if (!p.decision || !(needsChoice(p) || !!p.choice)) continue;
    const k = p.decision.groupKey;
    by.set(k, (by.get(k) || []).concat(p));
  }
  return Array.from(by.entries()).map(([key, ps]) => {
    const first = ps[0].choice;
    return { key, plans: ps, decision: ps[0].decision!, choice: first && ps.every((p) => p.choice === first) ? first : null };
  });
}

/** One group split into one group per file, for "Choose for each file". */
export function splitGroup(g: DecisionGroup): DecisionGroup[] {
  return g.plans.map((p) => ({ key: g.key + "\n" + p.source, plans: [p], decision: p.decision!, choice: p.choice }));
}

export interface GroupView {
  /** The file's full name, or the count alone ("50 files"). */
  title: string;
  /** Under a count title: the first two names cut short, then "and 48 more." Null for one file. */
  names: string | null;
  reason: string;
  options: Array<{ choice: FileChoice; label: string; aside: string }>;
}

function groupTitle(ps: FilePlan[]): { title: string; names: string | null } {
  if (ps.length === 1) return { title: ps[0].name, names: null };
  return { title: `${ps.length} files have this question.`, names: `${shortNameList(ps.map((p) => p.name))}.` };
}

/** The quality names Fix uses. */
const QUALITY_NAMES: Record<Codec, string> = { hevc: "Small files (HEVC)", prores: "Editing files (ProRes 422)" };

function groupReason(g: DecisionGroup, probe: ProbeResult | null): string {
  const one = g.plans.length === 1;
  const p = g.plans[0];
  const run = g.decision.runCodec;
  const out = outputFormat(run, p.sourceFormat, probe, p.details);
  const src = FORMAT_NAMES[p.sourceFormat];
  return one
    ? `is ${src}. ${QUALITY_NAMES[run]} would make it ${FORMAT_NAMES[out]}.`
    : `They are ${src}. ${QUALITY_NAMES[run]} would make them ${FORMAT_NAMES[out]}.`;
}


/** A group's question as the screen words it: who, why, and each answer with its size and cost. */
export function groupView(g: DecisionGroup, probe: ProbeResult | null, place: Place): GroupView {
  // Who and what HEVC would make of it, then ProRes 422, HEVC anyway, leave it.
  const one = g.plans.length === 1;
  const p = g.plans[0];
  const total = (codec: Codec) => g.plans.reduce((n, q) => n + ((q.decision && q.decision.options.find((o) => o.codec === codec)) || { estimateBytes: 0 }).estimateBytes, 0);
  const ordered = g.decision.options.slice().sort((a, b) => (a.isRunCodec ? 1 : 0) - (b.isRunCodec ? 1 : 0));
  const options = ordered.map((o) => {
    const size = gb(total(o.codec));
    const name = QUALITY_NAMES[o.codec];
    if (o.isRunCodec) return { choice: o.codec as FileChoice, label: `${name} anyway`, aside: `About ${size}.` };
    return { choice: o.codec as FileChoice, label: name, aside: o.loss ? `About ${size}.` : `Keeps everything. About ${size}.` };
  });
  options.push({ choice: "skip", label: one ? "Leave it as it is" : "Leave them as they are", aside: "" });
  void place;
  return { ...groupTitle(g.plans), reason: groupReason(g, probe), options };
}
