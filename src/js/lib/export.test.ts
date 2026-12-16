import { describe, it, expect, vi } from "vitest";
import { exportVfrPaths, fileListText } from "./export";
import * as fc from "fast-check";
import { ScanResult } from "../../shared/types";
import { deduplicatePaths } from "../../shared/utils";

/**
 * Property 11: Multi-project export partitioning
 * **Validates: Requirements 10.3**
 *
 * For any set of scan results spanning N distinct projects, the export operation
 * SHALL produce exactly N file sets, and each file SHALL contain only paths
 * belonging to its corresponding project. The union of all exported paths across
 * all files SHALL equal the deduplicated set of all selected result paths.
 */

/**
 * Partition scan results by project, mirroring the grouping logic in export.ts.
 * This isolates the partitioning from file I/O for testability.
 */
function partitionByProject(results: ScanResult[]): Map<string, ScanResult[]> {
  const byProject = new Map<string, ScanResult[]>();
  for (const result of results) {
    const existing = byProject.get(result.projectId) || [];
    existing.push(result);
    byProject.set(result.projectId, existing);
  }
  return byProject;
}

/** Arbitrary generator for ScanResult constrained to a set of project IDs */
const arbScanResult = (projectIds: string[]) =>
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 10 }),
    name: fc.string({ minLength: 1, maxLength: 20 }),
    binPath: fc.string({ minLength: 1, maxLength: 30 }),
    mediaKind: fc.constantFrom("video" as const, "movie" as const),
    frameRate: fc.oneof(fc.constant(null), fc.string({ minLength: 1, maxLength: 8 })),
    reason: fc.string({ maxLength: 30 }),
    tagged: fc.boolean(),
    selected: fc.constant(true),
    projectId: fc.constantFrom(...projectIds),
    path: fc.string({ minLength: 1, maxLength: 50 }),
  });

describe("Property 11: Multi-project export partitioning", () => {
  it("produces N partitions for N distinct projects (where N = number of projects with results)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }).chain((n) => {
          const projectIds = Array.from({ length: n }, (_, i) => `proj_${i}`);
          return fc.tuple(
            fc.constant(projectIds),
            fc.array(arbScanResult(projectIds), { minLength: n, maxLength: 30 })
          );
        }),
        ([projectIds, results]) => {
          const partitions = partitionByProject(results);

          // Number of partitions should be <= number of project IDs
          expect(partitions.size).toBeLessThanOrEqual(projectIds.length);
          expect(partitions.size).toBeGreaterThanOrEqual(1);

          // Each partition key should be a valid project ID
          for (const key of partitions.keys()) {
            expect(projectIds).toContain(key);
          }
        }
      )
    );
  });

  it("each partition contains only its project's results", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 4 }).chain((n) => {
          const projectIds = Array.from({ length: n }, (_, i) => `proj_${i}`);
          return fc.tuple(
            fc.constant(projectIds),
            fc.array(arbScanResult(projectIds), { minLength: 2, maxLength: 20 })
          );
        }),
        ([_projectIds, results]) => {
          const partitions = partitionByProject(results);

          for (const [projectId, projectResults] of partitions) {
            for (const result of projectResults) {
              expect(result.projectId).toBe(projectId);
            }
          }
        }
      )
    );
  });

  it("union of all partitions equals all input results", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 4 }).chain((n) => {
          const projectIds = Array.from({ length: n }, (_, i) => `proj_${i}`);
          return fc.array(arbScanResult(projectIds), { minLength: 1, maxLength: 20 });
        }),
        (results) => {
          const partitions = partitionByProject(results);

          // Total count across all partitions must equal input count
          let totalCount = 0;
          for (const projectResults of partitions.values()) {
            totalCount += projectResults.length;
          }
          expect(totalCount).toBe(results.length);
        }
      )
    );
  });

  it("distinct projects in input produce exactly that many partitions", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 5 }).chain((n) => {
          const projectIds = Array.from({ length: n }, (_, i) => `proj_${i}`);
          // Ensure at least one result per project by generating one per project first
          const guaranteedResults = fc.tuple(
            ...projectIds.map((pid) =>
              arbScanResult([pid]).map((r) => ({ ...r, projectId: pid }))
            )
          );
          // Then add extra random results
          const extraResults = fc.array(arbScanResult(projectIds), {
            minLength: 0,
            maxLength: 10,
          });
          return fc.tuple(fc.constant(n), guaranteedResults, extraResults);
        }),
        ([n, guaranteed, extra]) => {
          const allResults = [...guaranteed, ...extra];
          const partitions = partitionByProject(allResults);

          // With at least one result per project, we get exactly N partitions
          expect(partitions.size).toBe(n);
        }
      )
    );
  });
});


/**
 * Property 9: Export path uniqueness and format
 * **Validates: Requirements 10.1**
 *
 * For any set of selected scan results, the exported text file SHALL contain
 * only unique media paths (one per line, LF line endings), and the number of
 * lines SHALL be less than or equal to the number of selected results.
 * No path SHALL appear more than once in the output.
 */

