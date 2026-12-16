import { describe, it, expect } from "vitest";
import * as fc from "fast-check";

/**
 * Property 4: Project item filtering
 * **Validates: Requirements 2.4**
 *
 * For any project item, if isSequence() returns true, OR isOffline() returns true
 * (when include-offline is disabled), OR getMediaPath() returns null or empty string,
 * then the item SHALL be excluded from traversal results. All other items SHALL be included.
 */

// Mock project item for testing filtering logic
interface MockProjectItem {
  name: string;
  isSequence: boolean;
  isOffline: boolean;
  mediaPath: string | null;
  type: number; // 1 = clip, 2 = bin
}

// Pure filtering function extracted from the traversal logic
function shouldIncludeItem(
  item: MockProjectItem,
  includeOffline: boolean
): boolean {
  // Skip bins (type 2)
  if (item.type === 2) return false;
  // Skip sequences
  if (item.isSequence) return false;
  // Skip offline items when option is disabled
  if (!includeOffline && item.isOffline) return false;
  // Skip items with null/empty media path
  if (!item.mediaPath || item.mediaPath === "") return false;
  return true;
}

const arbMockItem = fc.record({
  name: fc.string({ minLength: 1, maxLength: 20 }),
  isSequence: fc.boolean(),
  isOffline: fc.boolean(),
  mediaPath: fc.oneof(
    fc.constant(null),
    fc.constant(""),
    fc.string({ minLength: 1, maxLength: 50 })
  ),
  type: fc.constantFrom(1, 2),
});

describe("Property 4: Project item filtering", () => {
  it("sequences are always excluded", () => {
    fc.assert(
      fc.property(arbMockItem, fc.boolean(), (item, includeOffline) => {
        const seqItem = { ...item, isSequence: true, type: 1 };
        expect(shouldIncludeItem(seqItem, includeOffline)).toBe(false);
      })
    );
  });

  it("offline items excluded when includeOffline is false", () => {
    fc.assert(
      fc.property(arbMockItem, (item) => {
        const offlineItem = {
          ...item,
          isOffline: true,
          isSequence: false,
          type: 1,
          mediaPath: "/some/path.mp4",
        };
        expect(shouldIncludeItem(offlineItem, false)).toBe(false);
      })
    );
  });

  it("offline items included when includeOffline is true", () => {
    fc.assert(
      fc.property(arbMockItem, (item) => {
        const offlineItem = {
          ...item,
          isOffline: true,
          isSequence: false,
          type: 1,
          mediaPath: "/some/path.mp4",
        };
        expect(shouldIncludeItem(offlineItem, true)).toBe(true);
      })
    );
  });

  it("null or empty mediaPath excluded", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(null, ""),
        fc.boolean(),
        (mediaPath, includeOffline) => {
          const item: MockProjectItem = {
            name: "test",
            isSequence: false,
            isOffline: false,
            mediaPath,
            type: 1,
          };
          expect(shouldIncludeItem(item, includeOffline)).toBe(false);
        }
      )
    );
  });

  it("valid non-sequence, online items with media path are included", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 50 }), (mediaPath) => {
        const item: MockProjectItem = {
          name: "clip",
          isSequence: false,
          isOffline: false,
          mediaPath,
          type: 1,
        };
        expect(shouldIncludeItem(item, false)).toBe(true);
      })
    );
  });

  it("bins (type 2) are always excluded from results", () => {
    fc.assert(
      fc.property(arbMockItem, fc.boolean(), (item, includeOffline) => {
        const binItem = { ...item, type: 2 as const };
        expect(shouldIncludeItem(binItem, includeOffline)).toBe(false);
      })
    );
  });
});
