import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { mediaDetails, classifyMediaInfo, deduplicatePaths, formatVfrTag, removeVfrTag, sanitizeFilename } from "./utils";

/**
 * Property 2: VFR detection from track metadata
 * **Validates: Requirements 3.4**
 *
 * For any video track, if FrameRate_Mode or FrameRate_Mode_Original contains
 * the substring "Variable" (case-insensitive), OR if FrameRate_Minimum and
 * FrameRate_Maximum are both present and differ by more than 0.0001, then
 * classifyMediaInfo SHALL set isVfr: true and include at least one reason in
 * vfrReasons. Conversely, if neither condition holds for any video track,
 * isVfr SHALL be false and vfrReasons SHALL be empty.
 */
describe("Property 2: VFR detection from track metadata", () => {
  it("Variable in FrameRate_Mode → isVfr true", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 5 }),
        fc.string({ minLength: 0, maxLength: 5 }),
        fc.constantFrom("Variable", "variable", "VARIABLE", "VaRiAbLe"),
        (prefix, suffix, variableStr) => {
          const tracks = [
            {
              "@type": "Video" as const,
              FrameRate_Mode: `${prefix}${variableStr}${suffix}`,
              FrameRate: "30.000",
            },
          ];
          const result = classifyMediaInfo(tracks);
          expect(result.isVfr).toBe(true);
          expect(result.vfrReasons.length).toBeGreaterThan(0);
        }
      )
    );
  });

  it("Variable in FrameRate_Mode_Original → isVfr true", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 4 }),
        fc.string({ minLength: 0, maxLength: 4 }),
        fc.constantFrom("Variable", "variable", "VARIABLE", "VaRiAbLe"),
        (prefix, suffix, variableStr) => {
          const tracks = [
            {
              "@type": "Video" as const,
              FrameRate_Mode_Original: `${prefix}${variableStr}${suffix}`,
              FrameRate: "24.000",
            },
          ];
          const result = classifyMediaInfo(tracks);
          expect(result.isVfr).toBe(true);
          expect(result.vfrReasons.length).toBeGreaterThan(0);
        }
      )
    );
  });

  it("min/max frame rate diff > 0.0001 → isVfr true", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 120, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0.001, max: 30, noNaN: true, noDefaultInfinity: true }),
        (base, diff) => {
          const min = base;
          const max = base + diff;
          const tracks = [
            {
              "@type": "Video" as const,
              FrameRate: base.toString(),
              FrameRate_Minimum: min.toString(),
              FrameRate_Maximum: max.toString(),
            },
          ];
          const result = classifyMediaInfo(tracks);
          expect(result.isVfr).toBe(true);
          expect(result.vfrReasons.length).toBeGreaterThan(0);
        }
      )
    );
  });

  it("no VFR indicators → isVfr false and vfrReasons empty", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("Constant", "CFR", "constant", ""),
        fc.constantFrom("23.976", "29.970", "30.000", "59.940", "24.000"),
        (mode, fps) => {
          const tracks = [
            {
              "@type": "Video" as const,
              FrameRate_Mode: mode,
              FrameRate: fps,
            },
          ];
          const result = classifyMediaInfo(tracks);
          expect(result.isVfr).toBe(false);
          expect(result.vfrReasons).toHaveLength(0);
        }
      )
    );
  });

  it("no VFR indicators with equal min/max → isVfr false", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 120, noNaN: true, noDefaultInfinity: true }),
        (fps) => {
          const fpsStr = fps.toString();
          const tracks = [
            {
              "@type": "Video" as const,
              FrameRate_Mode: "Constant",
              FrameRate: fpsStr,
              FrameRate_Minimum: fpsStr,
              FrameRate_Maximum: fpsStr,
            },
          ];
          const result = classifyMediaInfo(tracks);
          expect(result.isVfr).toBe(false);
          expect(result.vfrReasons).toHaveLength(0);
        }
      )
    );
  });
});


/**
 * Property 5: Media path deduplication
 * **Validates: Requirements 5.1**
 *
 * For any list of project items where multiple items may reference the same media file path,
 * the set of paths sent to the MediaInfo engine for analysis SHALL contain only unique values,
 * and its size SHALL be less than or equal to the number of input items.
 */
describe("Property 5: Media path deduplication", () => {
  const arbProjectItem = fc.record({
    id: fc.string({ minLength: 1 }),
    name: fc.string({ minLength: 1 }),
    mediaPath: fc.constantFrom("/path/a.mp4", "/path/b.mov", "/path/c.mxf", "/path/d.mp4", "/path/e.avi"),
    binPath: fc.string(),
    projectId: fc.string({ minLength: 1 }),
  });

  it("deduplicated size ≤ input length", () => {
    fc.assert(
      fc.property(fc.array(arbProjectItem, { minLength: 1, maxLength: 50 }), (items) => {
        const result = deduplicatePaths(items);
        expect(result.length).toBeLessThanOrEqual(items.length);
      })
    );
  });

  it("all deduplicated values are unique", () => {
    fc.assert(
      fc.property(fc.array(arbProjectItem, { minLength: 1, maxLength: 50 }), (items) => {
        const result = deduplicatePaths(items);
        const unique = new Set(result);
        expect(unique.size).toBe(result.length);
      })
    );
  });

  it("all input paths are represented in output", () => {
    fc.assert(
      fc.property(fc.array(arbProjectItem, { minLength: 1, maxLength: 50 }), (items) => {
        const result = deduplicatePaths(items);
        const resultSet = new Set(result);
        for (const item of items) {
          if (item.mediaPath) {
            expect(resultSet.has(item.mediaPath)).toBe(true);
          }
        }
      })
    );
  });
});

