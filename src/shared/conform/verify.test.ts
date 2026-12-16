import { describe, it, expect } from "vitest";
import { verifyOutput, startShifts, metadataShifts, syncShifts, NO_LENGTH_LINE, referenceLength } from "./verify";
import { rateByLabel } from "./rates";
import type { MediaDetails } from "../types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 30, frameRateOriginal: null, frameRateMin: null, frameRateMax: null, frameRateMode: "CFR",
  frameCount: 207, durationSec: 6.9, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const rate = { ...rateByLabel("30")!, from: "average" as const };
const base = { source: md({ frameRateMode: "VFR", durationSec: 6.9 }), output: md(), rate, format: "8bit420" as const };

describe("the check reads the sound too", () => {
  it("fails an output with fewer audio streams than the source, in plain words", () => {
    expect(verifyOutput({ ...base, sourceAudio: 2, outputAudio: 1 })).toEqual(["the sound did not come through: it has 1 audio track and the original has 2"]);
    expect(verifyOutput({ ...base, sourceAudio: 1, outputAudio: 0 })).toEqual(["the sound did not come through: it has 0 audio tracks and the original has 1"]);
  });
  it("passes equal or more streams, a silent source, and counts it could not read", () => {
    expect(verifyOutput({ ...base, sourceAudio: 2, outputAudio: 2 })).toEqual([]);
    expect(verifyOutput({ ...base, sourceAudio: 1, outputAudio: 2 })).toEqual([]);
    expect(verifyOutput({ ...base, sourceAudio: 0, outputAudio: 0 })).toEqual([]);
    expect(verifyOutput({ ...base, sourceAudio: 1, outputAudio: null })).toEqual([]);
    expect(verifyOutput(base)).toEqual([]);
  });
});

