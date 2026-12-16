import { describe, it, expect } from "vitest";
import React from "react";
import { finishedCard, welcomeLists, welcomeProjectLine, projectName, FinishedInput, reveal, revealCommand, tenBitRow } from "./guide";

const base: FinishedInput = {
  mode: "duplicate", done: 12, partly: 0, failed: 0,
  openPath: "/p/Interview_linked to CFR media.prproj", otherPath: "/p/Interview.prproj",
  layout: "mirror", folders: ["/m/Trip CFR"],
};
const row = (c: ReturnType<typeof finishedCard>, label: string) => c.rows.find((r) => r.label === label);

describe("the welcome", () => {
  it("names the copy and the original when one project is open", () => {
    expect(welcomeLists("Interview")).toEqual({
      made: ["CFR copies of the VFR media files", "A new project, Interview_linked to CFR media"],
      kept: ["Your original media files", "Your original project, Interview"],
    });
  });
  it("a project that is already the CFR copy: a backup of it as it is now, no new project", () => {
    const l = welcomeLists("Interview_linked to CFR media", true);
    expect(l.made[1]).toBe("A backup of Interview_linked to CFR media as it is now, Interview_linked to CFR media_link to original VFR");
    expect(l.made.join(" ")).not.toContain("A new project");
    expect(welcomeProjectLine("Interview_linked to CFR media", true)).toContain("is already a CFR copy, so it is relinked to the new files after a backup of it as it is now.");
  });
  it("How it works follows Relink this project after setup", () => {
    expect(welcomeLists("Interview", true).made[1]).toBe("A backup of Interview as it is now, Interview_link to original VFR");
    expect(welcomeProjectLine("Interview", false, true, true)).toBe("This panel finds them and makes constant frame rate (CFR) copies. With your settings, it relinks Interview to the copies after saving a backup of it as it is now.");
    expect(welcomeProjectLine("Interview", false, false, true)).toContain("With your settings, it saves a new project");
  });
  it("says your project otherwise", () => {
    expect(welcomeLists(null).kept[1]).toBe("Your original project");
  });
  it("project names lose the folder and .prproj on either system", () => {
    expect(projectName("C:\\\\Jobs\\\\Show.prproj")).toBe("Show");
    expect(projectName("/p/Show.prproj")).toBe("Show");
  });
});

