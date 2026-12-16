import { describe, it, expect } from "vitest";
import { buildRunReport, doneFacts, doneProblems, leftUnplanned, tookLine, tookWords, whereLine } from "./run-report";
import type { RunReportInput } from "./run-report";
import { IN_SEQUENCES_SKIP, MISSING_LINE, CHOSE_SKIP } from "../../shared/conform/plan";
import type { FilePlan } from "../../shared/conform/plan";

const plan = (source: string, output: string, over: Partial<FilePlan> = {}) =>
  ({ source, output, name: source.split("/").pop(), skip: null, codec: "hevc", rate: { label: "30", rate: 30 }, details: { frameRate: 28.5, frameRateMin: 18.4, frameRateMax: 30 }, clipIds: [], ...over }) as unknown as FilePlan;
const row = (id: string, path: string, selected = true) => ({ id, name: path.split("/").pop()!, path, selected, frameRate: "28.5" });

function input(over: Partial<RunReportInput> = {}): RunReportInput {
  const sizes: Record<string, number> = { "/m/Trip CFR/a CFR 30.mov": 30e6, "/m/Trip CFR/b CFR 30.mov": 24e6 };
  return {
    panelVersion: "0.71.0",
    projectPath: "/p/Lake Trip.prproj",
    mode: "duplicate",
    outcome: {
      statuses: [
        { source: "/m/Trip/a.mp4", name: "a.mp4", state: "relinked", detail: "2 clips relinked.", relinkedIds: ["1", "2"] },
        { source: "/m/Trip/b.mp4", name: "b.mp4", state: "relinked", detail: "1 clip relinked." },
      ],
      relinkedProjectPath: "/p/Lake Trip_linked to CFR media.prproj", backup: "/p/Lake Trip.prproj", tagsRemoved: 0,
    },
    plans: [plan("/m/Trip/a.mp4", "/m/Trip CFR/a CFR 30.mov"), plan("/m/Trip/b.mp4", "/m/Trip CFR/b CFR 30.mov")],
    rows: [row("1", "/m/Trip/a.mp4"), row("2", "/m/Trip/a.mp4"), row("3", "/m/Trip/b.mp4"), row("4", "/m/Trip/c.mp4", false)],
    startedAt: new Date(2026, 11, 15, 13, 29, 10),
    endedAt: new Date(2026, 11, 15, 13, 31, 51),
    codec: "hevc", hevcMode: "fast", layout: "mirror", folder: "", folders: ["/m/Trip CFR"],
    mayStutter: [], noMetadata: [],
    sizeOf: (p) => sizes[p] ?? null,
    ...over,
  };
}

describe("the run's record", () => {
  it("counts files and clips, and sizes the new files on disk by fs stat", () => {
    const r = buildRunReport(input());
    expect([r.fixed, r.partly, r.failed, r.left, r.unticked, r.clipsFixed, r.newFiles, r.newBytes]).toEqual([2, 0, 0, 0, 1, 3, 2, 54e6]);
    expect(r.openProjectPath).toBe("/p/Lake Trip_linked to CFR media.prproj");
    expect(r.backupPath).toBeNull();
    expect(r.files[0]).toMatchObject({ name: "a.mp4", clips: ["a.mp4", "a.mp4"], output: "/m/Trip CFR/a CFR 30.mov", rateBefore: "28.5 on average, varying from 18.4 to 30", rateAfter: "30", codec: "hevc", result: "fixed" });
  });
  it("a failed file whose new file isn't on disk adds no size; a skipped one has no new file", () => {
    const r = buildRunReport(input({
      outcome: { statuses: [
        { source: "/m/Trip/a.mp4", name: "a.mp4", state: "failed", detail: "Converted, but no clip relinked." },
        { source: "/m/Trip/b.mp4", name: "b.mp4", state: "skipped", detail: IN_SEQUENCES_SKIP },
      ], relinkedProjectPath: "/p/Lake Trip_linked to CFR media.prproj", backup: "/p/Lake Trip.prproj" },
      sizeOf: () => null,
    }));
    expect([r.fixed, r.failed, r.left, r.newFiles, r.newBytes, r.clipsFixed]).toEqual([0, 1, 1, 0, null, 0]);
    expect(r.files[1]).toMatchObject({ output: null, rateAfter: null, result: "left alone", why: IN_SEQUENCES_SKIP });
  });
});