describe("the check needs the new file's length", () => {
  it("fails an output with no readable duration when the source has one", () => {
    expect(verifyOutput({ ...base, output: md({ durationSec: null }) })).toEqual(["its length can't be read, and the original runs 6.900 s"]);
  });
  it("falls back to the frame count over the rate when the source has no duration", () => {
    const source = md({ frameRateMode: "VFR", durationSec: null, frameCount: 207, frameRate: 30 });
    expect(referenceLength(source)).toBeCloseTo(6.9, 5);
    expect(verifyOutput({ ...base, source, output: md({ durationSec: 6.9 }) })).toEqual([]);
    // A copy that is half the length fails against that reference.
    expect(verifyOutput({ ...base, source, output: md({ durationSec: 3.4 }) })[0]).toMatch(/^it runs 3\.400 s against the original's 6\.900 s/);
    expect(verifyOutput({ ...base, source, output: md({ durationSec: null }) })).toEqual(["its length can't be read, and the original runs 6.900 s"]);
  });
  it("fails when no reference length can be found at all", () => {
    const none = md({ frameRateMode: "VFR", durationSec: null, frameCount: null });
    expect(verifyOutput({ ...base, source: none, output: md({ durationSec: 6.9 }) })).toEqual([NO_LENGTH_LINE]);
    expect(verifyOutput({ ...base, source: none, output: md({ durationSec: null }) })).toEqual([NO_LENGTH_LINE]);
    expect(verifyOutput({ ...base, source: undefined })).toEqual([NO_LENGTH_LINE]);
    expect(NO_LENGTH_LINE).toBe("couldn't confirm the copy is the full length");
  });
});

describe("start times", () => {
  const at = (v: number, a: number) => md({ trackStarts: [{ kind: "Video", startSec: v }, { kind: "Audio", startSec: a }] });
  it("passes streams that start where they did, within one frame", () => {
    expect(startShifts(at(0, 0.08), at(0, 0.08), 1 / 30)).toEqual([]);
    expect(startShifts(at(0, 0.08), at(0, 0.1), 1 / 30)).toEqual([]);
  });
  it("catches audio that moved 80 ms early", () => {
    expect(startShifts(at(0, 0.08), at(0, 0), 1 / 30)).toEqual(["the sound track moved from 0.080 s to 0.000 s"]);
  });
  it("catches picture that moved, and compares the second sound track with the second", () => {
    const b = md({ trackStarts: [{ kind: "Video", startSec: 0.5 }, { kind: "Audio", startSec: 0 }, { kind: "Audio", startSec: 0.2 }] });
    const a = md({ trackStarts: [{ kind: "Video", startSec: 0 }, { kind: "Audio", startSec: 0 }, { kind: "Audio", startSec: 0 }] });
    expect(startShifts(b, a, 1 / 30)).toEqual(["the picture track moved from 0.500 s to 0.000 s", "the sound track 2 moved from 0.200 s to 0.000 s"]);
  });
  it("compares nothing when either side has no start times", () => {
    expect(startShifts(md(), at(0, 0), 1 / 30)).toEqual([]);
    expect(startShifts(undefined, undefined, 1 / 30)).toEqual([]);
  });
});

describe("sound against picture, source against the FFmpeg copy", () => {
  const at = (v: number, a: number, a2?: number) => md({ trackStarts: [{ kind: "Video", startSec: v }, { kind: "Audio", startSec: a }, ...(a2 === undefined ? [] : [{ kind: "Audio" as const, startSec: a2 }])] });
  const src = (d: MediaDetails) => ({ ...base, source: { ...d, frameRateMode: "VFR", durationSec: 6.9 } });
  it("fails a copy where the sound moved by more than a frame against the picture", () => {
    const p = verifyOutput({ ...src(at(0, 0.1)), output: at(0, 0.25) });
    expect(p).toHaveLength(1);
    expect(p[0]).toBe("the sound is out of step with the picture: it starts 0.100 s after the picture in the original and 0.250 s after it in the copy");
  });
  it("passes when everything moved together, as a timecode start does", () => {
    expect(verifyOutput({ ...src(at(3600, 3600.1)), output: at(0, 0.1) })).toEqual([]);
  });
  it("passes a shift under one frame, and sources with no start times", () => {
    expect(verifyOutput({ ...src(at(0, 0.1)), output: at(0, 0.12) })).toEqual([]);
    expect(verifyOutput(base)).toEqual([]);
  });
  it("names the second sound track", () => {
    expect(syncShifts(at(0, 0, 0.2), at(0, 0, 0.5), 1 / 30)).toEqual(["the sound track 2 is out of step with the picture: it starts 0.200 s after the picture in the original and 0.500 s after it in the copy"]);
  });
});

describe("metadata track starts", () => {
  const d = (m: number[]) => md({ metadataOffsets: m });
  it("compares each metadata track with the picture of its own file", () => {
    expect(metadataShifts(d([0.08]), d([0.08]), 1 / 30)).toEqual([]);
  });
  it("catches a track left at the source's absolute start", () => {
    expect(metadataShifts(d([0.08]), d([5.08]), 1 / 30)).toEqual(["the iPhone metadata track is out of step with the picture: it starts 0.080 s after the picture in the original and 5.080 s after it in the copy"]);
  });
  it("says nothing without offsets or when the track counts differ", () => {
    expect(metadataShifts(md({}), d([0]), 1 / 30)).toEqual([]);
    expect(metadataShifts(d([1]), d([]), 1 / 30)).toEqual([]);
  });
});

describe("an output that reports no frame rate mode", () => {
  it("is variable when its minimum and maximum rates differ", () => {
    const out = md({ frameRateMode: null, frameRate: 30, frameRateMin: 20, frameRateMax: 40 });
    expect(verifyOutput({ ...base, output: out })).toEqual(["it is still variable frame rate"]);
  });
  it("passes with no mode when the range is flat or unreported", () => {
    expect(verifyOutput({ ...base, output: md({ frameRateMode: null, frameRateMin: 30, frameRateMax: 30 }) })).toEqual([]);
    expect(verifyOutput({ ...base, output: md({ frameRateMode: null, frameRateMin: null, frameRateMax: null }) })).toEqual([]);
  });
});
