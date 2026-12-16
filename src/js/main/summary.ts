/**
 * Save a summary: a plain-text account of a finished fix, for someone who isn't technical, written next to the
 * project that was scanned and named after it ("Lake Trip VFR Fixer summary.txt"), also when Premiere moved to a
 * copy. It says what was done, with what settings, where the files are, how long it took, how to undo it, and one
 * block per file. A name that is taken gets " (2)", " (3)"; nothing is ever written over.
 */
import { shownVersion } from "../../shared/version.mjs";
import type { RunReport } from "./run-report";
import { doneFacts, tookWords, whereLine, QUALITY_NAMES } from "./run-report";
import { projectName } from "./guide";
import { dirname, join } from "../../shared/conform/paths";
import { gb } from "../../shared/conform/warnings";
import { shownPath } from "../../shared/conform/results";

/** "Lake Trip VFR Fixer summary.txt", " (2)" and so on after the first. Characters no file system takes become "_". */
export function summaryFileName(projectPath: string, n = 1): string {
  const name = projectName(projectPath).replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "Project";
  return `${name} VFR Fixer summary${n > 1 ? ` (${n})` : ""}.txt`;
}

const RESULT_WORDS: Record<string, string> = {
  fixed: "Fixed. Its clips now play the new file.",
  "partly fixed": "Partly fixed. Some of its clips still play the original.",
  failed: "Not fixed.",
  "left alone": "Left as it is.",
  "made, not relinked": "A new file was made, but the clips still play the original.",
};

function dateLine(d: Date): string {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const h = d.getHours();
  const time = `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
  return `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, at ${time}`;
}

/** How to undo this fix, in steps a person can follow. */
export function undoLines(r: RunReport): string[] {
  const name = projectName(r.projectPath);
  const open = projectName(r.openProjectPath);
  if (r.mode === "duplicate") {
    return [
      `${name} was never changed. To go back, close ${open} and open ${name} again.`,
      `Or, with ${open} open, open VFR Fixer and click "Put the originals back". It relinks the clips to the original files.`,
      "Your original files were never changed. You can delete the new files if you don't need them.",
    ];
  }
  const lines = [`With ${name} open, open VFR Fixer and click "Put the originals back". It relinks the clips to the original files.`];
  if (r.backupPath) lines.push(`Or open the backup, ${projectName(r.backupPath)}, which is ${name} as it was before this fix.`);
  lines.push("Your original files were never changed. You can delete the new files if you don't need them.");
  return lines;
}

/** The whole summary as text, lines ended with `eol` ("\n", or "\r\n" on Windows). */
export function summaryText(r: RunReport, eol = "\n", steadyClips = 0): string {
  const name = projectName(r.projectPath);
  const started = new Date(r.startedAt);
  const ended = new Date(r.endedAt);
  const view = doneFacts(r, steadyClips);
  const out: string[] = [];
  out.push(`VFR Fixer ${shownVersion(r.panelVersion)}: what was fixed in ${name}`);
  out.push("");
  out.push(`Date: ${dateLine(started)}.`);
  out.push(`Project fixed: ${name} (${shownPath(r.projectPath)})`);
  out.push(r.projectUnchanged ? `Nothing in ${name} changed.` : r.mode === "duplicate"
    ? `Project that plays the new files: ${projectName(r.openProjectPath)}, a copy (${shownPath(r.openProjectPath)}). ${name} was left as it was.`
    : `Project that plays the new files: ${name} itself.${r.backupPath ? ` A backup was saved first: ${projectName(r.backupPath)} (${shownPath(r.backupPath)}).` : ""}`);
  out.push("");
  out.push(`Result: ${view.heading}.`);
  out.push(`Quality: ${QUALITY_NAMES[r.codec]}${r.codec === "hevc" ? `, made ${r.hevcMode === "smaller" ? "smaller and slower" : "fast"}` : ""}.`);
  out.push(`Where the new files are: ${whereLine(r)}.`);
  if (r.folders.length) for (const f of r.folders) out.push(`  ${shownPath(f)}`);
  out.push(`New files: ${r.newFiles}${r.newBytes !== null ? `, ${gb(r.newBytes)} in all` : ""}.`);
  out.push(`Time taken: ${tookWords(ended.getTime() - started.getTime())}.`);
  for (const f of view.facts) if (f.label === "Left alone" || f.label === "Also") out.push(`${f.label}: ${f.text}`);
  out.push("");
  out.push("How to undo this");
  for (const l of undoLines(r)) out.push(`- ${l}`);
  out.push("");
  out.push("Each file");
  for (const f of r.files) {
    out.push("");
    out.push(f.name);
    if (f.clips.length > 1) out.push(`  Clips: ${f.clips.join(", ")}`);
    out.push(`  Original file: ${shownPath(f.source)}`);
    out.push(`  New file: ${f.output ? shownPath(f.output) : "none"}`);
    out.push(`  Frame rate before: ${f.rateBefore ? `${f.rateBefore} frames per second` : "not known"}`);
    out.push(`  Frame rate after: ${f.rateAfter ? `a steady ${f.rateAfter} frames per second${f.codec ? `, ${QUALITY_NAMES[f.codec]}` : ""}` : "unchanged"}`);
    out.push(`  Result: ${RESULT_WORDS[f.result] || f.result}${f.why && f.result !== "fixed" ? ` ${f.why}` : ""}`);
  }
  out.push("");
  return out.join(eol);
}

export type SaveSummaryResult = { path: string } | { error: string };

/**
 * Writes the summary next to the scanned project. `fs` is Node's fs. Each name is created only if it isn't there
 * (flag "wx"), so nothing is written over; a taken name moves on to " (2)", " (3)". Returns the path, or one plain
 * line on what went wrong.
 */
export function saveSummary(fs: { writeFileSync(p: string, text: string, o: { encoding: "utf8"; flag: string }): void }, r: RunReport, text: string): SaveSummaryResult {
  if (!r.projectPath) return { error: "The project has no file yet, so there's no folder to save the summary in. Save the project first." };
  const dir = dirname(r.projectPath);
  for (let n = 1; n <= 999; n++) {
    const path = join(dir, summaryFileName(r.projectPath, n));
    try {
      fs.writeFileSync(path, text, { encoding: "utf8", flag: "wx" });
      return { path };
    } catch (e: any) {
      if (e && e.code === "EEXIST") continue;
      const why = e && e.code === "EACCES" || e && e.code === "EPERM" ? "there is no permission to write there"
        : e && e.code === "ENOSPC" ? "the drive is full"
        : e && e.code === "ENOENT" ? "the project's folder isn't there any more"
        : e && e.message ? e.message : String(e);
      return { error: `The summary couldn't be saved next to ${projectName(r.projectPath)}: ${why}.` };
    }
  }
  return { error: `The summary couldn't be saved: there are already 999 summaries next to ${projectName(r.projectPath)}.` };
}
