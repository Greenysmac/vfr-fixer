/**
 * Step 2, Fix: the project choice ("Which project plays the new files?") and the place choice ("Where the new files
 * go"), as plain words with the real project names filled in.
 * Picking either is kept as the setting, the way the codec pick is (withProjectChoice, withPlaceChoice).
 */
import type { PanelSettings } from "../lib/settings";
import type { Layout } from "../../shared/conform/plan";
import { duplicatePath, isConformedCopy } from "../../shared/conform/project";
import { basename, dirname } from "../../shared/conform/paths";
import { isWindowsPath, shownPath } from "../../shared/conform/results";
import { projectName } from "./guide";

/** One line of the small drawing under a choice: which project plays which files, steady or not. */
export interface PlaysLine {
  project: string;
  words: string;
  /** True: steady new files (drawn even). False: the original files, which drift. */
  steady: boolean;
}

export interface ProjectChoiceView {
  /** The setting this choice stands for (PanelSettings.relinkThisProject). */
  relinkThisProject: boolean;
  title: string;
  /** A short tag beside the title ("Safest"), or null. */
  tag: string | null;
  sub: string;
  plays: PlaysLine[];
  chosen: boolean;
  disabled: boolean;
}

export interface ProjectChoices {
  question: string;
  choices: ProjectChoiceView[];
  /** A line under the choices when they can't be changed (a copy already, or an unsaved project), else null. */
  note: string | null;
}

export const PROJECT_QUESTION = "Which project plays the new files?";
export const PLACE_QUESTION = "Where the new files go";

/**
 * The two answers for this project. `projectPath` is "" for a project never saved; `name` is its name in Premiere then
 * (Untitled), else it is read from the path. `exists` says whether a file is on disk (for the copy's free name and to
 * tell a conformed copy).
 *
 * - A normal project: a copy (Safest, the default) or this project.
 * - A project that is already a copy made by VFR Fixer: it is relinked itself, after a backup, whichever is picked
 *   (projectMode), so only that answer is shown.
 * - A project never saved: both answers show, turned off, with a line to save it first; neither a copy nor a backup
 *   can be made without a file.
 */
export function projectChoices(o: { projectPath: string; name?: string; relinkThisProject: boolean; exists: (p: string) => boolean }): ProjectChoices {
  const saved = !!o.projectPath && !!o.projectPath.trim();
  const name = saved ? projectName(o.projectPath) : (o.name ? projectName(o.name) : "") || "this project";
  if (saved && isConformedCopy(o.projectPath, o.exists)) {
    return {
      question: PROJECT_QUESTION,
      choices: [{
        relinkThisProject: true,
        title: `This project, ${name}.`,
        tag: null,
        sub: "It is already a copy made by VFR Fixer, so it plays the new files itself. A backup is saved first.",
        plays: [{ project: name, words: "new files", steady: true }],
        chosen: true,
        disabled: true,
      }],
      note: null,
    };
  }
  const copyName = saved ? projectName(duplicatePath(o.projectPath, o.exists)) : `${name}_linked to CFR media`;
  const disabled = !saved;
  return {
    question: PROJECT_QUESTION,
    choices: [
      {
        relinkThisProject: false,
        title: `A copy. Leave ${name} alone.`,
        tag: "Safest",
        sub: `${name} stays exactly as it is.`,
        plays: [{ project: name, words: "keeps the originals", steady: false }, { project: copyName, words: "new files", steady: true }],
        chosen: !o.relinkThisProject,
        disabled,
      },
      {
        relinkThisProject: true,
        title: `This project, ${name}.`,
        tag: null,
        sub: "You can put the originals back later.",
        plays: [{ project: name, words: "new files", steady: true }],
        chosen: o.relinkThisProject,
        disabled,
      },
    ],
    note: saved ? null : "Save this project first. VFR Fixer needs a saved project to make a copy or a backup.",
  };
}

export interface PlaceChoiceView {
  layout: Layout;
  title: string;
  /** Where exactly, when it is known ("In a new folder, Trip CFR, beside Trip."), else null. */
  sub: string | null;
  chosen: boolean;
  /** The folder of "In one folder", shown as the person's system writes it, or null when none is chosen yet. */
  folder?: string | null;
}

export interface PlaceChoices {
  question: string;
  choices: PlaceChoiceView[];
}

function folderName(p: string): string {
  const clean = p.replace(isWindowsPath(p) ? /[\\/]+$/ : /\/+$/, "");
  return basename(clean) || clean;
}

/**
 * Where the mirror puts the files, said so a person finds them: "<Trip> CFR" is a new folder beside the "Trip"
 * folder the originals are in. `mirrorRoots` are the plan's outputRoots under the mirror layout.
 */
export function mirrorPlaceLine(mirrorRoots: string[]): string | null {
  const roots = mirrorRoots.filter(Boolean);
  if (roots.length === 0) return null;
  if (roots.length > 1) return `In new folders ending in "CFR", beside the folders the original files are in.`;
  const top = folderName(roots[0]);
  const original = top.replace(/ CFR$/, "");
  if (original === top) return `In the folder ${top}, ${shownPath(dirname(roots[0]))}.`;
  return `In a new folder, ${top}, beside the ${original} folder.`;
}

/**
 * The place choices: "Next to the original files" (the mirror layout, the default), "In one folder" (the flat layout,
 * with the folder chosen, if any), and the older "beside" layout (a CFR conform folder inside each original folder)
 * only when it is the stored one, so nobody loses a setting they made.
 */
export function placeChoices(s: Pick<PanelSettings, "layout" | "folder">, mirrorRoots: string[] = []): PlaceChoices {
  const choices: PlaceChoiceView[] = [
    { layout: "mirror", title: "Next to the original files", sub: mirrorPlaceLine(mirrorRoots), chosen: s.layout === "mirror" },
    { layout: "flat", title: "In one folder", sub: s.folder ? null : "Choose the folder.", chosen: s.layout === "flat", folder: s.folder ? shownPath(s.folder) : null },
  ];
  if (s.layout === "beside") {
    choices.push({ layout: "beside", title: "Inside each original folder", sub: "In a folder called CFR conform, in each folder the original files are in.", chosen: true });
  }
  return { question: PLACE_QUESTION, choices };
}

/** The settings after a project choice; the panel saves them, as it does the codec pick. */
export function withProjectChoice(s: PanelSettings, relinkThisProject: boolean): PanelSettings {
  return { ...s, relinkThisProject };
}

/** The settings after a place choice. `folder` is the chosen folder for "In one folder"; the stored one stays otherwise. */
/**
 * A click on one of the Where choices only selects it. "In one folder" with no folder stored stays without one: the
 * Choose button opens the folder window, and the "No folder chosen" stop holds Start fixing until then.
 */
export function pickPlace(s: PanelSettings, layout: Layout): PanelSettings {
  return withPlaceChoice(s, layout);
}

export function withPlaceChoice(s: PanelSettings, layout: Layout, folder?: string): PanelSettings {
  return { ...s, layout, folder: folder !== undefined ? folder : s.folder };
}
