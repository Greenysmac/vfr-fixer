import { describe, it, expect } from "vitest";
import { nearestTraditional, targetRate, ticksPerFrame, rateByLabel } from "./rates";
import type { MediaDetails } from "../types";

const d = (over: Partial<MediaDetails>): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0",
  primaries: "BT.709", transfer: "BT.709", matrix: "BT.709", hdrFormat: null,
  frameRate: null, frameRateOriginal: null, frameRateMin: null, frameRateMax: null,
  frameRateMode: "VFR", frameCount: null, durationSec: 10, rotation: 0, audioTracks: 1, timedMetadataTracks: 0,
  encodedApplication: null, encodedLibrary: null, ...over,
});

describe("target rate, the developer's rule", () => {
  it("takes the iPhone's 24.000 average (IMG_2079: avg 24, min 23.077)", () => {
    expect(targetRate(d({ frameRate: 24, frameRateMin: 23.077, frameRateMax: 24 }))!.label).toBe("24");
  });
  it("takes the maximum for a screen recording (avg 59.606, max 60)", () => {
    const t = targetRate(d({ frameRate: 59.606, frameRateMin: 15, frameRateMax: 60 }))!;
    expect(t.label).toBe("60");
    expect(t.from).toBe("maximum");
  });
  it("takes the maximum for RR Img 1127 (avg 28.546, max 30)", () => {
    expect(targetRate(d({ frameRate: 28.546, frameRateMax: 30 }))!.label).toBe("30");
  });
  it("takes 30 for the HandBrake re-encodes labeled 29.970 (RR Img 7452: max 30; Img 1441: max 29.99)", () => {
    expect(targetRate(d({ frameRate: 29.97, frameRateMin: 28.099, frameRateMax: 30 }))!.label).toBe("30");
    expect(targetRate(d({ frameRate: 29.97, frameRateMin: 29.98, frameRateMax: 29.99 }))!.label).toBe("30");
  });
  it("a stray fast frame doesn't move a clean average (IMG_3113.mov: avg 24.000, max 25)", () => {
    const t = targetRate(d({ frameRate: 24, frameRateMin: 23.077, frameRateMax: 25 }))!;
    expect(t.label).toBe("24");
  });
  it("RR Gx012658 (avg 29.938, max 30) is 30", () => {
    expect(targetRate(d({ frameRate: 29.938, frameRateMin: 18.394, frameRateMax: 30 }))!.label).toBe("30");
  });
  it("falls back to the average when the maximum isn't a usual rate", () => {
    const t = targetRate(d({ frameRate: 29.97, frameRateMax: 31.5 }))!;
    expect(t.label).toBe("29.97");
    expect(t.from).toBe("average");
  });
  it("prefers FrameRate_Original when it is traditional", () => {
    const t = targetRate(d({ frameRateOriginal: 29.97, frameRate: 28.1, frameRateMax: 60 }))!;
    expect(t.label).toBe("29.97");
    expect(t.from).toBe("original");
  });
  it("matches 29.970 and 59.940 to the 1001 rates", () => {
    expect(nearestTraditional(29.97, 0.0002)!.fraction).toBe("30000/1001");
    expect(nearestTraditional(59.94, 0.0002)!.fraction).toBe("60000/1001");
  });
  it("asks when nothing is traditional", () => {
    expect(targetRate(d({ frameRate: 18.2, frameRateMax: 33.3 }))).toBeNull();
  });
  it("Media Encoder's tick counts from a Media Encoder test", () => {
    expect(ticksPerFrame(rateByLabel("60")!)).toBe(4233600000);
    expect(ticksPerFrame(rateByLabel("29.97")!)).toBe(8475667200);
  });
});
