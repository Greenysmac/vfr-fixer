/**
 * The newcomer's text (0.5.8): the welcome before the first-run questions,
 * the line under the Conform button that says what the run will leave, and
 * the card after a conform that says which project is open, what was left
 * alone and how to go back. Kept apart from React so it can be tested.
 */
import type { ProjectMode } from "../../shared/conform/project";
import type { Layout } from "../../shared/conform/plan";
import { basename } from "../../shared/conform/paths";
import { isWindowsPath, premierePath, shownPath } from "../../shared/conform/results";

const COPY_SUFFIX = "_linked to CFR media";

/** A project's name without its folder or ".prproj". */
export function projectName(path: string): string {
  // A backslash is a folder separator only in a Windows path; on a Mac it can be part of a name.
  return (basename(path) || path).replace(/\.prproj$/i, "");
}

function folderName(path: string): string {
  const trimmed = path.replace(isWindowsPath(path) ? /[\\/]+$/ : /\/+$/, "");
  return basename(trimmed) || path;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The welcome's "Made new" and "Left alone" lists. `name` is the open project's name when exactly one is open. `inPlace`
 * is true when the project is relinked in place: "Relink this project" is chosen, or it is already the CFR copy.
 */
export function welcomeLists(name: string | null, inPlace = false): { made: string[]; kept: string[] } {
  // Relinked in place, after a backup of the project as it is now.
  if (inPlace)
    return {
      made: ["CFR copies of the VFR media files", name ? `A backup of ${name} as it is now, ${name}_link to original VFR` : "A backup of your project as it is now, named with _link to original VFR at the end"],
      kept: ["Your original media files"],
    };
  return {
    made: ["CFR copies of the VFR media files", name ? `A new project, ${name}${COPY_SUFFIX}` : `A new project, named like yours with ${COPY_SUFFIX} at the end`],
    kept: ["Your original media files", name ? `Your original project, ${name}` : "Your original project"],
  };
}

/**
 * The welcome's second paragraph: what the run does to the project. `chosen` is true when it describes the user's own
 * settings (How it works after setup), false on the first run, where it describes the recommended ones.
 */
export function welcomeProjectLine(name: string | null, conformedCopy = false, relinkThisProject = false, chosen = false): string {
  if (name && conformedCopy) return `This panel finds them and makes constant frame rate (CFR) copies. ${name} is already a CFR copy, so it is relinked to the new files after a backup of it as it is now.`;
  if (relinkThisProject) return `This panel finds them and makes constant frame rate (CFR) copies. With your settings, it relinks ${name || "your project"} to the copies after saving a backup of it as it is now.`;
  if (chosen) return "This panel finds them and makes constant frame rate (CFR) copies. With your settings, it saves a new project that uses the copies, and Premiere switches to it.";
  return "This panel finds them and makes constant frame rate (CFR) copies. With the recommended settings, it saves a new project that uses the copies, and Premiere switches to it.";
}

export interface CardRow {
  label: string;
  /** Shown bold before the text. */
  name?: string;
  text: string;
  /** Folders or files the row can show in Finder or Explorer. */
  reveal?: string[];
}

export interface FinishedCard {
  heading: string;
  isError: boolean;
  /** Every file relinked: the Conform step is finished and its controls fold away. */
  allDone: boolean;
  rows: CardRow[];
}

export interface FinishedInput {
  mode: ProjectMode;
  done: number;
  partly: number;
  failed: number;
  /** Files left as they are (clips in sequences not included, alpha, a folder that couldn't be written): still in the list. */
  skipped?: number;
  /**
   * Files left on their originals only because "Also conform the files whose clips are already in sequences" is off.
   * They are not failures and not still to do: with only these left over, the step is finished. Not counted in `skipped`.
   */
  leftAsSet?: number;
  /** The project Premiere has open now, relinked (the copy in duplicate mode). */
  openPath: string;
  /** Duplicate mode: the original project. In place: the backup made first. */
  otherPath: string | null;
  layout: Layout;
  /** The top folders the new files went into. */
  folders: string[];
  stopTooLate?: boolean;
  /** Files relinked whose iPhone metadata tracks (location, camera data) couldn't be added. */
  noMetadata?: string[];
  /** Relinked clips the panel's own tag was taken off. */
  tagsRemoved?: number;
  /** Relinked HEVC files that are 10-bit or deeper and may stutter here (the test didn't play their format in hardware). */
  mayStutter?: string[];
  /** "Mac", "PC" or "computer", for "on this Mac". */
  placeWord?: string;
}

/** The card's row on 10-bit files that may stutter here, or null when there are none. */
export function tenBitRow(names: string[], placeWord = "computer"): CardRow | null {
  if (!names.length) return null;
  return {
    label: "10-bit",
    text: names.length === 1 ? `1 file is 10-bit and may stutter when played on this ${placeWord}: ${names[0]}.` : `${names.length} files are 10-bit and may stutter when played on this ${placeWord}.`,
  };
}

/** The card's row on tags, or null when no tag came off. */
export function tagsRow(n: number): CardRow | null {
  if (!(n > 0)) return null;
  return { label: "Tags", text: `The [VFR] mark was taken off the ${n === 1 ? "1 relinked clip" : `${n} relinked clips`}.` };
}

/** The card after a conform that reached the project. */
export function finishedCard(f: FinishedInput): FinishedCard {
  const open = projectName(f.openPath);
  const other = f.otherPath ? projectName(f.otherPath) : null;
  const skipped = f.skipped || 0;
  const asSet = f.leftAsSet || 0;
  const total = f.done + f.partly + f.failed + skipped + asSet;
  const none = f.done === 0 && f.partly === 0;
  const noMeta = f.noMetadata || [];
  const everyFile = !none && f.partly === 0 && f.failed === 0 && skipped === 0;
  // A file that lost its iPhone metadata is relinked but not finished as asked: the step stays open with a row naming it.
  const allDone = everyFile && noMeta.length === 0;
  const heading = none
    ? "No file was relinked"
    : everyFile && asSet > 0
    ? `${plural(f.done, "file", "files")} fixed. ${asSet} left alone, as set.`
    : everyFile
    ? `${plural(f.done, "file", "files")} fixed`
    : f.done === 0
    ? `${plural(f.partly, "file was", "files were")} only partly relinked`
    : `${f.done} of ${plural(total, "file", "files")} fixed`;
  const rows: CardRow[] = [];
  const mediaRow = (): CardRow => {
    if (f.layout === "beside" || f.folders.length === 0)
      return { label: "New media", text: none ? "Any files that were made are kept in a folder called CFR conform inside each original folder." : `In a folder called CFR conform inside each original folder${f.folders.length > 1 ? ` (${f.folders.length} folders)` : ""}.` };
    return { label: "New media", name: f.folders.map(folderName).join(", "), text: none ? "Any files that were made are kept there." : "", reveal: f.folders.map(shownPath) };
  };

  if (f.mode === "duplicate") {
    rows.push({ label: "Open now", name: open, text: none ? `A copy of ${other || "your project"} with nothing relinked.` : "Its clips play the new files." });
    rows.push(
      none
        ? { label: "Not changed", name: other || "Your original project", text: "and your original media files.", reveal: f.otherPath ? [shownPath(f.otherPath)] : undefined }
        : { label: "Not changed", name: other || "Your original project", text: "It still plays the original files, so its clips still drift there. That is expected. Your original media files are not changed either.", reveal: f.otherPath ? [shownPath(f.otherPath)] : undefined }
    );
    rows.push(mediaRow());
    const ten = tenBitRow(f.mayStutter || [], f.placeWord);
    if (ten) rows.push(ten);
  } else {
    rows.push({ label: "Open now", name: open, text: none ? "Nothing was relinked." : "Its clips play the new files." });
    if (other) rows.push({ label: "Backup from before", name: other, text: "It is the project as it was before this fix.", reveal: [shownPath(f.otherPath!)] });
    rows.push(mediaRow());
    const ten = tenBitRow(f.mayStutter || [], f.placeWord);
    if (ten) rows.push(ten);
    rows.push({ label: "Not changed", text: "Your original media files." });
  }

  const tags = none ? null : tagsRow(f.tagsRemoved || 0);
  if (tags) rows.push(tags);

  // A row with nothing to say is left out: "Still to do" only when something failed or was only partly relinked.
  if (!none && (f.failed || f.partly)) {
    const parts: string[] = [];
    if (f.failed) parts.push(`${plural(f.failed, "file", "files")} failed`);
    if (f.partly) parts.push(`${plural(f.partly, "file was", "files were")} only partly relinked`);
    rows.push({ label: "Still to do", text: `${parts.join(" and ")}. Each one is listed below with the reason. Start fixing tries ${f.failed + f.partly === 1 ? "it" : "them"} again.` });
  }
  if (noMeta.length) rows.push({ label: "iPhone metadata", text: `The location and camera data couldn't be added to ${noMeta.length === 1 ? noMeta[0] : `${noMeta.length} files: ${noMeta.join(", ")}`}. Picture and sound are fine; the list below says why.` });
  if (asSet) rows.push({ label: "Left alone", text: `${plural(asSet, "file", "files")} whose clips are already in sequences. To fix ${asSet === 1 ? "it" : "them"} too, turn on Also fix the files whose clips are already in sequences, below, and run Conform again.` });
  if (skipped) rows.push({ label: "Left as they are", text: `${plural(skipped, "file was", "files were")} left on ${skipped === 1 ? "its original" : "their originals"}, not relinked. The list below says why.` });
  if (f.stopTooLate) rows.push({ label: "Stop", text: "Stop came after the project started changing, so the run finished." });

  if (none) {
    const back = f.mode === "duplicate" && other ? `, or open ${other} to go back` : "";
    rows.push({
      label: "What next",
      text: f.failed
        ? `The list below says why each file failed. Fix that and click Start fixing${back}.`
        : `Nothing failed: the list below says why each file was left on its original${back}.`,
    });
  } else if (f.mode === "duplicate") {
    rows.push({ label: "To undo", text: `Open ${other || "your original project"}. It is as you last saved it. Put the originals back, below, relinks this copy instead.` });
  } else {
    rows.push({ label: "To undo", text: `Click Put the originals back, below. It relinks ${open} to the original files and saves it. The new files stay on disk.` });
  }
  return { heading, isError: none && f.failed > 0, allDone, rows };
}

/** Finder on the Mac, Explorer on Windows. */
export function revealLabel(platform: string): string {
  return platform === "win" ? "Show in Explorer" : "Show in Finder";
}

/**
 * The command that shows `path` in Finder or Explorer. On Windows Node would quote the whole "/select,<path>" argument
 * when the path has a space, and Explorer then opens Documents: the argument is passed verbatim,
 * with the path in quotes, and a folder is opened itself. No shell runs it, so an ampersand or a comma is just a character.
 */
export function revealCommand(platform: string, path: string, isFolder: boolean): { cmd: string; args: string[]; opts: { detached: boolean; stdio: "ignore"; windowsVerbatimArguments?: boolean; shell: false } } {
  if (platform === "win32") {
    // Explorer selects nothing for a path with forward slashes.
    const w = premierePath(path);
    // A trailing backslash would escape the closing quote; a drive root keeps its own.
    const p = /^[A-Za-z]:\\$/.test(w) ? w : w.replace(/\\+$/, "");
    return { cmd: "explorer.exe", args: [isFolder ? `"${p}"` : `/select,"${p}"`], opts: { detached: true, stdio: "ignore", windowsVerbatimArguments: true, shell: false } };
  }
  return { cmd: "open", args: isFolder ? [path] : ["-R", path], opts: { detached: true, stdio: "ignore", shell: false } };
}

/** Shows a file selected, or a folder opened, in Finder or Explorer. */
export function reveal(req: (m: string) => any, path: string): void {
  try {
    const cp = req("child_process");
    let isFolder = false;
    try { isFolder = req("fs").statSync(path).isDirectory(); } catch { isFolder = false; }
    const c = revealCommand(req("os").platform(), path, isFolder);
    cp.spawn(c.cmd, c.args, c.opts).unref();
  } catch {
    // Nothing to show: the link does nothing.
  }
}
