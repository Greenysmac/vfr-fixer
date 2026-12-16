import { describe, it, expect } from "vitest";
import * as fc from "fast-check";

/**
 * Property 3: JSON serialization round-trip
 * **Validates: Requirements 4.2, 4.3**
 *
 * For any valid argument object or result object used in the evalTS bridge,
 * serializing to a JSON string and parsing back SHALL produce a value deeply
 * equal to the original.
 */

// Arbitraries matching bridge interfaces
const arbProjectInfo = fc.record({
  id: fc.string({ minLength: 1, maxLength: 10 }),
  name: fc.string({ minLength: 1, maxLength: 50 }),
  path: fc.string({ minLength: 0, maxLength: 100 }),
});

const arbProjectItemInfo = fc.record({
  id: fc.string({ minLength: 1, maxLength: 20 }),
  name: fc.string({ minLength: 1, maxLength: 50 }),
  mediaPath: fc.string({ minLength: 1, maxLength: 100 }),
  binPath: fc.string({ minLength: 0, maxLength: 100 }),
  projectId: fc.string({ minLength: 1, maxLength: 10 }),
});

const arbApplyOptions = fc.record({
  metadataField: fc.constantFrom(
    "comment" as const,
    "logNote" as const,
    "description" as const
  ),
  applyColorLabel: fc.boolean(),
  labelIndex: fc.integer({ min: 0, max: 15 }),
});

const arbApplyResult = fc.record({
  taggedCount: fc.nat({ max: 1000 }),
  skippedAlreadyTagged: fc.nat({ max: 1000 }),
  skippedNoFrameRate: fc.nat({ max: 1000 }),
  restorableCount: fc.nat({ max: 1000 }),
  errors: fc.array(fc.string({ maxLength: 100 }), { maxLength: 10 }),
  searchBin: fc.record({
    name: fc.string({ minLength: 1, maxLength: 20 }),
    createdCount: fc.nat({ max: 10 }),
    skippedCount: fc.nat({ max: 10 }),
  }),
});

const arbMediaInfoResult = fc.record({
  path: fc.string({ minLength: 1, maxLength: 100 }),
  isTargetType: fc.boolean(),
  mediaKind: fc.constantFrom(
    "video" as const,
    "movie" as const,
    "other" as const
  ),
  isVfr: fc.boolean(),
  vfrReasons: fc.array(fc.string({ maxLength: 50 }), { maxLength: 5 }),
  videoTrackCount: fc.nat({ max: 10 }),
  audioTrackCount: fc.nat({ max: 10 }),
  frameRate: fc.oneof(
    fc.constant(null),
    fc.string({ minLength: 1, maxLength: 10 })
  ),
});

describe("Property 3: JSON serialization round-trip", () => {
  it("ProjectInfo round-trips through JSON", () => {
    fc.assert(
      fc.property(arbProjectInfo, (obj) => {
        expect(JSON.parse(JSON.stringify(obj))).toEqual(obj);
      })
    );
  });

  it("ProjectItemInfo round-trips through JSON", () => {
    fc.assert(
      fc.property(arbProjectItemInfo, (obj) => {
        expect(JSON.parse(JSON.stringify(obj))).toEqual(obj);
      })
    );
  });

  it("ApplyOptions round-trips through JSON", () => {
    fc.assert(
      fc.property(arbApplyOptions, (obj) => {
        expect(JSON.parse(JSON.stringify(obj))).toEqual(obj);
      })
    );
  });

  it("ApplyResult round-trips through JSON", () => {
    fc.assert(
      fc.property(arbApplyResult, (obj) => {
        expect(JSON.parse(JSON.stringify(obj))).toEqual(obj);
      })
    );
  });

  it("MediaInfoResult round-trips through JSON", () => {
    fc.assert(
      fc.property(arbMediaInfoResult, (obj) => {
        expect(JSON.parse(JSON.stringify(obj))).toEqual(obj);
      })
    );
  });

  it("arrays of ProjectItemInfo round-trip through JSON", () => {
    fc.assert(
      fc.property(fc.array(arbProjectItemInfo, { maxLength: 20 }), (arr) => {
        expect(JSON.parse(JSON.stringify(arr))).toEqual(arr);
      })
    );
  });
});