describe("the Done screen's facts", () => {
  it("in the panel's order, for a copy", () => {
    const v = doneFacts(buildRunReport(input()), 1);
    expect(v.heading).toBe("3 clips fixed");
    expect(v.clean).toBe(true);
    expect(v.facts.map((f) => [f.label, f.text])).toEqual([
      ["New media", "VFR Fixer put 2 new files, 54 MB, next to the original files, in a new folder, Trip CFR, beside the Trip folder."],
      ["Project", "Premiere opened Lake Trip_linked to CFR media, which plays the new files. Lake Trip is unchanged."],
      ["Took", "2 min 41 s, from 1:29 to 1:31 pm."],
      ["Quality", "Small files (HEVC)."],
      ["Left alone", "Your original files, 1 clip you unticked, and 1 clip that was already steady."],
    ]);
    expect(v.facts[0].reveal).toEqual(["/m/Trip CFR"]);
  });
  it("in place, with a partly fixed and a failed file, says each plainly", () => {
    const r = buildRunReport(input({
      mode: "in-place",
      outcome: { statuses: [
        { source: "/m/Trip/a.mp4", name: "a.mp4", state: "relinked", partial: true, detail: "1 clip relinked, 1 couldn't be." , relinkedIds: ["1"] },
        { source: "/m/Trip/b.mp4", name: "b.mp4", state: "failed", detail: "x" },
      ], relinkedProjectPath: "/p/Lake Trip.prproj", backup: "/p/Lake Trip_link to original VFR.prproj", tagsRemoved: 2 },
      layout: "flat", folder: "/Volumes/M/Fixed", mayStutter: ["IMG_2079.MOV"], noMetadata: ["a.mp4"],
    }));
    const v = doneFacts(r);
    expect(v.heading).toBe("1 of 3 clips fixed.");
    expect(v.clean).toBe(false);
    const fact = (l: string) => v.facts.find((f) => f.label === l)!.text;
    expect(fact("New media")).toBe("VFR Fixer put 2 new files, 54 MB, in /Volumes/M/Fixed.");
    expect(fact("Project")).toBe("Lake Trip now plays the new files and is saved. A backup, Lake Trip_link to original VFR, keeps it as it was.");
    expect(fact("Quality")).toBe("Small files (HEVC). IMG_2079.MOV may stutter on this computer.");
    expect(fact("Also")).toBe("1 file failed; the list says why. 1 file is only partly fixed: some of its clips still play the original. The iPhone metadata couldn't be added to a.mp4. The [VFR] mark was taken off 2 clips.");
    // On the card the failed and partly fixed files are in the Didn't go as planned list, so Also doesn't repeat them.
    const onCard = doneFacts(r, 0, true).facts.find((f) => f.label === "Also")!.text;
    expect(onCard).toBe("The iPhone metadata couldn't be added to a.mp4. The [VFR] mark was taken off 2 clips.");
    expect(doneFacts(buildRunReport(input({ outcome: { statuses: [{ source: "/m/Trip/a.mp4", name: "a.mp4", state: "relinked", detail: "" }, { source: "/m/Trip/b.mp4", name: "b.mp4", state: "failed", detail: "x" }], relinkedProjectPath: "/p/Lake Trip_linked to CFR media.prproj", backup: null } })), 0, true).facts.some((f) => f.label === "Also")).toBe(false);
  });
  it("a copy where nothing relinked says so", () => {
    const r = buildRunReport(input({ outcome: { statuses: [{ source: "/m/Trip/a.mp4", name: "a.mp4", state: "failed", detail: "x" }], relinkedProjectPath: "/p/Lake Trip_linked to CFR media.prproj", backup: "/p/Lake Trip.prproj" }, sizeOf: () => null }));
    const v = doneFacts(r);
    expect(v.heading).toBe("No clips fixed.");
    expect(v.clean).toBe(false);
    expect(v.isError).toBe(true);
    expect(v.facts[0].text).toBe("No new files were made.");
    expect(v.facts[1].text).toBe("Premiere opened Lake Trip_linked to CFR media, but none of its clips play new files. Lake Trip is unchanged.");
  });
  it("time taken in plain words", () => {
    expect(tookWords(41000)).toBe("41 s");
    expect(tookWords(120000)).toBe("2 min");
    expect(tookWords(65 * 60000)).toBe("1 h 5 min");
    expect(tookLine(new Date(2026, 11, 15, 11, 50), new Date(2026, 11, 15, 12, 10))).toBe("20 min, from 11:50 am to 12:10 pm.");
    expect(whereLine({ layout: "beside", folder: "", folders: [] })).toBe("in a folder called CFR conform inside each original folder");
  });
});

