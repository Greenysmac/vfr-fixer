/**
 * More with these clips: Save a list of the files.
 */
import React, { useState } from "react";
import { ScanResult, ProjectInfo } from "../../shared/types";
import { exportVfrPaths, ExportResult } from "../lib/export";
import { exportExplainLine, savedListLine } from "./flow";
import { nodeRequire } from "../lib/ffmpeg";
import { reveal } from "./guide";

interface ExportPanelProps {
  results: ScanResult[];
  projects: ProjectInfo[];
  canWriteFiles: boolean;
  /** A list was saved: the step shows done. */
  onSaved?: () => void;
}

function exportOutcome(r: ExportResult): string {
  if (!r.success) return `${r.projectName}: not saved. ${r.error}`;
  const file = r.filePath.split(/[\\/]/).pop();
  return savedListLine(r.pathCount, file || r.filePath, r.projectName);
}


export default function ExportPanel({ results, projects, canWriteFiles, onSaved }: ExportPanelProps) {
  const req = canWriteFiles ? nodeRequire() : null;
  const [outcomes, setOutcomes] = useState<ExportResult[] | null>(null);
  const chosen = results.filter((r) => r.selected);
  const pathCount = new Set(chosen.map((r) => r.path)).size;

  return (
    <div className="export">
      <button
        type="button"
        className="btn2"
        disabled={pathCount === 0 || !canWriteFiles}
        onClick={() => {
          const out = exportVfrPaths(chosen, projects);
          setOutcomes(out);
          if (out.some((o) => o.success) && onSaved) onSaved();
        }}
      >
        Save a list of the files
      </button>
      {!outcomes && <p>{canWriteFiles ? exportExplainLine(pathCount, chosen.length) : "Saving files works inside Premiere only."}</p>}
      {outcomes &&
        outcomes.map((o, i) => (
          <p key={i} className={o.success ? "outcome" : "outcome is-error"} role="status" title={o.filePath}>
            {exportOutcome(o)}
            {o.success && req && <>{" "}<button type="button" className="lnk" onClick={() => reveal(req, o.filePath)}>Show it</button></>}
          </p>
        ))}
    </div>
  );
}