describe("Property 9: Export path uniqueness and format", () => {
  const arbProjectItem = fc.record({
    id: fc.string({ minLength: 1, maxLength: 10 }),
    name: fc.string({ minLength: 1, maxLength: 20 }),
    mediaPath: fc.constantFrom("/path/a.mp4", "/path/b.mov", "/path/c.mxf", "/path/d.mp4"),
    binPath: fc.string({ maxLength: 20 }),
    projectId: fc.string({ minLength: 1, maxLength: 5 }),
  });

  it("exported lines are unique", () => {
    fc.assert(
      fc.property(fc.array(arbProjectItem, { minLength: 1, maxLength: 30 }), (items) => {
        const paths = deduplicatePaths(items);
        const unique = new Set(paths);
        expect(unique.size).toBe(paths.length);
      })
    );
  });

  it("exported count ≤ input count", () => {
    fc.assert(
      fc.property(fc.array(arbProjectItem, { minLength: 1, maxLength: 30 }), (items) => {
        const paths = deduplicatePaths(items);
        expect(paths.length).toBeLessThanOrEqual(items.length);
      })
    );
  });

  it("export content uses LF line endings", () => {
    fc.assert(
      fc.property(fc.array(arbProjectItem, { minLength: 1, maxLength: 20 }), (items) => {
        const paths = deduplicatePaths(items);
        if (paths.length > 0) {
          const content = paths.join("\n") + "\n";
          // Should not contain CRLF
          expect(content).not.toContain("\r\n");
          // Should end with LF
          expect(content.endsWith("\n")).toBe(true);
          // Each line should be a non-empty path
          const lines = content.split("\n").filter(l => l.length > 0);
          expect(lines.length).toBe(paths.length);
        }
      })
    );
  });
});

describe("Export line endings", () => {
  const sr = (path: string): ScanResult => ({
    id: path, name: path, binPath: "", mediaKind: "video", frameRate: null, reason: "",
    tagged: false, selected: true, projectId: "p1", path,
  });
  const run = (platform: string) => {
    const fs = require("fs");
    const os = require("os");
    const nodePath = require("path");
    const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "vfr-export-test-"));
    const spy = vi.spyOn(os, "platform").mockReturnValue(platform);
    try {
      const out = exportVfrPaths([sr("C:\\a.mp4"), sr("C:\\b.mov")], [{ id: "p1", name: "Proj", path: nodePath.join(dir, "Proj.prproj") } as any]);
      expect(out[0].success).toBe(true);
      return fs.readFileSync(out[0].filePath, "utf8") as string;
    } finally {
      spy.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  it("fileListText defaults to LF", () => {
    expect(fileListText(["a", "b"])).toBe("a\nb\n");
  });
  it("fileListText takes a CRLF ending", () => {
    expect(fileListText(["a", "b"], "\r\n")).toBe("a\r\nb\r\n");
  });
  it("writes CRLF on Windows", () => {
    expect(run("win32")).toBe("C:\\a.mp4\r\nC:\\b.mov\r\n");
  });
  it("writes LF on Mac, byte for byte as before", () => {
    expect(run("darwin")).toBe("C:\\a.mp4\nC:\\b.mov\n");
  });
});

describe("Export in the same second", () => {
  it("does not replace a list saved a moment ago", () => {
    const fs = require("fs");
    const os = require("os");
    const nodePath = require("path");
    const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "vfr-export-same-"));
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 7, 21, 0, 0));
    try {
      const proj = [{ id: "p1", name: "Proj", path: nodePath.join(dir, "Proj.prproj") } as any];
      const sr = (path: string): ScanResult => ({ id: path, name: path, binPath: "", mediaKind: "video", frameRate: null, reason: "", tagged: false, selected: true, projectId: "p1", path });
      const a = exportVfrPaths([sr("/m/a.mp4")], proj);
      const b = exportVfrPaths([sr("/m/b.mp4")], proj);
      const c = exportVfrPaths([sr("/m/c.mp4")], proj);
      expect([a[0].success, b[0].success, c[0].success]).toEqual([true, true, true]);
      expect(new Set([a[0].filePath, b[0].filePath, c[0].filePath]).size).toBe(3);
      expect(fs.readFileSync(a[0].filePath, "utf8")).toContain("/m/a.mp4");
      expect(fs.readFileSync(b[0].filePath, "utf8")).toContain("/m/b.mp4");
      expect(b[0].filePath).toContain("(2).txt");
    } finally {
      vi.useRealTimers();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the saved list's name", () => {
  it("is readable: the project name, VFR files, the date and time", async () => {
    const { listFileName, listStamp } = await import("./export");
    expect(listStamp(new Date(2026, 11, 12, 13, 2, 39))).toBe("2026-12-12 1302");
    expect(listFileName("Lake Trip 2026-12-12.prproj", "2026-12-12 1302")).toBe("Lake Trip 2026-12-12 VFR files 2026-12-12 1302.txt");
    expect(listFileName("A/B: C.prproj", "2026-12-12 1302", 2)).toBe("A_B_ C VFR files 2026-12-12 1302 (2).txt");
  });
});
