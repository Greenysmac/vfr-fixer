/**
 * What the panel does, before the first-run questions (0.5.8). The same text
 * opens later from "How it works" in the top bar, with a Back button instead
 * and a last line naming who made it, with a link to the site. The first run
 * has two blocks after the lists: test this Mac, then settings.
 */
import React from "react";
import type { WelcomeTestView } from "./machine-lines";
import { noBreakBits } from "./NoBreak";
import { welcomeLists, welcomeProjectLine } from "./guide";
import { openLink, SITE_URL } from "./About";

interface Props {
  /** The open project's name, when exactly one is open. */
  projectName: string | null;
  /** That project is already a CFR copy (its name ends in _linked to CFR media): it is relinked in place. */
  conformedCopy?: boolean;
  /** "Relink this project" is chosen (How it works after setup describes the user's settings). */
  relinkThisProject?: boolean;
  /** First run: the two start buttons. Later: one Back button. */
  firstRun: boolean;
  /** The first run's test block (welcomeTestView); none outside the first run. */
  test?: WelcomeTestView | null;
  /** "Test this Mac" and "Try again". */
  onTest?: () => void;
  /** "Why test this Mac?" */
  onWhyTest?: () => void;
  onUseRecommended: () => void;
  onChooseSettings: () => void;
  onBack: () => void;
}

export default function Welcome({ projectName, conformedCopy = false, relinkThisProject = false, firstRun, test = null, onTest, onWhyTest, onUseRecommended, onChooseSettings, onBack }: Props) {
  // The first run describes the recommended settings (a new project); later, the user's own.
  const inPlace = !!projectName && conformedCopy || (!firstRun && relinkThisProject);
  const { made, kept } = welcomeLists(projectName, inPlace);
  // One green button on screen: "Test this Mac" before the test starts, otherwise this one.
  const settingsRow = (
    <>
      <div className="actions">
        <button className={test && test.buttonPrimary ? "secondary-button" : "primary-button"} onClick={onUseRecommended}>Use recommended settings</button>
        <button className="link-button" onClick={onChooseSettings}>Choose settings first</button>
      </div>
      <p className="welcome-note">Change them any time under Preferences, top right.</p>
    </>
  );
  const status = test && test.lines.length > 0 ? (
    <div className={test.isError ? "welcome-status is-error" : "welcome-status"} role="status">
      {test.lines.map((l) => <p key={l}>{noBreakBits(l)}</p>)}
    </div>
  ) : null;
  return (
    <div className="welcome">
      <h2 className="welcome-title">Fix variable frame rate clips</h2>
      <p>Phone and screen recordings usually have a variable frame rate (VFR). In Premiere, VFR clips can drift out of sync with their sound and play back unevenly.</p>
      <p>{welcomeProjectLine(projectName, conformedCopy, !firstRun && relinkThisProject, !firstRun)}</p>
      <div className="welcome-lists">
        <div>
          <p className="welcome-label">Made new</p>
          <ul>{made.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
        <div>
          <p className="welcome-label">Left alone</p>
          <ul>{kept.map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      </div>
      {firstRun ? (
        <>
          {test && (
            <div className="welcome-block">
              <p className="welcome-label">{test.label}</p>
              {test.sentence && <p>{test.sentence}</p>}
              {/* A failed test says why before "Try again"; otherwise the button comes first and the status under it. */}
              {test.isError && status}
              {test.button && (
                <div className="actions">
                  <button className={test.buttonPrimary ? "primary-button" : "secondary-button"} disabled={test.buttonDisabled} onClick={onTest}>{test.button}</button>
                  <button className="link-button" onClick={onWhyTest}>{test.link}</button>
                </div>
              )}
              {!test.isError && status}
              {test.rows.length > 0 && (
                <div className="welcome-rows">
                  {test.rowsLabel && <p className="welcome-label">{test.rowsLabel}</p>}
                  {test.rows.map((r) => <p key={r}>{noBreakBits(r)}</p>)}
                </div>
              )}
              {test.speed && <p>{noBreakBits(test.speed)}</p>}
              {/* With no button (tested, or it can't run here), the link comes after the lines. */}
              {!test.button && <p><button className="link-button" onClick={onWhyTest}>{test.link}</button></p>}
            </div>
          )}
          {test ? <div className="welcome-block"><p className="welcome-label">Then, settings</p>{settingsRow}</div> : settingsRow}
        </>
      ) : (
        <>
          <p className="welcome-made">
            Made by Jeff Greenberg. I help make smart people smarter.{" "}
            <button className="link-button" onClick={() => openLink(SITE_URL)}>jgreenbergconsulting.com</button>
          </p>
          {/* The last line of How it works: the view that explains the test. */}
          {onWhyTest && <p><button className="link-button" onClick={onWhyTest}>{test ? test.link : "Why test this computer?"}</button></p>}
          <div className="actions">
            <button className="secondary-button" onClick={onBack}>Back</button>
          </div>
        </>
      )}
    </div>
  );
}
