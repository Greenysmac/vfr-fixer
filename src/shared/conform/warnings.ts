/**
 * Every warning the conform shows before the run, each with a bold lead. Some of the
 * warnings can be turned off in settings: the stops
 * and "Clips in sequences" are always on; the rest each have a checkbox in
 * Settings (WARNING_GROUPS), and a turned-off group isn't shown.
 */
import type { FilePlan } from "./plan";
import { volumeOf, needsChoice } from "./plan";
import { onSystemDrive, basename } from "./paths";
import { keepsIphoneMetadata } from "./container";
import { lossLine } from "./encode";
import type { Codec } from "./encode";
import type { ProjectMode } from "./project";

/** A checkbox in Settings. One group can cover several warning ids. */
export interface WarningGroup {
  key: string;
  label: string;
  covers: (id: string) => boolean;
}

export const WARNING_GROUPS: WarningGroup[] = [
  { key: "drive", label: "ProRes on the start-up drive", covers: (id) => id === "drive" },
  { key: "speed", label: "Speed changes", covers: (id) => id === "speed" },
  { key: "multicam", label: "Multicam", covers: (id) => id === "multicam" },
  { key: "merged-project", label: "Merged clips", covers: (id) => id === "merged-project" },
  { key: "after-effects", label: "After Effects", covers: (id) => id === "after-effects" },
  { key: "project", label: "Two projects", covers: (id) => id === "project" },
  { key: "loss", label: "Quality lost in encoding", covers: (id) => id.indexOf("loss:") === 0 },
];

/** The one "Quality lost in encoding" warning of a run. */
export const LOSS_ID = "loss:run";

export interface Warning {
  id: string;
  /** Shown in bold, ahead of the text. */
  lead: string;
  text: string;
  /** "stop": the run can't start until it's fixed. */
  level: "caution" | "stop";
  canTurnOff: boolean;
}

/** New media per drive, with that drive's free space (null: unknown). */
export interface DriveSpace {
  drive: string;
  needBytes: number;
  freeBytes: number | null;
}

export interface WarningInput {
  plans: FilePlan[];
  /** Files left alone because they have an alpha channel (the plans with alpha: true). */
  alphaPlans?: FilePlan[];
  space: DriveSpace[];
  platform: "mac" | "win" | "other";
  afterEffectsComps: number;
  /** Merged clips in the project (from getClipUsage). */
  mergedClips?: number;
  mode: ProjectMode;
  /** The flat layout is chosen but no folder is. */
  noFolder?: boolean;
  /** The open project is already a conformed copy (its name ends in "_linked to CFR media"). */
  conformedCopy?: boolean;
  /** The Mac metadata helper (vfr-addmeta) is installed, so iPhone location and camera tracks can be put back. Missing counts as not installed. */
  addMetadata?: boolean;
  /** WARNING_GROUPS keys the user turned off in Settings. */
  turnedOff?: string[];
  /** Why the run's codec became ProRes 422 on this machine (runCodecNote), or null. Said once, as a warning. */
  codecNote?: string | null;
}

