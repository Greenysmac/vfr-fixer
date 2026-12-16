/**
 * The clip list of Scan, Fixing and Done: one row per clip with its frame-timing strip, the
 * rate ("30 fps, dips to 18"), the 10-bit chip and its state; in Scan the tick box decides what is fixed. The clips
 * that were already steady sit in a closed group under the list. Several projects get one heading each.
 */
import React from "react";
import type { RowView } from "./screens";
import { seedOf, clipsWord } from "./screens";
import { Strip, IconCheck, STEADY_COLOR, DRIFT_COLOR, OFF_COLOR } from "./Chrome";
import { noBreakBits as nb } from "./NoBreak";

export interface ClipGroup {
  /** The project's name, shown only when there is more than one group. */
  title: string;
  rows: RowView[];
}

export interface SteadyClip {
  name: string;
  frameRate: string | null;
}

function Row({ r, onToggle, disabled }: { r: RowView; onToggle?: (id: string) => void; disabled?: boolean }) {
  const color = r.steady ? STEADY_COLOR : r.tone === "skip" ? OFF_COLOR : DRIFT_COLOR;
  const inner = (
    <>
      {r.checkable && onToggle ? (
        <input className="chk" type="checkbox" checked={r.checked} disabled={disabled} onChange={() => onToggle(r.id)} aria-label={`Fix ${r.name}`} />
      ) : <span className="chk" />}
      <span className="tick"><Strip seed={seedOf(r.name)} steady={r.steady} color={color} /></span>
      <span className="nm">
        {r.name}
        {r.chip && <span className="chip">{r.chip}</span>}
        {r.seqChip && <span className="chip">In a sequence</span>}
        {r.tagged && <span className="chip">Marked</span>}
      </span>
      <span className="sub">{r.sub}</span>
      <span className={`state st-${r.tone}`}>
        {r.tone === "done" ? <IconCheck size={13} /> : r.tone === "now" && r.fraction !== null ? <span className="mini" aria-hidden="true"><b style={{ width: `${Math.round(r.fraction * 100)}%` }} /></span> : <span className="s-dot" aria-hidden="true" />}
        {r.state}
      </span>
      {r.detail && <span className="why">{nb(r.detail)}</span>}
    </>
  );
  const cls = `row${r.checkable && !r.checked ? " is-off" : ""}${r.tone === "skip" && !r.checkable ? " is-off" : ""}`;
  return r.checkable && onToggle
    ? <label className={cls}>{inner}</label>
    : <div className={cls}>{inner}</div>;
}

/** While fixing, the clips whose new file is made (Made) or already plays (Fixed), so the count moves with the rows. */
export function madeCount(rows: Array<{ state: string; tone: string }>): number {
  return rows.filter((r) => r.state === "Made" || r.tone === "done").length;
}

/**
 * The Scan header when no row has a tick box: every clip fixed, or every one left is in a sequence (the switch is off,
 * and Next turns it on), so "All 2 fixed" is never said of clips nothing fixed.
 */
export function noneChoosable(rows: Array<{ state: string; tone: string }>): string {
  const done = rows.filter((r) => r.tone === "done").length;
  if (done === rows.length) return `All ${rows.length} fixed`;
  const seq = rows.filter((r) => r.state === "In a sequence").length;
  if (seq === rows.length) return `All ${seq} in a sequence`;
  if (seq + done === rows.length) return `${seq} in a sequence, ${done} fixed`;
  return "None chosen";
}

export default function ClipList({ mode, groups, steady, steadyCount, onToggle, onSetAll, disabled, fixedCount }: {
  mode: "scan" | "fixing" | "done";
  groups: ClipGroup[];
  steady?: SteadyClip[];
  /** How many clips the scan found steady, when the names aren't known. */
  steadyCount?: number;
  onToggle?: (id: string) => void;
  onSetAll?: (on: boolean) => void;
  disabled?: boolean;
  fixedCount?: number;
}) {
  const all = groups.reduce<RowView[]>((a, g) => a.concat(g.rows), []);
  const choosable = all.filter((r) => r.checkable);
  const chosen = choosable.filter((r) => r.checked).length;
  const allOn = choosable.length > 0 && chosen === choosable.length;
  const title = mode === "scan" ? "Clips that drift" : "Clips";
  const count = mode === "scan"
    ? (choosable.length === 0 ? noneChoosable(all) : `${chosen} of ${choosable.length} chosen`)
    : mode === "fixing" ? `${madeCount(all)} of ${all.filter((r) => r.tone !== "skip" || r.state === "Stopped").length} made` : `${fixedCount || 0} fixed`;
  const steadyN = steady && steady.length ? steady.length : steadyCount || 0;
  // Nothing found to fix: only the steady clips show.
  if (all.length === 0) {
    return steadyN > 0 ? (
      <section className="clips" aria-label="Clips">
        <div className="rows">{steadyGroup()}</div>
      </section>
    ) : null;
  }
  function steadyGroup() {
    return (
      <details className="fine">
        <summary>{clipsWord(steadyN)} already steady</summary>
        {steady && steady.map((c, i) => (
          <div className="row is-fine" key={c.name + i}>
            <span className="chk" />
            <span className="tick"><Strip seed={1} steady color={OFF_COLOR} /></span>
            <span className="nm">{c.name}</span>
            <span className="sub">{c.frameRate ? `${Math.round(parseFloat(c.frameRate) * 100) / 100} fps, steady` : "Steady"}</span>
            <span className="state st-fine">Fine</span>
          </div>
        ))}
      </details>
    );
  }
  return (
    <section className="clips" aria-label="Clips">
      <div className="clips-head">
        <h3>{title}</h3>
        <span className="count">{count}</span>
        {mode === "scan" && onSetAll && choosable.length > 0 && (
          <label className="sel">
            <input type="checkbox" checked={allOn} disabled={disabled} ref={(el) => { if (el) el.indeterminate = chosen > 0 && !allOn; }} onChange={() => onSetAll(!allOn)} />
            Fix all
          </label>
        )}
      </div>
      <div className="rows">
        {groups.map((g) => (
          <React.Fragment key={g.title}>
            {groups.length > 1 && <div className="group-head">{g.title}, {g.rows.filter((r) => r.checked).length} to fix</div>}
            {g.rows.map((r) => <Row key={r.id} r={r} onToggle={mode === "scan" ? onToggle : undefined} disabled={disabled} />)}
          </React.Fragment>
        ))}
        {steadyN > 0 && steadyGroup()}
      </div>
    </section>
  );
}