describe("the card after a conform", () => {
  it("duplicate, all done: the copy is open, the original is untouched, undo is opening the original", () => {
    const c = finishedCard(base);
    expect(c.heading).toBe("12 files fixed");
    expect(c.allDone).toBe(true);
    expect(c.isError).toBe(false);
    expect(row(c, "Open now")).toMatchObject({ name: "Interview_linked to CFR media", text: "Its clips play the new files." });
    expect(row(c, "Not changed")).toMatchObject({ name: "Interview", reveal: ["/p/Interview.prproj"] });
    expect(row(c, "Not changed")!.text).toContain("its clips still drift there. That is expected.");
    expect(row(c, "New media")).toMatchObject({ name: "Trip CFR", reveal: ["/m/Trip CFR"] });
    expect(row(c, "To undo")!.text).toBe("Open Interview. It is as you last saved it. Put the originals back, below, relinks this copy instead.");
  });
  it("files left as they are keep the step open, with a row that says so", () => {
    const c = finishedCard({ ...base, done: 10, skipped: 2 });
    expect(c.allDone).toBe(false);
    expect(c.heading).toBe("10 of 12 files fixed");
    expect(row(c, "Left as they are")!.text).toBe("2 files were left on their originals, not relinked. The list below says why.");
  });
  it("one file reads in the singular", () => {
    expect(finishedCard({ ...base, done: 1 }).heading).toBe("1 file fixed");
  });
  it("in place: the backup row, and Put back is the undo", () => {
    const c = finishedCard({ ...base, mode: "in-place", openPath: "/p/Interview.prproj", otherPath: "/p/Interview_link to original VFR.prproj" });
    expect(row(c, "Open now")).toMatchObject({ name: "Interview", text: "Its clips play the new files." });
    expect(row(c, "Backup from before")).toMatchObject({ name: "Interview_link to original VFR", text: "It is the project as it was before this fix." });
    expect(row(c, "Not changed")!.text).toBe("Your original media files.");
    expect(row(c, "To undo")!.text).toBe("Click Put the originals back, below. It relinks Interview to the original files and saves it. The new files stay on disk.");
  });
  it("partial: N of M, a Still to do row, and the step stays open", () => {
    const c = finishedCard({ ...base, done: 8, failed: 3, partly: 1 });
    expect(c.heading).toBe("8 of 12 files fixed");
    expect(c.allDone).toBe(false);
    expect(row(c, "Still to do")!.text).toBe("3 files failed and 1 file was only partly relinked. Each one is listed below with the reason. Start fixing tries them again.");
  });
  it("nothing relinked after the switch: an error heading and a way back", () => {
    const c = finishedCard({ ...base, done: 0, failed: 4 });
    expect(c.heading).toBe("No file was relinked");
    expect(c.isError).toBe(true);
    expect(row(c, "Open now")!.text).toBe("A copy of Interview with nothing relinked.");
    expect(row(c, "What next")!.text).toBe("The list below says why each file failed. Fix that and click Start fixing, or open Interview to go back.");
    expect(row(c, "To undo")).toBeUndefined();
  });
  it("nothing relinked because every file was left on its original: says so, and nothing failed", () => {
    const c = finishedCard({ ...base, done: 0, failed: 0, skipped: 3 });
    expect(c.heading).toBe("No file was relinked");
    expect(c.isError).toBe(false);
    expect(row(c, "Left as they are")!.text).toBe("3 files were left on their originals, not relinked. The list below says why.");
    expect(row(c, "What next")!.text).toBe("Nothing failed: the list below says why each file was left on its original, or open Interview to go back.");
  });
  it("on Windows the card shows the new media folder and the projects with backslashes, and reveals those", () => {
    const c = finishedCard({ ...base, openPath: "D:\\p\\Show_linked to CFR media.prproj", otherPath: "D:\\p\\Show.prproj", layout: "flat", folders: ["D:/Edit media/out"] });
    expect(row(c, "New media")!.reveal).toEqual(["D:\\Edit media\\out"]);
    expect(row(c, "New media")!.name).toBe("out");
    expect(row(c, "Not changed")!.reveal).toEqual(["D:\\p\\Show.prproj"]);
    const b = finishedCard({ ...base, mode: "in-place", openPath: "D:/p/Show.prproj", otherPath: "D:/p/Show_link to original VFR.prproj", layout: "flat", folders: ["D:/out"] });
    expect(row(b, "Backup from before")!.reveal).toEqual(["D:\\p\\Show_link to original VFR.prproj"]);
  });
  it("on the Mac the card's paths are as they are", () => {
    expect(row(finishedCard({ ...base, layout: "flat", folders: ["/Volumes/Media/CFR"] }), "New media")!.reveal).toEqual(["/Volumes/Media/CFR"]);
  });
  it("a backslash in a Mac name stays in the name", () => {
    expect(projectName("/p/A\\B.prproj")).toBe("A\\B");
    expect(finishedCard({ ...base, folders: ["/m/Trip\\2 CFR"] }).rows.find((r) => r.label === "New media")!.name).toBe("Trip\\2 CFR");
  });
  it("a file that lost its iPhone metadata keeps the step open and is named on the card", () => {
    const c = finishedCard({ ...base, done: 2, noMetadata: ["IMG_1.mov"] });
    expect(c.heading).toBe("2 files fixed");
    expect(c.allDone).toBe(false);
    expect(row(c, "iPhone metadata")!.text).toBe("The location and camera data couldn't be added to IMG_1.mov. Picture and sound are fine; the list below says why.");
  });
  it("only partly relinked files: no 0 of 1", () => {
    expect(finishedCard({ ...base, done: 0, partly: 1 }).heading).toBe("1 file was only partly relinked");
  });
  it("beside the originals: no single folder to show", () => {
    const c = finishedCard({ ...base, layout: "beside", folders: ["/a/CFR conform", "/b/CFR conform", "/c/CFR conform"] });
    expect(row(c, "New media")).toEqual({ label: "New media", text: "In a folder called CFR conform inside each original folder (3 folders)." });
  });
  it("files left alone only because the in-sequences option is off: done, and one row says how to conform them", () => {
    const c = finishedCard({ ...base, done: 5, leftAsSet: 2 });
    expect(c.heading).toBe("5 files fixed. 2 left alone, as set.");
    expect(c.allDone).toBe(true);
    expect(c.isError).toBe(false);
    expect(row(c, "Still to do")).toBeUndefined();
    expect(row(c, "Left as they are")).toBeUndefined();
    expect(row(c, "Left alone")!.text).toBe("2 files whose clips are already in sequences. To fix them too, turn on Also fix the files whose clips are already in sequences, below, and run Conform again.");
  });
  it("left alone as set next to a failure: the step stays open, with both rows", () => {
    const c = finishedCard({ ...base, done: 5, failed: 1, leftAsSet: 2 });
    expect(c.heading).toBe("5 of 8 files fixed");
    expect(c.allDone).toBe(false);
    expect(row(c, "Still to do")!.text).toBe("1 file failed. Each one is listed below with the reason. Start fixing tries it again.");
    expect(row(c, "Left alone")!.text).toContain("2 files whose clips are already in sequences.");
  });
  it("no row ever has an empty subject", () => {
    const inputs: FinishedInput[] = [
      { ...base, done: 5, skipped: 2 },
      { ...base, done: 5, leftAsSet: 2 },
      { ...base, done: 5, leftAsSet: 1, skipped: 1, noMetadata: ["a.mov"] },
      { ...base, done: 0, skipped: 2 },
      { ...base, mode: "in-place", otherPath: null, done: 3, leftAsSet: 2, stopTooLate: true },
    ];
    for (const f of inputs) {
      for (const r of finishedCard(f).rows) {
        expect((r.name || r.text).trim()).not.toBe("");
        expect(r.text.startsWith(".")).toBe(false);
      }
    }
  });
  it("Stop that came too late gets its own row", () => {
    expect(row(finishedCard({ ...base, stopTooLate: true }), "Stop")!.text).toBe("Stop came after the project started changing, so the run finished.");
  });
});

