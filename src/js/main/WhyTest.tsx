/**
 * "Why test this Mac?". Opens in place of the panel body, the way How
 * it works does; Back returns to where the person was. The chart is an ordered list in one column: each step has the
 * main flow's step dot, questions are dashed boxes, and their answers are indented rows with mono labels.
 */
import React, { useEffect, useRef } from "react";
import { noBreakBits } from "./NoBreak";
import { openLink } from "./About";
import { Header } from "./Chrome";
import type { WhyStep, WhyThisMac } from "./why-test";
import { whyText, focusWhyTitle, WHY_GITHUB_LINE, WHY_PAGE_URL } from "./why-test";
import type { Place } from "./codec-choice";

interface Props {
  place: Place;
  chart: WhyStep[];
  thisMac: WhyThisMac;
  onTest?: () => void;
  onBack: () => void;
  /** The GitHub page; the line is hidden while it is "". */
  pageUrl?: string;
}

export function WhyChart({ steps }: { steps: WhyStep[] }) {
  return (
    <ol className="why-chart">
      {steps.map((s) => (
        <li key={s.n} className="why-step">
          <div className="why-rail" aria-hidden="true"><span className="step-dot">{s.n}</span></div>
          <div className="why-body">
            <div className={s.question ? "why-box is-question" : "why-box"}>
              <p className="why-title">{noBreakBits(s.title)}</p>
              {s.sub && <p className="why-sub">{noBreakBits(s.sub)}</p>}
              {s.chip && <p className="why-mark"><span className="chip">{noBreakBits(s.chip)}</span></p>}
            </div>
            {s.answers.length > 0 && (
              <ul className="why-answers">
                {s.answers.map((a) => (
                  <li key={a.label} className="why-answer">
                    <span className="why-answer-label">{a.label}</span>{" "}
                    <span>{noBreakBits(a.text)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function WhyTest(p: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  // The view opens at its title, so a screen reader starts there.
  useEffect(() => focusWhyTitle(title.current), []);
  return <WhyTestView {...p} titleRef={title} />;
}

/** The view itself, without hooks. */
export function WhyTestView({ place, chart, thisMac, onTest, onBack, pageUrl = WHY_PAGE_URL, titleRef }: Props & { titleRef?: React.Ref<HTMLHeadingElement> }) {
  const t = whyText(place);
  const m = thisMac;
  return (
    <div className="welcome why">
      {/* The same header row as Settings and How it works: Back at the top, the view's name beside it. */}
      <Header title={t.title} onBack={onBack} />
      <h2 className="visually-hidden" tabIndex={-1} ref={titleRef}>{t.title}</h2>
      {t.intro.map((p) => <p key={p}>{p}</p>)}

      <p className="welcome-label">{t.chartLabel}</p>
      <WhyChart steps={chart} />

      <p className="welcome-label">{t.smallLabel}</p>
      {t.small.map((p) => <p key={p}>{noBreakBits(p)}</p>)}
      <ul className="why-figures">
        {t.figures.map((f) => (
          <li key={f.label}><span className="why-figure-label">{f.label}</span><span className="why-figure">{f.value}</span></li>
        ))}
      </ul>
      <p className="welcome-note">{t.figuresCaption}</p>

      <p className="welcome-label">{t.tenBitLabel}</p>
      <p>{noBreakBits(t.tenBit)}</p>

      <div className="welcome-block">
        <p className="welcome-label">{t.machineLabel}</p>
        {m.rows.length > 0 && (
          <div className="welcome-rows">
            {m.rowsLabel && <p className="welcome-label">{m.rowsLabel}</p>}
            {m.rows.map((r) => <p key={r}>{noBreakBits(r)}</p>)}
          </div>
        )}
        {m.line && <p>{m.line}</p>}
        {m.error && <div className="welcome-status is-error" role="status"><p>{m.error}</p></div>}
        {m.button && onTest && (
          <div className="actions">
            <button className={m.buttonPrimary ? "primary-button" : "secondary-button"} disabled={m.buttonDisabled} onClick={onTest}>{m.button}</button>
          </div>
        )}
        {m.status && <div className="welcome-status" role="status"><p>{m.status}</p></div>}
      </div>

      {pageUrl && <p><button className="link-button" onClick={() => openLink(pageUrl)}>{WHY_GITHUB_LINE}</button></p>}

      <div className="actions">
        <button className="secondary-button" onClick={onBack}>Back</button>
      </div>
    </div>
  );
}