describe("Done's Took and Left alone", () => {
  it("a run within one minute on the clock says when it finished", () => {
    expect(tookLine(new Date(2026, 11, 15, 16, 20, 5), new Date(2026, 11, 15, 16, 20, 15))).toBe("10 s, finished at 4:20 pm.");
  });
  it("files left in a sequence are counted in clips", () => {
    const r = buildRunReport(input({
      outcome: { statuses: [
        { source: "/m/Trip/a.mp4", name: "a.mp4", state: "done", detail: "" },
        { source: "/m/Trip/b.mp4", name: "b.mp4", state: "skipped", detail: IN_SEQUENCES_SKIP },
      ], relinkedProjectPath: "/p/Lake Trip_linked to CFR media.prproj", backup: null },
    }));
    const left = doneFacts(r).facts.find((f) => f.label === "Left alone")!.text;
    expect(left).toContain("1 clip already used in a sequence");
    expect(left).not.toContain("file already in sequences");
  });
});

describe("every file failed", () => {
  const all = (projectUnchanged: boolean) => buildRunReport(input({
    outcome: { statuses: [{ source: "/m/Trip/a.mp4", name: "a.mp4", state: "failed", detail: "FFmpeg stopped before it finished (code 4294967295)." }], relinkedProjectPath: null, backup: null },
    projectUnchanged,
  }));
  it("Done says no clips fixed, and that nothing in the project changed when the run never reached it", () => {
    const v = doneFacts(all(true), 0, true);
    expect(v.heading).toBe("No clips fixed.");
    expect(v.clean).toBe(false);
    expect(v.facts.find((f) => f.label === "Project")!.text).toBe("Nothing in Lake Trip changed.");
  });
  it("without that proof it says only that no clip plays a new file", () => {
    const v = doneFacts(all(false), 0, true);
    expect(v.facts.find((f) => f.label === "Project")!.text).not.toContain("Nothing in");
  });
});

describe("a run whose only file is gone", () => {
  const gone = { source: "/m/Trip/a.mp4", name: "a.mp4", state: "skipped", detail: MISSING_LINE };
  const report = (projectUnchanged: boolean) => buildRunReport(input({
    outcome: { statuses: [gone], relinkedProjectPath: null, backup: null },
    plans: [plan("/m/Trip/a.mp4", "/m/Trip CFR/a CFR 30.mov", { skip: MISSING_LINE })],
    projectUnchanged,
  }));
  it("ends on Done as no clips fixed, with the file and its reason listed, and Scan again as the next step", () => {
    const v = doneFacts(report(true), 0, true);
    expect(v.heading).toBe("No clips fixed.");
    expect(v.isError).toBe(true);
    expect(v.facts.find((f) => f.label === "Project")!.text).toBe("Nothing in Lake Trip changed.");
    expect(doneProblems([gone])).toEqual({ problems: [{ name: "a.mp4", line: "Left alone. The original file wasn't found." }], retry: [], scanAgain: true });
  });
  it("says nothing in the project changed only when the outcome says so", () => {
    expect(doneFacts(report(false), 0, true).facts.find((f) => f.label === "Project")!.text).not.toContain("Nothing in");
  });
  it("a file that failed is offered again; one that is gone is not", () => {
    const failed = { source: "/m/Trip/b.mp4", name: "b.mp4", state: "failed", detail: "FFmpeg stopped before it finished (code 1)." };
    const d = doneProblems([gone, failed]);
    expect(d.retry).toEqual(["/m/Trip/b.mp4"]);
    expect(d.scanAgain).toBe(false);
    expect(d.problems.map((p) => p.name)).toEqual(["a.mp4", "b.mp4"]);
  });
  it("clips left alone by choice, or because they are in a sequence with the switch off, are not failures", () => {
    for (const detail of [CHOSE_SKIP, IN_SEQUENCES_SKIP, "No clip in the project uses this file any more.", "None of the chosen clips uses this file any more.", "Stopped before this file."]) {
      const s = { source: "/m/x.mp4", name: "x.mp4", state: "skipped", detail };
      expect(leftUnplanned(s)).toBe(false);
      expect(doneProblems([s])).toEqual({ problems: [], retry: [], scanAgain: false });
    }
    const asSet = buildRunReport(input({
      outcome: { statuses: [{ source: "/m/Trip/a.mp4", name: "a.mp4", state: "skipped", detail: IN_SEQUENCES_SKIP }], relinkedProjectPath: null, backup: null },
      projectUnchanged: true,
    }));
    expect(doneFacts(asSet, 0, true).isError).toBe(false);
  });
});
