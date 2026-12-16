/**
 * Settings, from the gear: this computer's test with Test again,
 * the starting choices for Fix read back with Change (which opens that one choice in place, in Fix's words), Marking
 * clips, Notes before fixing, Reset to recommended (asked in place; the test result stays), and the panel's version
 * with the update check's line and its checkbox.
 * Every change is saved at once; Back leaves.
 */
import React from "react";
import type { PanelSettings } from "../lib/settings";
import type { Tile } from "./first-run";
import { SETTINGS_TEST } from "./first-run";
import TaggingPanel from "./TaggingPanel";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { WARNING_GROUPS } from "../../shared/conform/warnings";
import { placeChoices, projectChoices, withPlaceChoice, withProjectChoice, pickPlace } from "./fix-choices";
import { Tiles } from "./FirstRun";
import { Header, Footer } from "./Chrome";
import { noBreakBits as nb } from "./NoBreak";
import { shownPath } from "../../shared/conform/results";
import { openLink } from "./About";
import { UPDATE_CHECK_LABEL } from "./update-check";
import type { UpdateLine } from "./update-check";

export interface SettingsTestView {
  /** "Tested Tue 12/15 at 2:31 pm. Lit up means it plays in real time here.", or "Not tested yet." */
  line: string;
  tiles: Tile[];
  making: string | null;
  /** The test is running now. */
  checking: boolean;
  /** Why the last test didn't finish, or null. */
  error: string | null;
  ffmpegLine: string | null;
  /** The test can run here (FFmpeg found, inside Premiere). */
  canTest: boolean;
  tested: boolean;
  /** Fix can offer Smaller, slower here (smallerEverOffered); without it Settings shows no Fast or Smaller, slower. */
  smallerOffered?: boolean;
}

/** Settings' name for the choice the test makes, which Fix shows as the one it picked. */
export const TEST_PICKS = "Small files where this computer plays them, otherwise Editing files";

/** The starting choices as one line each, from the saved settings. */
export function startingChoices(s: PanelSettings, smallerShown = true): Array<{ label: string; value: string; target: string }> {
  return [
    { label: "Quality", value: !s.codecPicked ? TEST_PICKS : s.codec === "hevc" ? `Small files (HEVC)${s.hevcMode === "smaller" && smallerShown ? ", smaller, slower" : ""}` : "Editing files (ProRes 422)", target: "set-quality" },
    { label: "New files", value: s.layout === "flat" ? (s.folder ? `In one folder, ${shownPath(s.folder)}` : "In one folder, not chosen yet") : s.layout === "beside" ? "Inside each original folder" : "Next to the original files", target: "set-where" },
    { label: "Project", value: s.relinkThisProject ? "This project" : "A copy. Leave this project alone.", target: "set-project" },
  ];
}

type Which = "set-quality" | "set-where" | "set-project";

/** One choice opened in place under its read-back line, laid out as on Fix. */
function Radios({ id, label, items, onPick }: {
  id: string;
  label: string;
  items: Array<{ key: string; title: string; sub?: string | null; chosen: boolean; disabled?: boolean; extra?: React.ReactNode }>;
  onPick: (key: string) => void;
}) {
  return (
    <div className="choices set-open" role="radiogroup" aria-label={label} id={id}>
      {items.map((c) => (
        <label key={c.key} className={`choice slim${c.chosen ? " on" : ""}${c.disabled ? " is-off" : ""}`}>
          <input type="radio" name={id} checked={c.chosen} disabled={c.disabled} onChange={() => onPick(c.key)} />
          <b>{c.title}</b>
          <span />
          {c.sub && <span className="sub">{nb(c.sub)}</span>}
          {c.extra}
        </label>
      ))}
    </div>
  );
}

