import { describe, it, expect } from "vitest";
import { summaryText, saveSummary, summaryFileName, undoLines } from "./summary";
import type { RunReport } from "./run-report";

const report = (over: Partial<RunReport> = {}): RunReport => ({
  panelVersion: "0.70.0",
  projectPath: "/p/Lake Trip.prproj",
  openProjectPath: "/p/Lake Trip_linked to CFR media.prproj",
  mode: "duplicate",
  backupPath: null,
  startedAt: new Date(2026, 11, 15, 13, 29, 10).toISOString(),
  endedAt: new Date(2026, 11, 15, 13, 31, 51).toISOString(),
  codec: "hevc", hevcMode: "fast", layout: "mirror", folder: "", folders: ["/m/Trip CFR"],
  fixed: 1, partly: 0, failed: 0, left: 1, unticked: 0, newFiles: 1, newBytes: 30e6, clipsFixed: 2,
  mayStutter: [], noMetadata: [], tagsRemoved: 0, stopTooLate: false,
  files: [
    { name: "a.mp4", clips: ["a.mp4", "a copy"], source: "/m/Trip/a.mp4", output: "/m/Trip CFR/a CFR 30.mov", rateBefore: "28.5 on average, varying from 18.4 to 30", rateAfter: "30", codec: "hevc", result: "fixed", why: "2 clips relinked." },
    { name: "b.mp4", clips: ["b.mp4"], source: "/m/Trip/b.mp4", output: null, rateBefore: null, rateAfter: null, codec: null, result: "left alone", why: "It has see-through areas (an alpha channel) the new file would lose, so it's left as it is." },
  ],
  ...over,
});

describe("the summary text", () => {
  it("says what was done in plain words, then one block per file", () => {
    const t = summaryText(report());
    expect(t).toBe([
      "VFR Fixer 0.70: what was fixed in Lake Trip",
      "",
      "Date: Tuesday, December 15, 2026, at 1:29 pm.",
      "Project fixed: Lake Trip (/p/Lake Trip.prproj)",
      "Project that plays the new files: Lake Trip_linked to CFR media, a copy (/p/Lake Trip_linked to CFR media.prproj). Lake Trip was left as it was.",
      "",
      "Result: 2 clips fixed.",
      "Quality: Small files (HEVC), made fast.",
      "Where the new files are: next to the original files, in a new folder, Trip CFR, beside the Trip folder.",
      "  /m/Trip CFR",
      "New files: 1, 30 MB in all.",
      "Time taken: 2 min 41 s.",
      "Left alone: Your original files and 1 file that couldn't be fixed this time (see the list).",
      "",
      "How to undo this",
      "- Lake Trip was never changed. To go back, close Lake Trip_linked to CFR media and open Lake Trip again.",
      "- Or, with Lake Trip_linked to CFR media open, open VFR Fixer and click \"Put the originals back\". It relinks the clips to the original files.",
      "- Your original files were never changed. You can delete the new files if you don't need them.",
      "",
      "Each file",
      "",
      "a.mp4",
      "  Clips: a.mp4, a copy",
      "  Original file: /m/Trip/a.mp4",
      "  New file: /m/Trip CFR/a CFR 30.mov",
      "  Frame rate before: 28.5 on average, varying from 18.4 to 30 frames per second",
      "  Frame rate after: a steady 30 frames per second, Small files (HEVC)",
      "  Result: Fixed. Its clips now play the new file.",
      "",
      "b.mp4",
      "  Original file: /m/Trip/b.mp4",
      "  New file: none",
      "  Frame rate before: not known",
      "  Frame rate after: unchanged",
      "  Result: Left as it is. It has see-through areas (an alpha channel) the new file would lose, so it's left as it is.",
      "",
    ].join("\n"));
    expect(t).not.toMatch(/—|!/);
  });
  it("in place, the undo names Put the originals back and the backup", () => {
    const r = report({ mode: "in-place", openProjectPath: "/p/Lake Trip.prproj", backupPath: "/p/Lake Trip_link to original VFR.prproj" });
    expect(undoLines(r)).toEqual([
      "With Lake Trip open, open VFR Fixer and click \"Put the originals back\". It relinks the clips to the original files.",
      "Or open the backup, Lake Trip_link to original VFR, which is Lake Trip as it was before this fix.",
      "Your original files were never changed. You can delete the new files if you don't need them.",
    ]);
    expect(summaryText(r, "\r\n")).toContain("\r\nProject that plays the new files: Lake Trip itself. A backup was saved first: Lake Trip_link to original VFR (/p/Lake Trip_link to original VFR.prproj).\r\n");
  });
});

describe("saving the summary", () => {
  function fakeFs(existing: string[] = [], fail?: string) {
    const files = new Map<string, string>(existing.map((p) => [p, "old"]));
    return {
      files,
      writeFileSync: (p: string, text: string, o: { flag: string }) => {
        if (fail) { const e: any = new Error("nope"); e.code = fail; throw e; }
        if (o.flag === "wx" && files.has(p)) { const e: any = new Error("exists"); e.code = "EEXIST"; throw e; }
        files.set(p, text);
      },
    };
  }
  it("goes next to the scanned project, named after it, also when a copy was made", () => {
    const fs = fakeFs();
    expect(saveSummary(fs, report(), "hello")).toEqual({ path: "/p/Lake Trip VFR Fixer summary.txt" });
    expect(fs.files.get("/p/Lake Trip VFR Fixer summary.txt")).toBe("hello");
  });
  it("never writes over a summary already there", () => {
    const fs = fakeFs(["/p/Lake Trip VFR Fixer summary.txt", "/p/Lake Trip VFR Fixer summary (2).txt"]);
    expect(saveSummary(fs, report(), "new")).toEqual({ path: "/p/Lake Trip VFR Fixer summary (3).txt" });
    expect(fs.files.get("/p/Lake Trip VFR Fixer summary.txt")).toBe("old");
  });
  it("a failure comes back as one plain line", () => {
    expect(saveSummary(fakeFs([], "EACCES"), report(), "x")).toEqual({ error: "The summary couldn't be saved next to Lake Trip: there is no permission to write there." });
    expect(saveSummary(fakeFs(), report({ projectPath: "" }), "x")).toEqual({ error: "The project has no file yet, so there's no folder to save the summary in. Save the project first." });
  });
  it("names a Windows project's summary the same way", () => {
    expect(summaryFileName("D:\\Jobs\\Lake Trip.prproj")).toBe("Lake Trip VFR Fixer summary.txt");
    expect(summaryFileName("/p/a:b.prproj", 2)).toBe("a_b VFR Fixer summary (2).txt");
  });
});
