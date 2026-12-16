import { describe, it, expect, beforeEach } from "vitest";
import * as fc from "fast-check";
import { loadLabelPreferences, saveLabelPreferences, LabelPreferences } from "./preferences";

/**
 * Property 13: Local storage preference round-trip
 * **Validates: Requirements 7.3**
 *
 * For any valid label index (0–15) and color-label-enabled boolean, saving to
 * local storage and reading back SHALL produce the same values. When no stored
 * preference exists, defaults SHALL be color labeling disabled with label index 15.
 */

// Mock localStorage for testing
const mockStorage = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => mockStorage.get(key) ?? null,
  setItem: (key: string, value: string) => mockStorage.set(key, value),
  removeItem: (key: string) => mockStorage.delete(key),
  clear: () => mockStorage.clear(),
  get length() { return mockStorage.size; },
  key: (_index: number) => null,
};

// Install mock before tests
beforeEach(() => {
  mockStorage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    value: mockLocalStorage,
    writable: true,
    configurable: true,
  });
});

describe("Property 13: Local storage preference round-trip", () => {
  it("save then load returns same values", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.integer({ min: 0, max: 15 }),
        (enabled, labelIndex) => {
          const prefs: LabelPreferences = { enabled, labelIndex };
          saveLabelPreferences(prefs);
          const loaded = loadLabelPreferences();
          expect(loaded.enabled).toBe(enabled);
          expect(loaded.labelIndex).toBe(labelIndex);
        }
      )
    );
  });

  it("missing storage returns defaults (disabled, index 15)", () => {
    mockStorage.clear();
    const loaded = loadLabelPreferences();
    expect(loaded.enabled).toBe(false);
    expect(loaded.labelIndex).toBe(15);
  });

  it("partial storage (only enabled) returns default index", () => {
    fc.assert(
      fc.property(fc.boolean(), (enabled) => {
        mockStorage.clear();
        mockStorage.set("premiere-vfr-scanner:color-label-enabled", String(enabled));
        const loaded = loadLabelPreferences();
        expect(loaded.enabled).toBe(enabled);
        expect(loaded.labelIndex).toBe(15); // default
      })
    );
  });

  it("label index is always in valid range after round-trip", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 15 }),
        (labelIndex) => {
          saveLabelPreferences({ enabled: true, labelIndex });
          const loaded = loadLabelPreferences();
          expect(loaded.labelIndex).toBeGreaterThanOrEqual(0);
          expect(loaded.labelIndex).toBeLessThanOrEqual(15);
        }
      )
    );
  });
});
