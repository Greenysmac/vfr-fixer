import { describe, it, expect } from "vitest";
import { projectChoices, placeChoices, mirrorPlaceLine, withProjectChoice, withPlaceChoice, PROJECT_QUESTION } from "./fix-choices";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { outputRoots } from "../../shared/conform/plan";

const none = () => false;

describe("which project plays the new files", () => {
  it("a normal project: a copy (safest, the default) or this project, with the real names", () => {
    const v = projectChoices({ projectPath: "/p/Lake Trip.prproj", relinkThisProject: false, exists: none });
    expect(v.question).toBe(PROJECT_QUESTION);
    expect(v.note).toBeNull();
    expect(v.choices.map((c) => [c.title, c.tag, c.sub, c.chosen, c.disabled])).toEqual([
      ["A copy. Leave Lake Trip alone.", "Safest", "Lake Trip stays exactly as it is.", true, false],
      ["This project, Lake Trip.", null, "You can put the originals back later.", false, false],
    ]);
    expect(v.choices[0].plays).toEqual([
      { project: "Lake Trip", words: "keeps the originals", steady: false },
      { project: "Lake Trip_linked to CFR media", words: "new files", steady: true },
    ]);
    expect(v.choices[1].plays).toEqual([{ project: "Lake Trip", words: "new files", steady: true }]);
  });
  it("the stored answer is the chosen one", () => {
    const v = projectChoices({ projectPath: "/p/Lake Trip.prproj", relinkThisProject: true, exists: none });
    expect(v.choices.map((c) => c.chosen)).toEqual([false, true]);
  });
  it("the copy's name is the free one Premiere will open", () => {
    const v = projectChoices({ projectPath: "/p/Lake Trip.prproj", relinkThisProject: false, exists: (p) => p === "/p/Lake Trip_linked to CFR media.prproj" });
    expect(v.choices[0].plays[1].project).toBe("Lake Trip_linked to CFR media 2");
  });
  it("a project that is already a copy is relinked itself, after a backup, whichever is stored", () => {
    const path = "/p/Lake Trip_linked to CFR media.prproj";
    const v = projectChoices({ projectPath: path, relinkThisProject: false, exists: (p) => p === "/p/Lake Trip_linked to CFR media VFR Fixer relinks.json" });
    expect(v.choices).toHaveLength(1);
    expect(v.choices[0]).toMatchObject({ relinkThisProject: true, title: "This project, Lake Trip_linked to CFR media.", chosen: true, disabled: true });
    expect(v.choices[0].sub).toBe("It is already a copy made by VFR Fixer, so it plays the new files itself. A backup is saved first.");
  });
  it("an unsaved project shows both answers turned off and says to save it first", () => {
    const v = projectChoices({ projectPath: "", name: "Untitled", relinkThisProject: false, exists: none });
    expect(v.choices.map((c) => [c.title, c.disabled])).toEqual([["A copy. Leave Untitled alone.", true], ["This project, Untitled.", true]]);
    expect(v.note).toBe("Save this project first. VFR Fixer needs a saved project to make a copy or a backup.");
  });
});

describe("where the new files go", () => {
  it("next to the originals by default, said so a person finds the CFR folder", () => {
    const roots = outputRoots(["/Volumes/M/Trip/a.mp4", "/Volumes/M/Trip/Day 2/b.mp4"], { layout: "mirror", destination: "" });
    const v = placeChoices(DEFAULT_SETTINGS, roots);
    expect(v.question).toBe("Where the new files go");
    expect(v.choices.map((c) => [c.layout, c.title, c.chosen])).toEqual([["mirror", "Next to the original files", true], ["flat", "In one folder", false]]);
    expect(v.choices[0].sub).toBe("In a new folder, Trip CFR, beside the Trip folder.");
    expect(v.choices[1].sub).toBe("Choose the folder.");
  });
  it("files on two drives go to two folders", () => {
    expect(mirrorPlaceLine(["/Volumes/A/Trip CFR", "/Volumes/B/Shoot CFR"])).toBe(`In new folders ending in "CFR", beside the folders the original files are in.`);
    expect(mirrorPlaceLine([])).toBeNull();
  });
  it("one folder shows the folder chosen", () => {
    const v = placeChoices({ layout: "flat", folder: "D:/Fixed" });
    expect(v.choices[1]).toMatchObject({ chosen: true, folder: "D:\\Fixed", sub: null });
  });
  it("the older beside layout shows only when it is the stored one", () => {
    expect(placeChoices({ layout: "mirror", folder: "" }).choices.map((c) => c.layout)).toEqual(["mirror", "flat"]);
    const v = placeChoices({ layout: "beside", folder: "" });
    expect(v.choices.map((c) => [c.layout, c.chosen])).toEqual([["mirror", false], ["flat", false], ["beside", true]]);
  });
  it("picking either keeps it as the setting", () => {
    expect(withProjectChoice(DEFAULT_SETTINGS, true).relinkThisProject).toBe(true);
    expect(withPlaceChoice(DEFAULT_SETTINGS, "flat", "/out")).toMatchObject({ layout: "flat", folder: "/out" });
    expect(withPlaceChoice({ ...DEFAULT_SETTINGS, folder: "/kept" }, "mirror").folder).toBe("/kept");
  });
});
