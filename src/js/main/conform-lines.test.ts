import { describe, it, expect } from "vitest";
import { softwareEncodersOf } from "../../shared/ffmpeg-notice";
import { fixBytes, ffmpegLine, canRun, RunGate, runningLine, clockTime, stoppedRunLine, errorRunEnd, statusView } from "./conform-lines";

describe("Conform step lines", () => {
  it("Start fixing counts the size of the files made, without files left alone or still waiting for an answer", () => {
    const dec = {} as any;
    const p = (bytes: number, waiting = false, skip: string | null = null) => ({ estimateBytes: bytes, skip, decision: waiting ? dec : null, choice: null }) as any;
    expect(fixBytes([p(1e9), p(2e9)])).toBe(3e9);
    expect(fixBytes([p(1e9), p(5e9, true), p(9e9, false, "no")])).toBe(1e9);
    expect(fixBytes([{ ...p(1e9, true), choice: "hevc" }])).toBe(1e9);
    expect(fixBytes([])).toBe(0);
  });

  it("says which FFmpeg is used", () => {
    const b = { version: "n7.1", release: "7.1", licence: "GPL v3", bundled: true };
    expect(ffmpegLine(b, "/x/bin/mac/ffmpeg")).toBe("FFmpeg 7.1, included with the panel (GPL v3; license and source notice in the panel's bin folder).");
    expect(ffmpegLine({ ...b, bundled: false }, "/opt/homebrew/bin/ffmpeg")).toBe("FFmpeg 7.1 from /opt/homebrew/bin/ffmpeg.");
    expect(ffmpegLine(null, "/opt/homebrew/bin/ffmpeg")).toBe("FFmpeg from /opt/homebrew/bin/ffmpeg.");
  });

  it("names x264 and x265 when the included FFmpeg has them, and x265 alone when that is all it has", () => {
    const b = { version: "n9.1", release: "9.1", licence: "GPL v3", bundled: true, encoders: softwareEncodersOf("--enable-gpl --enable-version3 --enable-libx264 --enable-libx265") };
    expect(ffmpegLine(b, "/x/bin/mac/ffmpeg")).toBe("FFmpeg 9.1 with x264 and x265, included with the panel (GPL v3; license and source notice in the panel's bin folder).");
    expect(softwareEncodersOf("--enable-libx265")).toEqual(["x265"]);
    // A build without x264 says x265 alone: the line reads what the binary has.
    const now = { ...b, encoders: softwareEncodersOf("--enable-gpl --enable-version3 --enable-libx265") };
    expect(ffmpegLine(now, "/x/bin/mac/ffmpeg")).toBe("FFmpeg 9.1 with x265, included with the panel (GPL v3; license and source notice in the panel's bin folder).");
    expect(softwareEncodersOf("--enable-libx2645")).toEqual([]);
  });
});

describe("the gate Conform and Send to Media Encoder share", () => {
  const ok: RunGate = { isCepMode: true, unsaved: false, hasProject: true, hasFfmpeg: true, hasProbe: true, usageLoaded: true, checkingAlpha: false, running: false, otherBusy: false, startable: true };
  it("opens when everything is in place", () => expect(canRun(ok)).toBe(true));
  it("stays shut for each missing condition", () => {
    const shut: Array<Partial<RunGate>> = [{ isCepMode: false }, { unsaved: true }, { hasProject: false }, { hasFfmpeg: false }, { hasProbe: false }, { usageLoaded: false }, { checkingAlpha: true }, { running: true }, { otherBusy: true }, { startable: false }];
    for (const over of shut) expect(canRun({ ...ok, ...over }), JSON.stringify(over)).toBe(false);
  });
});

describe("the Conform step while it runs (UX finding 9)", () => {
  const at = new Date(2026, 11, 12, 14, 14);
  const st = (source: string, state: string) => ({ source, state });
  it("counts the file converting and gives the start time", () => {
    const list = [st("a", "relinked"), st("b", "converted"), st("c", "converting"), st("d", "waiting"), st("e", "waiting"), st("x", "skipped")];
    expect(runningLine("encoding", list, at)).toBe("Converting file 3 of 5. Started at 2:14 pm.");
  });
  it("says the project is being relinked once the files are done", () => {
    expect(runningLine("project", [], at)).toBe("Relinking the project. Started at 2:14 pm.");
  });
  it("clock times read like a person writes them", () => {
    expect(clockTime(new Date(2026, 0, 1, 0, 5))).toBe("12:05 am");
    expect(clockTime(new Date(2026, 0, 1, 12, 0))).toBe("12:00 pm");
    expect(clockTime(new Date(2026, 0, 1, 9, 30))).toBe("9:30 am");
  });
  it("before the list exists it says the files are being checked", () => {
    expect(runningLine("encoding", null, at)).toBe("Checking the files first. Started at 2:14 pm.");
  });
  it("has nothing to say for Media Encoder or when idle", () => {
    expect(runningLine("media-encoder", null, at)).toBeNull();
    expect(runningLine(null, null, at)).toBeNull();
  });
});

describe("after Stop (A15, A16)", () => {
  it("the outcome counts the files kept, and says so plainly when there are none", () => {
    expect(stoppedRunLine(0)).toEqual({ headline: "Stopped. Nothing in the project changed.", text: "No new files were kept.", isError: false });
    expect(stoppedRunLine(1).text).toBe("1 new file is kept on disk.");
    expect(stoppedRunLine(2, ["CFR"]).text).toBe("2 new files are kept in CFR.");
  });
  it("an error says what changed only as far as the run shows it", () => {
    const early = errorRunEnd("FFmpeg is missing.", false, 0);
    expect([early.headline, early.text, early.changed, early.isError, early.report]).toEqual(["Fixing stopped with an error.", "FFmpeg is missing.", "Nothing in the project changed.", true, true]);
    expect(errorRunEnd("x", true, 2).changed).toBe("2 files were relinked before the error; the list shows them.");
    expect(errorRunEnd("x", true, 0).changed).not.toContain("Nothing in the project changed");
  });
  it("the file stopped mid-encode reads Stopped, not failed", () => {
    expect(statusView({ state: "failed", detail: "Stopped.", fraction: 0.4 })).toEqual({ label: "Stopped", className: "is-stopped", detail: "" });
    expect(statusView({ state: "failed", detail: "Disk full", fraction: 0 }).className).toBe("is-failed");
    expect(statusView({ state: "skipped", detail: "Stopped before this file.", fraction: 0 })).toEqual({ label: "skipped", className: "is-skipped", detail: "Stopped before this file." });
    expect(statusView({ state: "converting", detail: "", fraction: 0.42 }).label).toBe("converting 42%");
  });
});

