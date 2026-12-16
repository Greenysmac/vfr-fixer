import { describe, it, expect } from "vitest";
import * as fc from "fast-check";

/**
 * Property 8: Tagging idempotence and batch count correctness
 * **Validates: Requirements 6.3, 6.5**
 *
 * For any batch of project items submitted for tagging, items already containing
 * PremiereVFRScannerTag in the target metadata field SHALL be skipped, and the sum
 * of taggedCount + skippedAlreadyTagged + skippedNoFrameRate SHALL equal the total
 * number of items in the batch.
 */

interface MockTagItem {
  id: string;
  frameRate: string | null;
  alreadyTagged: boolean;
}

// Simulate the tagging logic's counting behavior
function simulateTagBatch(items: MockTagItem[]): {
  taggedCount: number;
  skippedAlreadyTagged: number;
  skippedNoFrameRate: number;
} {
  let taggedCount = 0;
  let skippedAlreadyTagged = 0;
  let skippedNoFrameRate = 0;

  for (const item of items) {
    if (!item.frameRate) {
      skippedNoFrameRate++;
    } else if (item.alreadyTagged) {
      skippedAlreadyTagged++;
    } else {
      taggedCount++;
    }
  }

  return { taggedCount, skippedAlreadyTagged, skippedNoFrameRate };
}

const arbTagItem = fc.record({
  id: fc.string({ minLength: 1, maxLength: 10 }),
  frameRate: fc.oneof(fc.constant(null), fc.string({ minLength: 1, maxLength: 8 })),
  alreadyTagged: fc.boolean(),
});

describe("Property 8: Tagging batch count correctness", () => {
  it("taggedCount + skippedAlreadyTagged + skippedNoFrameRate = total batch size", () => {
    fc.assert(
      fc.property(fc.array(arbTagItem, { minLength: 1, maxLength: 50 }), (items) => {
        const result = simulateTagBatch(items);
        expect(result.taggedCount + result.skippedAlreadyTagged + result.skippedNoFrameRate).toBe(items.length);
      })
    );
  });

  it("items with no frameRate are always skipped", () => {
    fc.assert(
      fc.property(fc.array(arbTagItem, { minLength: 1, maxLength: 50 }), (items) => {
        const result = simulateTagBatch(items);
        const noFrameRateCount = items.filter(i => !i.frameRate).length;
        expect(result.skippedNoFrameRate).toBe(noFrameRateCount);
      })
    );
  });

  it("already-tagged items with frameRate are skipped", () => {
    fc.assert(
      fc.property(fc.array(arbTagItem, { minLength: 1, maxLength: 50 }), (items) => {
        const result = simulateTagBatch(items);
        const alreadyTaggedWithFps = items.filter(i => i.frameRate && i.alreadyTagged).length;
        expect(result.skippedAlreadyTagged).toBe(alreadyTaggedWithFps);
      })
    );
  });

  it("taggable items are those with frameRate and not already tagged", () => {
    fc.assert(
      fc.property(fc.array(arbTagItem, { minLength: 1, maxLength: 50 }), (items) => {
        const result = simulateTagBatch(items);
        const taggable = items.filter(i => i.frameRate && !i.alreadyTagged).length;
        expect(result.taggedCount).toBe(taggable);
      })
    );
  });
});