export function gb(bytes: number): string {
  const g = bytes / 1e9;
  return g >= 10 ? `${Math.round(g)} GB` : g >= 1 ? `${g.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** "Media" for /Volumes/Media, "drive D:" on Windows, "the start-up drive" otherwise. */
export function driveName(drive: string): string {
  if (drive.indexOf("/Volumes/") === 0) return drive.substring("/Volumes/".length);
  if (/^[A-Za-z]:$/.test(drive)) return drive.toUpperCase() === "C:" ? "the start-up drive" : `drive ${drive.toUpperCase()}`;
  return "the start-up drive";
}

/** New media per drive, from the plan's outputs. */
export function needByDrive(plans: FilePlan[]): Array<{ drive: string; needBytes: number; sample: string }> {
  const by = new Map<string, { drive: string; needBytes: number; sample: string }>();
  for (const p of plans) {
    if (p.skip) continue;
    const d = volumeOf(p.output);
    const e = by.get(d) || { drive: d, needBytes: 0, sample: p.output };
    e.needBytes += p.estimateBytes;
    by.set(d, e);
  }
  return Array.from(by.values());
}

export function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}

/** A name cut to `max` characters with an ellipsis in the middle, so the start and the extension both show. */
export function cutMiddle(name: string, max = 40): string {
  if (name.length <= max) return name;
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return `${name.slice(0, head).replace(/\s+$/, "")}\u2026${name.slice(name.length - tail).replace(/^\s+/, "")}`;
}

/** Up to two names, each cut to 40 characters, then "and 48 more" for the rest. No full stop. */
export function shortNameList(names: string[]): string {
  const cut = names.slice(0, 2).map((x) => cutMiddle(x));
  return names.length <= 2 ? joinAnd(cut) : `${cut.join(", ")} and ${names.length - 2} more`;
}

/** Codec names as the screens say them. */
export const PLAIN_CODEC_NAMES: Record<Codec, string> = { prores: "ProRes 422", hevc: "HEVC" };

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function buildWarnings(w: WarningInput): Warning[] {
  const off = WARNING_GROUPS.filter((g) => (w.turnedOff || []).indexOf(g.key) >= 0);
  return buildAll(w).filter((x) => !(x.canTurnOff && off.some((g) => g.covers(x.id))));
}

function buildAll(w: WarningInput): Warning[] {
  const live = w.plans.filter((p) => !p.skip);
  const out: Warning[] = [];
  const prores = live.some((p) => p.codec === "prores");

  if (w.codecNote) {
    out.push({ id: "no-hardware", level: "caution", canTurnOff: false, lead: "No hardware encoder.", text: w.codecNote });
  }
  if (w.noFolder) {
    out.push({ id: "no-folder", level: "stop", canTurnOff: false, lead: "No folder chosen.", text: "Choose one under Where the new files go." });
  }
  for (const s of w.space) {
    if (s.freeBytes === null) continue;
    if (s.needBytes > s.freeBytes * 0.95) {
      out.push({ id: `no-room:${s.drive}`, level: "stop", canTurnOff: false, lead: "Not enough room.",
        text: `About ${gb(s.needBytes)} of new media won't fit on ${driveName(s.drive)}, which has ${gb(s.freeBytes)} free. Pick another place under Where the new files go, or fix fewer clips.` });
    } else if (s.needBytes > s.freeBytes * 0.5) {
      out.push({ id: `tight:${s.drive}`, level: "caution", canTurnOff: false, lead: "Space is tight.",
        text: `About ${gb(s.needBytes)} of new media leaves ${gb(s.freeBytes - s.needBytes)} free on ${driveName(s.drive)}.` });
    }
  }
  if (prores && live.some((p) => onSystemDrive(p.output))) {
    out.push({ id: "drive", level: "caution", canTurnOff: true, lead: "ProRes on the start-up drive.",
      text: "ProRes files are large; a separate media drive is recommended. Pick one under Where the new files go." });
  }
  const alpha = w.alphaPlans || [];
  if (alpha.length > 0) {
    const names = alpha.map((p) => basename(p.source));
    const drop = "which ProRes 422 and HEVC both drop.";
    const list = names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : joinAnd(names);
    out.push({ id: "alpha", level: "caution", canTurnOff: false, lead: "Alpha channel.",
      text: alpha.length === 1 ? `${names[0]} has an alpha channel, ${drop} It's left as it is.` : `${alpha.length} files have an alpha channel, ${drop} They're left as they are: ${list}.` });
  }
  const unchecked = w.plans.filter((p) => p.alphaUnchecked);
  if (unchecked.length > 0) {
    const names = unchecked.map((p) => basename(p.source));
    const list = names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : joinAnd(names);
    out.push({ id: "alpha-unchecked", level: "caution", canTurnOff: false, lead: "Alpha check failed.",
      text: unchecked.length === 1 ? `FFmpeg couldn't check ${names[0]} for an alpha channel. It's left as it is. Scan again to retry.` : `FFmpeg couldn't check ${unchecked.length} files for an alpha channel. They're left as they are: ${list}. Scan again to retry.` });
  }
  const listOf = (ps: FilePlan[]) => {
    const names = ps.map((p) => basename(p.source));
    return names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : joinAnd(names);
  };
  const dropped = live.filter((p) => p.droppedStreams.length > 0);
  // What the copy keeps (ffmpegArgs, vfr-addmeta): the first picture stream, every audio stream (spatial audio included),
  // timecode and the file's tags, on every platform. iPhone location and camera tracks (timed metadata, mebx) are put back
  // only by the Mac helper, and only into a .mov copy (keepsIphoneMetadata); without it (Windows, or the helper missing)
  // or in an .mp4, .m4v or .mkv copy there are none. Subtitles, captions, other data tracks, attachments and further
  // picture streams are dropped on every path (droppedStreams in alpha.ts).
  const metaKept = w.platform !== "win" && w.addMetadata === true;
  const metaLost = live.filter((p) => !!p.details && p.details.timedMetadataTracks > 0 && !(metaKept && keepsIphoneMetadata(p)));
  if (dropped.length > 0 || metaLost.length > 0) {
    const parts: string[] = [];
    if (dropped.length > 0) {
      // The kinds this run really drops, each once, as the probe named them: "Subtitles and captions".
      const kinds: string[] = [];
      for (const p of dropped) for (const k of p.droppedStreams) if (kinds.indexOf(k) < 0) kinds.push(k);
      const what = joinAnd(kinds);
      parts.push(`${what.charAt(0).toUpperCase()}${what.slice(1)} aren't carried into the new files of ${listOf(dropped)}.`);
    }
    if (metaLost.length > 0) parts.push(`iPhone location and camera details aren't carried into the new files of ${listOf(metaLost)}.`);
    // Only iPhone metadata lost (Windows, or the Mac without the helper): lead with that, as the finished card does.
    out.push({ id: "extra-tracks", level: "caution", canTurnOff: false, lead: dropped.length > 0 ? "Extra tracks." : "iPhone metadata.", text: parts.join(" ") });
  }
  const inUse = live.filter((p) => p.inUse);
  if (inUse.length > 0) {
    out.push({ id: "in-use", level: "caution", canTurnOff: false, lead: "Clips in sequences.",
      text: `${n(inUse.length, "file has", "files have")} clips already in sequences. Edits are expected to stay where they are; speed changes, multicam, merged clips and After Effects may not match.` });
  }
  const noted = (what: string) => live.filter((p) => p.usageNotes.indexOf(what) >= 0).length;
  const speed = noted("used with a speed change");
  if (speed) out.push({ id: "speed", level: "caution", canTurnOff: true, lead: "Speed changes.", text: `${n(speed, "file is", "files are")} used with a speed change, which may not match if the frame count changes.` });
  const mc = noted("in a multicam source");
  if (mc) out.push({ id: "multicam", level: "caution", canTurnOff: true, lead: "Multicam.", text: `${n(mc, "file is an angle", "files are angles")} in a multicam source sequence. Positions hold; check sync between angles after fixing.` });
  if (w.afterEffectsComps > 0) out.push({ id: "after-effects", level: "caution", canTurnOff: true, lead: "After Effects.", text: `${n(w.afterEffectsComps, "comp", "comps")} in this project use these clips inside the .aep file. VFR Fixer doesn't reach them, so they keep the original files.` });
  // Premiere can't say which files a merged clip holds, so this is a project-wide count.
  const mergedClips = w.mergedClips || 0;
  if (mergedClips > 0) out.push({ id: "merged-project", level: "caution", canTurnOff: true, lead: "Merged clips.", text: `This project has ${n(mergedClips, "merged clip", "merged clips")}. They keep playing the original files; Premiere doesn't let them be relinked. Merge them again from the new files.` });
  // One warning for the whole run (UX finding 11): the files are grouped by what they lose, each group named once.
  const lossGroups = new Map<string, string[]>();
  // A file still waiting for its answer is left out until it is answered (the question says what it would lose).
  const settled = live.filter((p) => !needsChoice(p));
  for (const p of settled) {
    // The loss for the codec this file is actually made in (a 4:4:4 source loses chroma in ProRes 422 too).
    const loss = lossLine(p.sourceFormat, p.format);
    if (!loss) continue;
    const what = `${loss} in ${PLAIN_CODEC_NAMES[p.codec]}`;
    lossGroups.set(what, (lossGroups.get(what) || []).concat(p.name));
  }
  if (lossGroups.size > 0) {
    const parts: string[] = [];
    lossGroups.forEach((names, what) => {
      parts.push(`${n(names.length, "file", "files")}: ${what}: ${shortNameList(names)}.`);
    });
    out.push({ id: LOSS_ID, level: "caution", canTurnOff: true, lead: "Quality lost in encoding.", text: parts.join(" ") });
  }
  const askRate = live.filter((p) => !p.rate);
  if (askRate.length) out.push({ id: "rate", level: "stop", canTurnOff: false, lead: "Rate needed.", text: `${n(askRate.length, "file has", "files have")} no clear frame rate. Choose one for each above.` });
  const undecided = live.filter(needsChoice);
  if (undecided.length) out.push({ id: "decide", level: "stop", canTurnOff: false, lead: "Choice needed.", text: `${n(undecided.length, "file needs", "files need")} a choice above.` });
  out.push(w.conformedCopy
    ? { id: "project", level: "caution", canTurnOff: true, lead: "Two projects.", text: "This project is already a copy made by VFR Fixer, so it plays the new files itself; a backup keeps the original files." }
    : w.mode === "duplicate"
    ? { id: "project", level: "caution", canTurnOff: true, lead: "Two projects.", text: "When it's done you'll have this project, still on the original files, and a copy that plays the new files. Premiere switches to the copy." }
    : { id: "project", level: "caution", canTurnOff: true, lead: "Two projects.", text: "When it's done this project plays the new files, and a backup keeps the original files." });
  return out;
}

export function canStart(warnings: Warning[]): boolean {
  return !warnings.some((w) => w.level === "stop");
}
