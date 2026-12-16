/**
 * Step 2 and 3: the Fix choices (Quality with its size tags, Where the new files go, Which
 * project plays the new files), the running view with the time left, and the Done record. The Conform panel holds the
 * state and the run; these only draw.
 */
import React, { useEffect, useState } from "react";
import type { Codec, HevcMode } from "../../shared/conform/encode";
import type { Layout } from "../../shared/conform/plan";
import type { QualityView } from "./quality-choice";
import type { CodecOptionView, HevcWaysView } from "./codec-choice";
import { SIZING_LINE } from "./codec-choice";
import type { PlaceChoices, ProjectChoices, PlaysLine } from "./fix-choices";
import type { DoneView } from "./run-report";
import { runProgress } from "./time-left";
import type { ProgressStatus } from "./time-left";
import type { RunStage } from "./conform-lines";
import { Strip, IconCheck, STEADY_COLOR, DRIFT_COLOR } from "./Chrome";
import { seedOf } from "./screens";
import { noBreakBits as nb } from "./NoBreak";

const TAG_CLASS: Record<string, string> = { "not-big": "ok", bigger: "mid", "very-big": "big", unknown: "" };

/** Quality: the two formats with their size tags; Fast or Smaller, slower under HEVC while it is offered. */
export function QualityGroup({ views, options, chosen, disabled, onChoose, ways, waysLine, onHevcMode, smallerGone, intro }: {
  views: QualityView[];
  options: CodecOptionView[];
  chosen: Codec;
  disabled: boolean;
  onChoose: (c: Codec) => void;
  ways: HevcWaysView | null;
  /** "Smaller, slower makes files about 30% smaller and takes longer." */
  waysLine: string | null;
  onHevcMode: (m: HevcMode) => void;
  /** Smaller, slower was the setting but isn't offered for these files. */
  smallerGone: boolean;
  /** Lines above the choices (the test running, or never run), with their buttons. */
  intro?: React.ReactNode;
}) {
  return (
    <div className="group g-q">
      <h3 id="q-quality">Quality</h3>
      {intro}
      <div className="choices" role="radiogroup" aria-labelledby="q-quality">
        {views.map((q) => {
          const o = options.find((x) => x.codec === q.codec);
          const enabled = !o || o.enabled;
          const on = enabled && q.codec === chosen;
          const offId = `q-off-${q.codec}`;
          return (
            <React.Fragment key={q.codec}>
              <label className={`choice${on ? " on" : ""}${enabled ? "" : " is-off"}`}>
                <input type="radio" name="codec" value={q.codec} checked={on} disabled={disabled || !enabled} aria-describedby={o && o.off ? offId : undefined} onChange={() => onChoose(q.codec)} />
                <b>{q.name}</b>
                {q.tag ? <span className={`size-tag ${TAG_CLASS[q.verdict]}`}>{q.tag}</span> : <span />}
                <span className="sub">{enabled ? nb(q.sub) : nb(q.description)}</span>
                {o && o.off && <span className="sub" id={offId}>{nb(o.off)}</span>}
                {o && enabled && o.tenBit && <span className="sub">{nb(o.tenBit)}</span>}
                {o && enabled && o.software && !ways && <span className="sub">{nb(o.software)}</span>}
                {o && enabled && o.notes.map((n) => <span key={n} className="sub is-warning">{nb(n)}</span>)}
                {q.codec === "hevc" && on && smallerGone && <span className="sub">These files are made Fast. Smaller, slower isn't offered for them.</span>}
              </label>
              {q.codec === "hevc" && on && ways && (
                <div className="ways" role="radiogroup" aria-label={ways.label}>
                  <div className="ways-row">
                    {ways.ways.map((w) => (
                      <label key={w.mode} className="way">
                        <input type="radio" name="hevc-mode" checked={ways.chosen === w.mode} disabled={disabled || !!ways.pending} onChange={() => onHevcMode(w.mode)} />
                        {w.mode === "fast" ? "Fast" : "Smaller, slower"}
                      </label>
                    ))}
                  </div>
                  {ways.pending ? <p className="sub">{SIZING_LINE}</p> : waysLine && <p className="sub">{waysLine}</p>}
                  {ways.ways.map((w) => w.software ? <p key={w.mode} className="sub">{nb(w.software)}</p> : null)}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

/** Where the new files go, with the folder and Choose under "In one folder". */
export function PlaceGroup({ place, disabled, onChoose, onChooseFolder }: { place: PlaceChoices; disabled: boolean; onChoose: (l: Layout) => void; onChooseFolder?: () => void }) {
  return (
    <div className="group g-l">
      <h3 id="q-place">{place.question}</h3>
      <div className="choices" role="radiogroup" aria-labelledby="q-place">
        {place.choices.map((c) => (
          <label key={c.layout} className={`choice slim${c.chosen ? " on" : ""}`}>
            <input type="radio" name="where" value={c.layout} checked={c.chosen} disabled={disabled} onChange={() => onChoose(c.layout)} />
            <b>{c.title}</b>
            <span />
            {c.sub && c.chosen && <span className="sub">{nb(c.sub)}</span>}
            {c.layout === "flat" && c.chosen && (
              <span className="folder">
                {c.folder && <code>{c.folder}</code>}
                {onChooseFolder && <button type="button" className="lnk" disabled={disabled} onClick={(e) => { e.preventDefault(); onChooseFolder(); }}>{c.folder ? "Choose another" : "Choose"}</button>}
              </span>
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

function Plays({ lines }: { lines: PlaysLine[] }) {
  return (
    <span className="who-plays">
      {lines.map((l) => (
        <span className="wp" key={l.project + l.words}>
          <Strip seed={4} steady={l.steady} color={l.steady ? STEADY_COLOR : DRIFT_COLOR} w={40} h={12} n={9} />
          <span><span className="pn">{l.project}</span> <span className="pw">{l.words}</span></span>
        </span>
      ))}
    </span>
  );
}

/** Which project plays the new files: a copy (Safest) or this project, each with the small drawing of who plays what. */
export function ProjectGroup({ choices, disabled, onChoose }: { choices: ProjectChoices; disabled: boolean; onChoose: (relinkThisProject: boolean) => void }) {
  return (
    <div className="group g-p">
      <h3 id="q-project">{choices.question}</h3>
      <div className="choices" role="radiogroup" aria-labelledby="q-project">
        {choices.choices.map((c) => (
          <label key={String(c.relinkThisProject)} className={`choice${c.chosen ? " on" : ""}${c.disabled ? " is-off" : ""}`}>
            <input type="radio" name="link" checked={c.chosen} disabled={disabled || c.disabled} onChange={() => onChoose(c.relinkThisProject)} />
            <b>{c.title}</b>
            {c.tag ? <span className="size-tag rec">{c.tag}</span> : <span />}
            <span className="sub">{c.sub}</span>
            <Plays lines={c.plays} />
          </label>
        ))}
      </div>
      {choices.note && <p className="note is-error">{choices.note}</p>}
    </div>
  );
}

/** The running view: progress, the time left (ticking each second), Stop. */
export function FixingCard({ clips, stage, statuses, weights, startedAt, stop, onStop, headingRef }: {
  clips: number;
  stage: RunStage;
  statuses: ProgressStatus[] | null;
  weights: Record<string, number | null>;
  startedAt: Date;
  stop: { show: boolean; enabled: boolean };
  onStop: () => void;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const p = runProgress({ stage, statuses, weights, startedAt, now });
  const pct = Math.round(p.progress * 100);
  return (
    <section className="next fixing">
      <h2 ref={headingRef} tabIndex={-1}>Fixing {clips === 1 ? "1 clip" : `${clips} clips`}</h2>
      <p className="say" role="status" aria-live="polite">{p.line}</p>
      <div className="progress" role="progressbar" aria-label="Fixing" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><b style={{ width: `${pct}%` }} /></div>
      <div className="actions">
        {stop.show && <button type="button" className="btn2" disabled={!stop.enabled} onClick={onStop}>Stop</button>}
        <span className="after">{stage === "project" ? "Changing the project now. Stop works only while files are being made." : "Stop keeps the files already made."}</span>
      </div>
    </section>
  );
}

/** One file that didn't go as planned, for the Done card. */
export interface DoneProblem {
  name: string;
  line: string;
}

/** The Done record: the heading, the facts, Show the files, Save a summary, and what didn't go as planned. */
export function DoneCard({ view, onReveal, saved, onSave, onShowSaved, problems, outcome, children, headingRef, canSave, primary, quietSave = false }: {
  /** The one main button when something failed ("Fix the 1 that failed"); Save a summary is secondary then. */
  primary?: React.ReactNode;
  /** Another main button is up (Put back's confirm), so Save a summary is secondary. */
  quietSave?: boolean;
  view: DoneView;
  onReveal: (paths: string[]) => void;
  /** The summary was saved (its file name and folder name), or couldn't be (the line), or neither yet. */
  saved: { file: string; next: string } | { error: string } | null;
  onSave: () => void;
  onShowSaved: () => void;
  problems: DoneProblem[];
  outcome?: React.ReactNode;
  children?: React.ReactNode;
  headingRef?: React.Ref<HTMLHeadingElement>;
  canSave: boolean;
}) {
  return (
    <section className={`next donecard${view.isError ? " is-error" : ""}`}>
      <div className="titled">
        {view.clean && <span className="badge"><IconCheck /></span>}
        <h2 ref={headingRef} tabIndex={-1} role="status">{view.heading}</h2>
      </div>
      {outcome}
      <dl className="facts">
        {view.facts.map((f) => (
          <React.Fragment key={f.label}>
            <dt>{f.label}</dt>
            <dd>
              {nb(f.text)}
              {f.reveal && f.reveal.length > 0 && <>{" "}<button type="button" className="lnk small" onClick={() => onReveal(f.reveal!)}>Show the files</button></>}
            </dd>
          </React.Fragment>
        ))}
      </dl>
      {problems.length > 0 && (
        <div className="problems">
          <h3>Didn't go as planned</h3>
          <ul>{problems.map((p) => <li key={p.name}><b>{p.name}</b>. {nb(p.line)}</li>)}</ul>
        </div>
      )}
      {primary && <div className="actions">{primary}</div>}
      <div className="save">
        {saved && "file" in saved ? (
          <p className="saved" role="status"><IconCheck />Saved <b>{saved.file}</b> next to {saved.next}. <button type="button" className="lnk" onClick={onShowSaved}>Show it</button></p>
        ) : (
          <>
            <button type="button" className={primary || quietSave ? "btn2" : "btn"} onClick={onSave} disabled={!canSave}>Save a summary</button>
            <p>A text file next to the project: what was fixed, where the files are, and how to undo it.</p>
            {saved && "error" in saved && <p className="note is-error" role="alert">{saved.error}</p>}
          </>
        )}
      </div>
      {children}
    </section>
  );
}

/** "Smaller, slower makes files about 30% smaller and takes longer.", from the two estimates; null when not known. */
export function waysLine(fastBytes: number, smallerBytes: number): string | null {
  if (!(fastBytes > 0) || !(smallerBytes > 0) || smallerBytes >= fastBytes) return null;
  const pct = Math.round((1 - smallerBytes / fastBytes) * 100);
  if (pct < 1) return null;
  return `Smaller, slower makes files about ${pct}% smaller and takes longer.`;
}

export { seedOf };
