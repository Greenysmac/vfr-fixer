/**
 * Export functionality for VFR scan results.
 * Writes unique media paths to UTF-8 text files, one per project.
 */

import { ScanResult, ProjectInfo } from "../../shared/types";
import { deduplicatePaths } from "../../shared/utils";

declare function require(module: string): any;

export interface ExportResult {
  success: boolean;
  projectName: string;
  filePath: string;
  pathCount: number;
  error?: string;
}

/** "2026-12-12 1302": the date and time for the saved list's name. */
export function listStamp(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}`;
}

/**
 * The saved list's file name, readable: "<project name> VFR files <YYYY-MM-DD HHMM>.txt". Only characters no file
 * system takes (and control characters) are replaced; spaces stay.
 */
export function listFileName(projectName: string, stamp: string, n = 1): string {
  const name = projectName.replace(/\.prproj$/i, "").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "Project";
  return `${name} VFR files ${stamp}${n > 1 ? ` (${n})` : ""}.txt`;
}

/** The saved file list: one path per line, each line ended with lineEnding (LF by default, CRLF on Windows). */
export function fileListText(paths: string[], lineEnding: string = "\n"): string {
  return paths.join(lineEnding) + lineEnding;
}

/**
 * Export VFR paths to text files, one per project.
 * Returns an array of results (one per project).
 */
export function exportVfrPaths(
  selectedResults: ScanResult[],
  projects: ProjectInfo[]
): ExportResult[] {
  const fs = require("fs");
  const path = require("path");
  const results: ExportResult[] = [];
  const stamp = listStamp();

  // Group results by project
  const byProject = new Map<string, ScanResult[]>();
  for (const result of selectedResults) {
    const existing = byProject.get(result.projectId) || [];
    existing.push(result);
    byProject.set(result.projectId, existing);
  }

  for (const [projectId, projectResults] of byProject) {
    const project = projects.find((p) => p.id === projectId);
    if (!project) {
      results.push({
        success: false,
        projectName: `Unknown (${projectId})`,
        filePath: "",
        pathCount: 0,
        error: "Project not found",
      });
      continue;
    }

    // Check if project is saved
    if (!project.path) {
      results.push({
        success: false,
        projectName: project.name,
        filePath: "",
        pathCount: 0,
        error: "Project must be saved before export",
      });
      continue;
    }

    // Get unique paths
    const items = projectResults.map((r) => ({
      id: r.id,
      name: r.name,
      mediaPath: r.path,
      binPath: r.binPath,
      projectId: r.projectId,
    }));
    const uniquePaths = deduplicatePaths(items);

    // Build filename
    const filename = listFileName(project.name, stamp);
    const projectDir = path.dirname(project.path);
    let filePath = path.join(projectDir, filename);

    // Write file
    try {
      const content = fileListText(uniquePaths, require("os").platform() === "win32" ? "\r\n" : "\n");
      // An exclusive create never replaces a list saved a moment ago; a taken name moves on to " (2)", " (3)".
      for (let n = 1; ; n++) {
        try {
          fs.writeFileSync(filePath, content, { encoding: "utf8", flag: "wx" });
          break;
        } catch (e: any) {
          if (!e || e.code !== "EEXIST" || n >= 1000) throw e;
          filePath = path.join(projectDir, listFileName(project.name, stamp, n + 1));
        }
      }
      results.push({
        success: true,
        projectName: project.name,
        filePath,
        pathCount: uniquePaths.length,
      });
    } catch (e: any) {
      results.push({
        success: false,
        projectName: project.name,
        filePath,
        pathCount: 0,
        error: e.message || "Write failed",
      });
    }
  }

  return results;
}
