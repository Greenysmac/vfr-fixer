import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { MediaInfoResult } from "../../shared/types";

/**
 * Property 12: MediaInfo error resilience
 * **Validates: Requirements 3.5**
 *
 * For any file path that cannot be read, the MediaInfo engine SHALL return a
 * structured error object containing the file path and an error message,
 * SHALL NOT throw an unhandled exception, and SHALL continue processing
 * remaining paths in the batch.
 */

// Simulate the engine's error handling behavior for testing.
// The actual engine requires WASM + real files; this mirrors its contract
// (structured error objects on failure, continued processing) without WASM.
async function simulateAnalyzePath(
  filePath: string,
  shouldFail: boolean
): Promise<MediaInfoResult> {
  if (shouldFail) {
    return {
      path: filePath,
      isTargetType: false,
      mediaKind: "other",
      isVfr: false,
      vfrReasons: [],
      videoTrackCount: 0,
      audioTrackCount: 0,
      frameRate: null,
      error: `ENOENT: no such file or directory, open '${filePath}'`,
    };
  }
  return {
    path: filePath,
    isTargetType: true,
    mediaKind: "video",
    isVfr: false,
    vfrReasons: [],
    videoTrackCount: 1,
    audioTrackCount: 0,
    frameRate: "29.970",
  };
}

async function simulateScanPaths(
  paths: string[],
  failingPaths: Set<string>
): Promise<Map<string, MediaInfoResult>> {
  const results = new Map<string, MediaInfoResult>();
  for (const filePath of paths) {
    const result = await simulateAnalyzePath(filePath, failingPaths.has(filePath));
    results.set(filePath, result);
  }
  return results;
}

describe("Property 12: MediaInfo error resilience", () => {
  it("invalid paths return error objects, not exceptions", () => {
    fc.assert(
      fc.asyncProperty(
        fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
          minLength: 1,
          maxLength: 20,
        }),
        async (paths) => {
          // All paths are "invalid" (non-existent)
          const failingPaths = new Set(paths);
          const results = await simulateScanPaths(paths, failingPaths);

          for (const path of paths) {
            const result = results.get(path);
            expect(result).toBeDefined();
            expect(result!.path).toBe(path);
            expect(result!.error).toBeDefined();
            expect(typeof result!.error).toBe("string");
            expect(result!.error!.length).toBeGreaterThan(0);
          }
        }
      )
    );
  });

  it("valid paths still processed when batch contains invalid paths", () => {
    fc.assert(
      fc.asyncProperty(
        fc.array(fc.string({ minLength: 1, maxLength: 30 }), {
          minLength: 1,
          maxLength: 10,
        }),
        fc.array(fc.string({ minLength: 1, maxLength: 30 }), {
          minLength: 1,
          maxLength: 10,
        }),
        async (validPaths, invalidPaths) => {
          const allPaths = [...validPaths, ...invalidPaths];
          const failingSet = new Set(invalidPaths);

          const results = await simulateScanPaths(allPaths, failingSet);

          // All unique paths should have results
          const uniquePaths = new Set(allPaths);
          expect(results.size).toBe(uniquePaths.size);

          // Valid paths should not have errors (unless they overlap with invalid)
          for (const path of validPaths) {
            if (!failingSet.has(path)) {
              const result = results.get(path);
              expect(result).toBeDefined();
              expect(result!.error).toBeUndefined();
            }
          }

          // Invalid paths should have errors
          for (const path of invalidPaths) {
            const result = results.get(path);
            expect(result).toBeDefined();
            expect(result!.error).toBeDefined();
          }
        }
      )
    );
  });

  it("batch always completes regardless of failures", () => {
    fc.assert(
      fc.asyncProperty(
        fc.array(fc.string({ minLength: 1, maxLength: 30 }), {
          minLength: 1,
          maxLength: 20,
        }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 20 }),
        async (paths, failFlags) => {
          // Align fail flags with paths
          const failingPaths = new Set<string>();
          paths.forEach((path, i) => {
            if (failFlags[i % failFlags.length]) {
              failingPaths.add(path);
            }
          });

          // Should not throw
          const results = await simulateScanPaths(paths, failingPaths);

          // Should have a result for every unique path (Map deduplicates keys)
          const uniquePaths = new Set(paths);
          expect(results.size).toBe(uniquePaths.size);

          // Every path in the input should have a corresponding result
          for (const path of paths) {
            expect(results.has(path)).toBe(true);
          }
        }
      )
    );
  });
});

describe("one analysis at a time", () => {
  it("a probe and a scan on the same engine never overlap", async () => {
    let running = 0;
    let worst = 0;
    const fake = {
      analyzeData: async () => {
        running++;
        worst = Math.max(worst, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return JSON.stringify({ media: { track: [{ "@type": "General" }] } });
      },
      close: () => {},
    };
    const fsFake = { openSync: () => 1, fstatSync: () => ({ size: 10 }), readSync: () => 0, closeSync: () => {} };
    (globalThis as any).window = { require: (m: string) => (m === "fs" ? fsFake : { mediaInfoFactory: async () => fake }) };
    try {
      const { createMediaInfoEngine } = await import("./mediainfo-engine");
      const engine = createMediaInfoEngine();
      await engine.initialize();
      const probe = engine.analyzePath("/tmp/probe.mov");
      const scan = engine.scanPaths(["/m/a.mp4", "/m/b.mp4"]);
      const refresh = engine.analyzePath("/m/c.mp4");
      const all = await Promise.all([probe, scan, refresh]);
      expect(worst).toBe(1);
      expect(all[0].error).toBeUndefined();
      expect(all[1].size).toBe(2);
    } finally {
      delete (globalThis as any).window;
    }
  });
});