export default function SettingsScreen({ settings, test, version, onBack, onHelp, onTest, onWhyTest, whyLabel, onChooseFolder, onChange, headingRef, conformedCopy, projectName, projectPath, locked, initialOpen, updateLine }: {
  settings: PanelSettings;
  test: SettingsTestView;
  version: string;
  onBack: () => void;
  onHelp?: () => void;
  onTest: () => void;
  onWhyTest?: () => void;
  whyLabel: string;
  onChooseFolder: () => string | null;
  /** Every change is saved at once. */
  onChange: (s: PanelSettings) => void;
  headingRef?: React.Ref<HTMLHeadingElement>;
  conformedCopy?: boolean;
  projectName?: string | null;
  projectPath?: string | null;
  locked?: boolean;
  /** The gallery's drawn states: one choice open, or the reset asked. */
  initialOpen?: Which | "reset" | null;
  /** The update check's line under the version (update-check.ts); none when not given. */
  updateLine?: UpdateLine | null;
}) {
  const [open, setOpen] = React.useState<Which | null>(initialOpen && initialOpen !== "reset" ? initialOpen : null);
  const [asking, setAsking] = React.useState(initialOpen === "reset");
  const s = settings;
  const save = (patch: Partial<PanelSettings>) => onChange({ ...s, ...patch, setupDone: true });
  const name = projectName || "this project";
  const proj = projectChoices({ projectPath: projectPath || `/${name}.prproj`, name, relinkThisProject: s.relinkThisProject, exists: () => false });
  const place = placeChoices(s);
  const editor = (w: Which) => {
    if (w === "set-quality") {
      return (
        <Radios id="set-quality" label="Quality" onPick={(k) => save(k === "test" ? { codecPicked: false } : { codec: k as "hevc" | "prores", codecPicked: true })} items={[
          { key: "test", title: TEST_PICKS, chosen: !s.codecPicked },
          {
            key: "hevc", title: "Small files (HEVC)", sub: "Looks like the original.", chosen: s.codecPicked && s.codec === "hevc",
            extra: s.codecPicked && s.codec === "hevc" && test.smallerOffered !== false ? (
              <span className="ways-row" role="radiogroup" aria-label="How to make HEVC">
                <label className="way"><input type="radio" name="set-hevc-mode" checked={s.hevcMode !== "smaller"} onChange={() => save({ hevcMode: "fast" })} />Fast</label>
                <label className="way"><input type="radio" name="set-hevc-mode" checked={s.hevcMode === "smaller"} onChange={() => save({ hevcMode: "smaller" })} />Smaller, slower</label>
              </span>
            ) : null,
          },
          { key: "prores", title: "Editing files (ProRes 422)", sub: "For heavy color work.", chosen: s.codecPicked && s.codec === "prores" },
        ]} />
      );
    }
    if (w === "set-where") {
      return (
        <Radios id="set-where" label={place.question} onPick={(k) => {
          onChange({ ...pickPlace(s, k as any), setupDone: true });
        }} items={place.choices.map((c) => ({
          key: c.layout, title: c.title, chosen: c.chosen,
          // The place beside the originals is only known on Fix, from the files.
          sub: c.layout === "mirror" ? "In a new folder beside the folder the original files are in." : c.sub,
          extra: c.layout === "flat" && c.chosen ? (
            <span className="folder">
              {c.folder && <code>{c.folder}</code>}
              <button type="button" className="lnk" onClick={(e) => { e.preventDefault(); const f = onChooseFolder(); if (f) onChange({ ...withPlaceChoice(s, "flat", f), setupDone: true }); }}>{c.folder ? "Choose another" : "Choose"}</button>
            </span>
          ) : null,
        }))} />
      );
    }
    return (
      <>
        <Radios id="set-project" label={proj.question} onPick={(k) => onChange({ ...withProjectChoice(s, k === "this"), setupDone: true })} items={proj.choices.map((c) => ({
          key: c.relinkThisProject ? "this" : "copy", title: c.title.replace(/^This project, .*\.$/, "This project."), sub: c.sub, chosen: c.chosen,
        }))} />
        {conformedCopy && projectName && <p className="note">{projectName} is already a copy made by VFR Fixer, so it plays the new files itself, whichever is picked here.</p>}
      </>
    );
  };
  return (
    <div className="single settings">
      <Header title="Settings" onBack={onBack} onHelp={onHelp} lit="settings" />
      <h1 className="visually-hidden" ref={headingRef} tabIndex={-1}>Settings</h1>
      <section className="next" aria-labelledby="set-computer">
        <h2 className="sect" id="set-computer">{SETTINGS_TEST.heading}</h2>
        <p className="sect-note">{test.line}</p>
        <Tiles tiles={test.tiles} />
        {test.making && <p className="made">{test.making}</p>}
        {test.checking && <p className="note" role="status">Testing this computer. It takes less than a minute.</p>}
        {test.error && <p className="note is-error" role="alert">{nb(test.error)}</p>}
        <div className="actions">
          <button type="button" className="btn2" disabled={!test.canTest || test.checking || locked} onClick={onTest}>{test.checking ? "Testing" : test.tested ? SETTINGS_TEST.button : "Test this computer"}</button>
          {onWhyTest && <button type="button" className="lnk small" onClick={onWhyTest}>{whyLabel}</button>}
        </div>
      </section>
      <section className="next" aria-labelledby="set-start">
        <h2 className="sect" id="set-start">Starting choices for Fix</h2>
        <p className="sect-note">Step 2 opens with these. You can change them there each time.</p>
        <dl className="defaults">
          {startingChoices(s, test.smallerOffered !== false).map((c) => (
            <React.Fragment key={c.label}>
              <dt>{c.label}</dt>
              <dd>{c.value}</dd>
              <dd>
                <button type="button" className="lnk" aria-expanded={open === c.target} aria-controls={c.target} aria-label={`${open === c.target ? "Close" : "Change"} ${c.label.toLowerCase()}`} onClick={() => setOpen(open === c.target ? null : (c.target as Which))}>
                  {open === c.target ? "Done" : "Change"}
                </button>
              </dd>
              {open === c.target && <dd className="set-edit">{editor(c.target as Which)}</dd>}
            </React.Fragment>
          ))}
        </dl>
      </section>
      <section className="next" aria-labelledby="set-mark">
        <h2 className="sect" id="set-mark">Marking clips</h2>
        <p className="sect-note">What Mark them in the project, under More with these clips, writes.</p>
        <TaggingPanel
          recommended={DEFAULT_SETTINGS}
          choice={{ field: s.field, label: s.label, labelIndex: s.labelIndex, searchBin: s.searchBin }}
          onChange={(c) => save({ field: c.field, label: c.label, labelIndex: c.labelIndex, searchBin: c.searchBin })}
        />
      </section>
      <section className="next" aria-labelledby="set-notes">
        <h2 className="sect" id="set-notes">Notes before fixing</h2>
        <p className="sect-note">Checked notes show in Fix before Start fixing. Stops always show.</p>
        <div className="checks">
          {WARNING_GROUPS.map((g) => (
            <label key={g.key} className="check-row">
              <input
                type="checkbox"
                checked={s.warningsOff.indexOf(g.key) < 0}
                onChange={(e) => save({ warningsOff: e.target.checked ? s.warningsOff.filter((k) => k !== g.key) : [...s.warningsOff, g.key] })}
              />
              {g.label}
            </label>
          ))}
        </div>
      </section>
      {asking ? (
        <div className="confirm" role="group" aria-label="Reset to recommended">
          <p>Reset every setting to recommended? Your test result stays.</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => { onChange({ ...DEFAULT_SETTINGS, setupDone: true }); setAsking(false); setOpen(null); }}>Reset</button>
            <button type="button" className="btn2" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <p><button type="button" className="lnk" onClick={() => setAsking(true)}>Reset to recommended</button></p>
      )}
      <p className="version">VFR Fixer {version}</p>
      {updateLine && (
        <p className="update-line">
          {updateLine.text}
          {updateLine.link && <>{" "}<button type="button" className="lnk" onClick={() => openLink(updateLine.link!.url)}>{updateLine.link.label}</button></>}
        </p>
      )}
      <label className="check-row update-check">
        <input type="checkbox" checked={s.updateCheck !== false} onChange={(e) => save({ updateCheck: e.target.checked })} />
        {UPDATE_CHECK_LABEL}
      </label>
      {/* Which FFmpeg and its license: reference, so it sits under the version, off the main path. */}
      {test.ffmpegLine && <p className="note version-note">{test.ffmpegLine}</p>}
      <Footer big />
    </div>
  );
}