/**
 * Property 10: Export filename sanitization
 * **Validates: Requirements 10.2**
 *
 * For any project name string, the sanitized filename SHALL replace all characters
 * outside [A-Za-z0-9._-] with underscores, and the resulting filename SHALL match
 * the pattern <SanitizedName>_VFR_<YYYYMMDD_HHmmss>.txt.
 */
describe("Property 10: Export filename sanitization", () => {
  it("sanitized name contains only allowed characters", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 100 }), (projectName) => {
        const sanitized = sanitizeFilename(projectName);
        expect(sanitized).toMatch(/^[A-Za-z0-9._-]+$/);
      })
    );
  });

  it("full export filename matches expected pattern", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 50 }), (projectName) => {
        const sanitized = sanitizeFilename(projectName);
        const timestamp = "20240101_120000";
        const filename = `${sanitized}_VFR_${timestamp}.txt`;
        // Should match: <sanitized>_VFR_<YYYYMMDD_HHmmss>.txt
        expect(filename).toMatch(/^[A-Za-z0-9._-]+_VFR_\d{8}_\d{6}\.txt$/);
      })
    );
  });

  it("characters outside allowed set are replaced with underscores", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 50 }), (projectName) => {
        const sanitized = sanitizeFilename(projectName);
        // Length should be preserved (replacement is 1:1)
        expect(sanitized.length).toBe(projectName.length);
      })
    );
  });
});

/**
 * Property 6: VFR tag format and removal round-trip
 * **Validates: Requirements 6.1, 9.1**
 *
 * For any frame rate string and any existing metadata field content,
 * prepending the VFR tag and then removing the tag prefix SHALL restore
 * the original field content exactly.
 */
describe("Property 6: VFR tag format and removal round-trip", () => {
  // Generator for fps strings: digits and dots only
  const fpsArb = fc.stringMatching(/^[0-9.]{1,10}$/);

  it("removeVfrTag(formatVfrTag(fps) + ' ' + content) === content", () => {
    fc.assert(
      fc.property(
        fpsArb,
        // content: arbitrary string that doesn't start with [VFR
        fc.string().filter((s) => !s.startsWith("[VFR ")),
        (fps, content) => {
          const tagged = `[VFR ${fps}] [PremiereVFRScannerTag] ` + content;
          expect(removeVfrTag(formatVfrTag() + " " + content)).toBe(content);
          const restored = removeVfrTag(tagged);
          expect(restored).toBe(content);
        }
      )
    );
  });

  it("formatVfrTag writes [VFR] with no rate (0.5.0)", () => {
    expect(formatVfrTag()).toBe("[VFR] [PremiereVFRScannerTag]");
  });
});

describe("track start times", () => {
  it("reads each picture and sound track's Delay, and skips cover art", () => {
    const d = mediaDetails([
      { "@type": "General", Duration: "10" },
      { "@type": "Video", Format: "JPEG", Width: "600", Height: "600" },
      { "@type": "Video", Format: "HEVC", FrameRate: "30" },
      { "@type": "Audio", Format: "AAC", Delay: "0.080" },
      { "@type": "Audio", Format: "AAC" },
    ]);
    expect(d.trackStarts).toEqual([{ kind: "Video", startSec: 0 }, { kind: "Audio", startSec: 0.08 }, { kind: "Audio", startSec: 0 }]);
  });
});

describe("track start times from the container", () => {
  it("places a timed metadata track against the picture from MediaInfo's Source_Delay (milliseconds)", () => {
    const d = mediaDetails([
      { "@type": "General", Duration: "7" },
      { "@type": "Video", Format: "AVC", FrameRate: "30", extra: { Source_Delay: "5000" } } as any,
      { "@type": "Audio", Format: "AAC", extra: { Source_Delay: "4977" } } as any,
      { "@type": "Other", Format: "Timed Metadata Sample", CodecID: "mebx", extra: { Source_Delay: "5080" } } as any,
    ]);
    expect(d.metadataOffsets![0]).toBeCloseTo(0.08, 6);
    expect(d.trackStarts).toEqual([{ kind: "Video", startSec: 0 }, { kind: "Audio", startSec: 0 }]);
    expect(d.timedMetadataTracks).toBe(1);
  });
});

describe("source details skip cover art", () => {
  it("reads the first real video track, not a thumbnail listed before it", () => {
    const d = mediaDetails([
      { "@type": "General", Duration: "10" },
      { "@type": "Video", Format: "JPEG", Width: "600", Height: "600" },
      { "@type": "Video", Format: "HEVC", Width: "3840", Height: "2160", FrameRate: "29.97", FrameRate_Mode: "VFR" },
    ]);
    expect(d.format).toBe("HEVC");
    expect(d.width).toBe(3840);
    expect(d.frameRateMode).toBe("VFR");
  });
  it("still reads a motion JPEG video track that has a frame rate", () => {
    expect(mediaDetails([{ "@type": "Video", Format: "JPEG", Width: "640", FrameRate: "25", FrameCount: "250" }]).width).toBe(640);
  });
});

describe("color from MediaInfo", () => {
  it("reads primaries, transfer, matrix and range as MediaInfo gives them", () => {
    const d = mediaDetails([
      { "@type": "Video", Format: "AVC", colour_primaries: "BT.709", transfer_characteristics: "BT.709", matrix_coefficients: "BT.709", colour_range: "Limited" },
    ]);
    expect([d.primaries, d.transfer, d.matrix, d.range]).toEqual(["BT.709", "BT.709", "BT.709", "Limited"]);
    expect(mediaDetails([{ "@type": "Video", Format: "HEVC", colour_range: "Full" }]).range).toBe("Full");
  });
  it("leaves range empty when MediaInfo doesn't give one", () => {
    expect(mediaDetails([{ "@type": "Video", Format: "HEVC" }]).range).toBeNull();
  });
});
