/**
 * Step 3's action: the line saying exactly what Tag will change, the Tag
 * button, and after tagging, what changed and the Undo button.
 */
import React from "react";

interface ApplyPanelProps {
  /** False once every clip is tagged: then only the outcome and Undo show. */
  showTag: boolean;
  previewLine: string;
  tagLabel: string;
  canTag: boolean;
  tagIsPrimary: boolean;
  onTag: () => void;
  resultLine: string | null;
  resultIsError?: boolean;
  undoAvailable: boolean;
  undoLine: string | null;
  onUndo: () => void;
  busy: boolean;
}

export default function ApplyPanel({
  showTag,
  previewLine,
  tagLabel,
  canTag,
  tagIsPrimary,
  onTag,
  resultLine,
  resultIsError,
  undoAvailable,
  undoLine,
  onUndo,
  busy,
}: ApplyPanelProps) {
  // The button, its line beside it; the result in place of the line, with Undo.
  return (
    <div className="apply">
      {showTag && (
        <button type="button" className={tagIsPrimary ? "btn" : "btn2"} disabled={!canTag || busy} onClick={onTag}>
          {tagLabel}
        </button>
      )}
      {resultLine ? (
        <p className={resultIsError ? "outcome is-error" : "outcome"} role="status">
          {resultLine}
          {undoAvailable && <>{" "}<button type="button" className="lnk" onClick={onUndo} disabled={busy}>Undo</button></>}
        </p>
      ) : showTag ? <p>{previewLine}</p> : null}
      {!resultLine && undoAvailable && <p><button type="button" className="lnk" onClick={onUndo} disabled={busy}>Undo</button></p>}
      {undoAvailable && undoLine && <p className="note">{undoLine}</p>}
      {!showTag && !resultLine && !undoAvailable && <p>{previewLine}</p>}
    </div>
  );
}
