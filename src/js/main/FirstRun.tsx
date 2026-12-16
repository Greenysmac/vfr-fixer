/**
 * The first run on its own screen, the test and its results. The words and which tiles light
 * come from first-run.ts; this only draws them.
 */
import React from "react";
import type { Tile, TestScreenWords } from "./first-run";
import { firstRunWords } from "./first-run";
import { Header, Footer, IconCheck, IconGear } from "./Chrome";
import { noBreakBits as nb } from "./NoBreak";

export function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <ul className="tiles" aria-label="What plays in real time here">
      {tiles.map((t) => (
        <li key={t.title} className={`tile ${t.lit ? "lit" : t.result === "waiting" ? "wait" : "dark"}`}>
          <span className="t">{t.title}</span>
          <span className="u">{t.use}</span>
          <span className="r">{t.lit ? <IconCheck /> : t.result === "waiting" ? null : <span className="ring" aria-hidden="true" />}{t.words}</span>
        </li>
      ))}
    </ul>
  );
}

function SettingsTip({ text }: { text: string }) {
  // "Settings" is bold, as in the design.
  const at = text.indexOf("Settings");
  return (
    <p className="settings-tip">
      <span className="gear-inline" aria-hidden="true"><IconGear /></span>
      <span>{at < 0 ? text : <>{text.slice(0, at)}<b>Settings</b>{text.slice(at + 8)}</>}</span>
    </p>
  );
}

/** The first screen: the big title, Let's test this computer, Test, the Settings tip and the GitHub footer. */
export function FirstScreen({ onTest, onWhyTest, canTest, whyLabel, notice, headingRef, onHelp }: {
  onHelp?: () => void;
  onTest: () => void;
  onWhyTest?: () => void;
  /** False when the test can't run here (no FFmpeg, or outside Premiere). */
  canTest: boolean;
  whyLabel: string;
  /** A line instead of the test, when it can't run. */
  notice?: string | null;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  const w = firstRunWords();
  return (
    <div className="single">
      {/* The gear is lit to point at it; it does nothing here, where the test already is. */}
      <Header noName onHelp={onHelp} lit="settings" />
      <div className="hello">
        <h1 className="brand">{w.title}</h1>
        <p className="what">{w.what}</p>
      </div>
      <section className="next">
        <h2 ref={headingRef} tabIndex={-1}>{w.heading}</h2>
        <p className="say">{w.say}</p>
        {notice && <p className="say is-error" role="status">{nb(notice)}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={onTest} disabled={!canTest}>{w.button}</button>
          {onWhyTest && <button type="button" className="lnk small" onClick={onWhyTest}>{whyLabel}</button>}
        </div>
      </section>
      <SettingsTip text={w.settingsTip} />
      <Footer big />
    </div>
  );
}

/** Testing, and the results. From Settings the button reads Done and goes back there. */
export function TestScreen({ words, testing, fromSettings, onContinue, onRetry, onWhyTest, whyLabel, headingRef, onHelp, onSettings }: {
  words: TestScreenWords;
  testing: boolean;
  fromSettings: boolean;
  onContinue: () => void;
  onRetry?: () => void;
  onWhyTest?: () => void;
  whyLabel: string;
  headingRef?: React.Ref<HTMLHeadingElement>;
  onHelp?: () => void;
  onSettings?: () => void;
}) {
  const failed = !testing && !!words.retry;
  return (
    <div className="single">
      <Header lit="settings" onHelp={onHelp} onSettings={onSettings} locked={testing} />
      <section className="next" role={testing ? "status" : undefined} aria-busy={testing || undefined}>
        <div className="titled">
          {!testing && !failed && <span className="badge"><IconCheck /></span>}
          <h2 ref={headingRef} tabIndex={-1}>{words.heading}</h2>
        </div>
        <p className={failed ? "say is-error" : "say"} role={failed ? "alert" : undefined}>{nb(words.say)}</p>
        {testing && <div className="progress is-busy" role="progressbar" aria-label="Testing this computer"><b /></div>}
        <Tiles tiles={words.tiles} />
        {words.making && <p className="made">{words.making.replace(/:.*$/, "")}: <b>{words.making.replace(/^[^:]*:\s*/, "")}</b></p>}
        {!testing && (
          <div className="actions">
            {words.retry && onRetry
              ? <><button type="button" className="btn" onClick={onRetry}>{words.retry}</button>{words.button && <button type="button" className="btn2" onClick={onContinue}>{words.button}</button>}</>
              : words.button && <button type="button" className="btn" onClick={onContinue}>{words.button}</button>}
            {onWhyTest && <button type="button" className="lnk small" onClick={onWhyTest}>{whyLabel}</button>}
          </div>
        )}
      </section>
      {words.tip && <SettingsTip text={words.tip} />}
      <Footer big={!fromSettings} />
    </div>
  );
}