describe("Show in Explorer and Show in Finder", () => {
  const fakeReq = (platform: string, calls: Array<[string, string[]]>) => (m: string): any =>
    m === "os" ? { platform: () => platform } : { spawn: (cmd: string, args: string[]) => { calls.push([cmd, args]); return { unref: () => {} }; } };
  it("Explorer gets the path with backslashes", () => {
    const calls: Array<[string, string[]]> = [];
    reveal(fakeReq("win32", calls), "D:/Edit media/out");
    expect(calls).toEqual([["explorer.exe", ['/select,"D:\\Edit media\\out"']]]);
  });
  it("Finder gets the Mac path as it is", () => {
    const calls: Array<[string, string[]]> = [];
    reveal(fakeReq("darwin", calls), "/Volumes/Media/a\\b");
    expect(calls).toEqual([["open", ["-R", "/Volumes/Media/a\\b"]]]);
  });
});

describe("the 10-bit row", () => {
  it("comes after New media, by name or by count, only when 10-bit files may stutter here; no Made as HEVC row any more", () => {
    const base: FinishedInput = { mode: "duplicate", done: 12, partly: 0, failed: 0, openPath: "/p/Show_linked to CFR media.prproj", otherPath: "/p/Show.prproj", layout: "mirror", folders: ["/m/CFR"] };
    const one = finishedCard({ ...base, mayStutter: ["IMG_0409.MOV"] });
    const labels = one.rows.map((r) => r.label);
    expect(labels.indexOf("10-bit")).toBe(labels.indexOf("New media") + 1);
    expect(one.rows.find((r) => r.label === "10-bit")!.text).toBe("1 file is 10-bit and may stutter when played on this computer: IMG_0409.MOV.");
    expect(tenBitRow(["1.mov", "2.mov", "3.mov", "4.mov"])!.text).toBe("4 files are 10-bit and may stutter when played on this computer.");
    expect(tenBitRow(["a.mov"], "computer")!.text).toBe("1 file is 10-bit and may stutter when played on this computer: a.mov.");
    expect(tenBitRow([])).toBeNull();
    const inPlace = finishedCard({ ...base, mode: "in-place", mayStutter: ["a.mov", "b.mov"], placeWord: "computer" });
    const il = inPlace.rows.map((r) => r.label);
    expect(il.indexOf("10-bit")).toBe(il.indexOf("New media") + 1);
    expect(inPlace.rows.find((r) => r.label === "10-bit")!.text).toBe("2 files are 10-bit and may stutter when played on this computer.");
    expect(finishedCard(base).rows.some((r) => r.label === "10-bit" || r.label === "Made as HEVC")).toBe(false);
  });
});

describe("Show the files on Windows opens the right place", () => {
  it("a file is selected with its path quoted, passed verbatim, with no shell", () => {
    const c = revealCommand("win32", "D:/Shoot, take 2/R&D clips/a CFR 30.mov", false);
    expect(c.cmd).toBe("explorer.exe");
    expect(c.args).toEqual(['/select,"D:\\Shoot, take 2\\R&D clips\\a CFR 30.mov"']);
    expect(c.opts.windowsVerbatimArguments).toBe(true);
    expect(c.opts.shell).toBe(false);
  });
  it("a folder is opened itself", () => {
    expect(revealCommand("win32", "D:\\Fixed & done\\", true).args).toEqual(['"D:\\Fixed & done"']);
    expect(revealCommand("win32", "D:\\", true).args).toEqual(['"D:\\"']);
  });
  it("on the Mac, open -R for a file and open for a folder", () => {
    expect(revealCommand("darwin", "/V/a b.mov", false)).toMatchObject({ cmd: "open", args: ["-R", "/V/a b.mov"] });
    expect(revealCommand("darwin", "/V/out", true).args).toEqual(["/V/out"]);
  });
});
