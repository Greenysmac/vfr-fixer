import { describe, it, expect } from "vitest";
import { runProgress, encodeProgress, timeLeftWords, weightsFromPlans, SWITCHING_LINE, CHECKING_FIRST_LINE, ENCODE_SHARE } from "./time-left";

const t0 = new Date(2026, 11, 15, 13, 29, 0);
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);
const st = (source: string, state: string, fraction = 0) => ({ source, state, fraction });

describe("progress", () => {
  it("weights files by their planned size, and skips the ones left alone", () => {
    expect(encodeProgress([st("a", "relinked"), st("b", "waiting")], { a: 300, b: 100 })).toBeCloseTo(0.75);
    expect(encodeProgress([st("a", "converting", 0.5), st("b", "skipped")], { a: 1, b: 9 })).toBeCloseTo(0.5);
    expect(encodeProgress([st("a", "converted"), st("b", "waiting")], {})).toBeCloseTo(0.5);
    expect(encodeProgress([st("a", "converted"), st("b", "waiting"), st("c", "waiting")], { a: 100 })).toBeCloseTo(1 / 3);
    expect(encodeProgress([st("a", "skipped")])).toBeNull();
  });
  it("takes sizes, else lengths, from the plans", () => {
    expect(weightsFromPlans([
      { source: "a", estimateBytes: 5, details: undefined },
      { source: "b", estimateBytes: 0, details: { durationSec: 7 } as any },
      { source: "c", estimateBytes: 0, details: undefined },
    ])).toEqual({ a: 5, b: 7, c: null });
  });
});

describe("the running line", () => {
  const four = (fr: number) => [st("a", "relinked"), st("b", "converting", fr), st("c", "waiting"), st("d", "waiting")];
  it("says nothing about time in the first 20 seconds", () => {
    const r = runProgress({ stage: "encoding", statuses: four(0.9), startedAt: t0, now: at(15) });
    expect(r.line).toBe("Clip 2 of 4.");
    expect(r.leftMs).toBeNull();
  });
  it("says nothing about time before a tenth of the work is done, however long it has run", () => {
    const r = runProgress({ stage: "encoding", statuses: [st("a", "converting", 0.05), st("b", "waiting")], startedAt: t0, now: at(600) });
    expect(r.line).toBe("Clip 1 of 2.");
  });
  it("then the time left and the clock time it should be done", () => {
    // 3 of 8 quarters done in 60 s: 37.5 percent of the encodes.
    const r = runProgress({ stage: "encoding", statuses: four(0.5), startedAt: t0, now: at(60) });
    expect(r.progress).toBeCloseTo(0.375 * ENCODE_SHARE);
    expect(r.line).toBe("Clip 2 of 4. About 2 minutes left, done near 1:32 pm.");
  });
  it("rounds sensibly", () => {
    expect(timeLeftWords(30000)).toBe("Less than a minute");
    expect(timeLeftWords(70000)).toBe("About a minute");
    expect(timeLeftWords(7.4 * 60000)).toBe("About 7 minutes");
    expect(timeLeftWords(23 * 60000)).toBe("About 25 minutes");
    expect(timeLeftWords(80 * 60000)).toBe("About 1 hour 20 minutes");
    expect(timeLeftWords(118 * 60000)).toBe("About 2 hours");
  });
  it("before the files are listed, and at the project stage", () => {
    expect(runProgress({ stage: "encoding", statuses: null, startedAt: t0, now: at(1) }).line).toBe(CHECKING_FIRST_LINE);
    const p = runProgress({ stage: "project", statuses: four(1), startedAt: t0, now: at(200) });
    expect(p).toEqual({ progress: ENCODE_SHARE, line: SWITCHING_LINE, leftMs: null });
    expect(SWITCHING_LINE).toBe("Switching the project to the new files.");
  });
});
