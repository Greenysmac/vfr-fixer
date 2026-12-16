/**
 * The per-file questions in Fix's Needs your answer, one per group, for files the chosen encoder can't keep. The
 * words come from codec-choice.ts; this only draws them.
 */
import React from "react";
import type { FileChoice } from "../../shared/conform/plan";
import type { DecisionGroup, GroupView } from "./codec-choice";
import { noBreakBits as nb } from "./NoBreak";

/** One group's question, its answers laid out like the other Fix choices. */
export function GroupQuestion({ group, view, onAnswer }: { group: DecisionGroup; view: GroupView; onAnswer: (c: FileChoice) => void }) {
  const qid = "dq-" + group.key.replace(/[^A-Za-z0-9]+/g, "-");
  return (
    <>
      <p className="decision-name" id={qid}>
        <b>{view.title}</b> {nb(view.reason)}
      </p>
      {view.names && <p className="note decision-files">{nb(view.names)}</p>}
      <div className="choices" role="radiogroup" aria-labelledby={qid}>
        {view.options.map((o) => (
          <label key={o.choice} className={`choice slim${group.choice === o.choice ? " on" : ""}`}>
            <input type="radio" name={"d:" + group.key} checked={group.choice === o.choice} onChange={() => onAnswer(o.choice)} />
            <b>{nb(o.label)}</b>
            <span />
            {o.aside && <span className="sub">{nb(o.aside)}</span>}
          </label>
        ))}
      </div>
    </>
  );
}
