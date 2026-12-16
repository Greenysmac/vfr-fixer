/**
 * Step 1: the open Premiere projects, each with a checkbox.
 */
import React from "react";
import { ProjectInfo } from "../../shared/types";

interface ProjectPickerProps {
  projects: ProjectInfo[];
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  onRefresh: () => void;
  disabled?: boolean;
}

/** A pick that leaves one project ticked closes the picker; with more ticked it stays open for the next. */
export function pickClosesPicker(ids: string[]): boolean {
  return ids.length === 1;
}

export default function ProjectPicker({
  projects,
  selectedIds,
  onSelectionChange,
  onRefresh,
  disabled,
}: ProjectPickerProps) {
  function toggle(id: string) {
    onSelectionChange(
      selectedIds.includes(id) ? selectedIds.filter((s) => s !== id) : [...selectedIds, id]
    );
  }

  return (
    <div className="projects">
      {projects.length > 0 && (
        <ul className="project-list">
          {projects.map((p) => (
            <li key={p.id}>
              <label className="check-row" title={p.path || "Not saved yet"}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(p.id)}
                  onChange={() => toggle(p.id)}
                  disabled={disabled}
                />
                <span className="project-name">{p.name.replace(/\.prproj$/i, "")}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <button className="text-button" onClick={onRefresh} disabled={disabled}>
        Refresh the list
      </button>
    </div>
  );
}
