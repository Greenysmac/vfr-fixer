/**
 * Step 3's choices: which column gets the tag, an optional color label, and
 * whether to add the search bin.
 */
import React from "react";
import { MetadataField } from "../../shared/types";
import { FIELD_NAMES, LABELS, SEARCH_BIN_NAME, TagChoice } from "./flow";

interface TaggingPanelProps {
  choice: TagChoice;
  onChange: (choice: TagChoice) => void;
  disabled?: boolean;
  /** Settings marks the shipped choices "(recommended)". */
  recommended?: Pick<TagChoice, "field" | "label" | "searchBin">;
}

const FIELDS: MetadataField[] = ["comment", "logNote", "description"];

export default function TaggingPanel({ choice, onChange, disabled, recommended }: TaggingPanelProps) {
  const rec = (on: boolean) => (recommended && on ? " (recommended)" : "");
  const set = (patch: Partial<TagChoice>) => onChange({ ...choice, ...patch });
  return (
    <div className="tag-options">
      <div className="option">
        <span className="option-name" id="field-label">Write [VFR] in</span>
        <div className="segmented" role="radiogroup" aria-labelledby="field-label">
          {FIELDS.map((f) => (
            <button
              key={f}
              role="radio"
              aria-checked={choice.field === f}
              className={choice.field === f ? "seg is-on" : "seg"}
              onClick={() => set({ field: f })}
              disabled={disabled}
            >
              {FIELD_NAMES[f]}
            </button>
          ))}
        </div>
        {recommended && <p className="aside">{FIELD_NAMES[recommended.field]} is recommended.</p>}
      </div>

      <div className="option">
        <label className="check-row">
          <input
            type="checkbox"
            checked={choice.label}
            onChange={() => set({ label: !choice.label })}
            disabled={disabled}
          />
          <span>Color-label the marked clips{rec(!!recommended && recommended.label)}</span>
        </label>
        {choice.label && (
          <div className="swatches" role="radiogroup" aria-label="Label color">
            {LABELS.map((l) => (
              <button
                key={l.index}
                role="radio"
                aria-checked={choice.labelIndex === l.index}
                aria-label={l.name}
                title={l.name}
                className={choice.labelIndex === l.index ? "swatch is-on" : "swatch"}
                style={{ backgroundColor: l.color }}
                onClick={() => set({ labelIndex: l.index })}
                disabled={disabled}
              />
            ))}
          </div>
        )}
      </div>

      <div className="option">
        <label className="check-row">
          <input
            type="checkbox"
            checked={choice.searchBin}
            onChange={() => set({ searchBin: !choice.searchBin })}
            disabled={disabled}
          />
          <span>Add a search bin, {SEARCH_BIN_NAME}, that lists the marked clips{rec(!!recommended && recommended.searchBin)}</span>
        </label>
      </div>
    </div>
  );
}
