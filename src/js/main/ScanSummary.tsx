/**
 * Step 2's detail: the files MediaInfo couldn't read, folded away until asked.
 */
import React from "react";
import { plural } from "./flow";

interface ScanSummaryProps {
  unreadable: Array<{ path: string; error: string }>;
}

export default function ScanSummary({ unreadable }: ScanSummaryProps) {
  if (unreadable.length === 0) return null;
  return (
    <details className="unreadable">
      <summary>Show the {plural(unreadable.length, "file")} that couldn't be read</summary>
      <ul>
        {unreadable.map((u) => (
          <li key={u.path} title={u.error}>
            <span className="unreadable-path">{u.path}</span>
            <span className="unreadable-error">{u.error}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
