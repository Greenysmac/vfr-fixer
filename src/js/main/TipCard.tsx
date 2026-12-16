/**
 * The tip card under the finished card: Jeff's why, a QR code and the link, the
 * can't-afford link, a thank-you code box that turns the card off for good, and Not now.
 */
import React, { useMemo, useRef, useState } from "react";
import { openLink } from "./About";
import { qrMatrix, qrPath } from "../lib/qr";
import { TIP_LINES, submitTipCode, tipLinkText } from "./tip";

interface Props {
  url: string;
  why: string;
  code: string;
  freeUrl: string;
  /** Not now, or the can't-afford link when there is no free-code page: hidden until the next finished conform. */
  onNotNow: () => void;
  /** A good code: kept so the card never shows again. */
  onTurnOff: () => void;
  /** Starting values, for tests. */
  initial?: { entered?: string; wrong?: boolean; accepted?: boolean };
}

export default function TipCard({ url, why, code, freeUrl, onNotNow, onTurnOff, initial = {} }: Props) {
  const [entered, setEntered] = useState(initial.entered || "");
  const [wrong, setWrong] = useState(!!initial.wrong);
  const [accepted, setAccepted] = useState(!!initial.accepted);
  const field = useRef<HTMLInputElement | null>(null);
  const matrix = useMemo(() => qrMatrix(url), [url]);
  if (accepted) return <p className="outcome" role="status">{TIP_LINES.thanks}</p>;
  const submit = () => {
    const r = submitTipCode(entered, code);
    if (r === "empty") return;
    if (r === "ok") { setAccepted(true); onTurnOff(); return; }
    setWrong(true);
    if (field.current) field.current.focus();
  };
  return (
    <div className="card tip">
      <p className="card-label">{TIP_LINES.label}</p>
      {why && <p className="card-value">{why}</p>}
      <div className="tip-row">
        {matrix && (
          <svg className="tip-qr" role="img" aria-label={TIP_LINES.qrAlt} viewBox={`0 0 ${matrix.length} ${matrix.length}`} shapeRendering="crispEdges">
            <path d={qrPath(matrix)} fill="#000" />
          </svg>
        )}
        <div className="tip-text">
          <button className="link-button" aria-label={TIP_LINES.aria.link(tipLinkText(url))} onClick={() => openLink(url)}>{tipLinkText(url)}</button>
          <p className="aside">{TIP_LINES.scan}</p>
          {freeUrl
            ? <button className="link-button" aria-label={TIP_LINES.aria.free} onClick={() => openLink(freeUrl)}>{TIP_LINES.free}</button>
            : <button className="link-button" aria-label={TIP_LINES.aria.freeNone} onClick={onNotNow}>{TIP_LINES.freeNone}</button>}
        </div>
      </div>
      <div className="tip-code">
        <label htmlFor="tip-code">{TIP_LINES.codeLabel}</label>
        <input
          id="tip-code" ref={field} type="text" value={entered} size={12} autoComplete="off" spellCheck={false}
          aria-invalid={wrong || undefined} aria-describedby={wrong ? "tip-code-wrong" : undefined}
          onChange={(e) => { setEntered(e.target.value); setWrong(false); }}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
        />
        <button className="secondary-button" aria-label={TIP_LINES.aria.turnOff} disabled={!entered.trim()} onClick={submit}>{TIP_LINES.turnOff}</button>
      </div>
      {wrong && <p className="aside is-error" id="tip-code-wrong">{TIP_LINES.wrong}</p>}
      <div>
        <button className="link-button" aria-label={TIP_LINES.aria.notNow} onClick={onNotNow}>{TIP_LINES.notNow}</button>
      </div>
    </div>
  );
}
