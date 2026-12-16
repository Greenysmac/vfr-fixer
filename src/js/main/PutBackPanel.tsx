/**
 * Put the originals back: shown for a chosen project whenever its relinks
 * record has files conformed since the last put-back, even when a scan finds
 * no VFR clips left (which is exactly when it's wanted). `revision` goes up
 * whenever a conform finishes, so the record is read again then.
 */
import React, { useMemo, useState } from "react";
import type { ProjectInfo } from "../../shared/types";
import type { BridgeApi } from "../lib/bridge-api";
import { nodeRequire } from "../lib/ffmpeg";
import { writeFileAtomic } from "../lib/atomic-write";
import { readRecordText, recordStatus, fileStamp, DAMAGED_RECORD_LINE, UNREADABLE_RECORD_LINE } from "../../shared/conform/record";
import { runPutBack } from "./conform-run";
import type { PutBackOutcome } from "./conform-run";

interface Props {
  project: ProjectInfo;
  bridge: BridgeApi;
  revision?: number;
  /** Something else in the panel is running (scan, tag, undo, conform or another put-back). */
  locked?: boolean;
  /** True from the click on Put back until the record is written. */
  onBusyChange?: (busy: boolean) => void;
  /** The confirmation after a put-back, shown by the step at its top. Without it, the panel shows it under the button. */
  onOutcome?: (outcome: PutBackOutcome | null) => void;
  /** The panel's Node require; nodeRequire() when not given. */
  req?: ((m: string) => any) | null;
  /** The gallery's drawn states: how many files wait to be put back, and whether the confirm is open. */
  preview?: { waiting: number; asking?: boolean };
  /** The confirm opened or closed, so the card around it shows one main button at a time. */
  onAskingChange?: (asking: boolean) => void;
}

/** The line under Put the originals back. */
export function putBackAside(waiting: number, name: string): string {
  void name;
  return waiting === 1
    ? "1 file here plays a new file from VFR Fixer."
    : `${waiting} files here play new files from VFR Fixer.`;
}

/** The confirm, in place of the button. */
export function putBackConfirm(name: string): string {
  return `${name} will play the original files again. The new files stay on disk.`;
}

export default function PutBackPanel({ project, bridge, revision = 0, locked = false, onBusyChange, onOutcome, req: givenReq, preview, onAskingChange }: Props) {
  const req = useMemo(() => (givenReq !== undefined ? givenReq : nodeRequire()), [givenReq]);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [asking, setAskingState] = useState(!!(preview && preview.asking));
  const setAsking = (a: boolean) => { setAskingState(a); onAskingChange && onAskingChange(a); };
  const [outcome, setOutcome] = useState<PutBackOutcome | null>(null);
  // Read and counted together, so a record that can't be counted never reaches the render.
  // Only a file that does not exist means no record. A file that can't be opened is shown as unreadable.
  const { waiting, damaged, unopenable } = useMemo(() => {
    if (preview) return { waiting: preview.waiting, damaged: false, unopenable: null as string | null };
    if (!req || !project.path) return { waiting: 0, damaged: false, unopenable: null as string | null };
    return recordStatus(req("fs"), project.path);
  }, [req, project.path, tick, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownOutcome = onOutcome ? null : outcome;
  if ((!req && !preview) || (waiting === 0 && !shownOutcome && !damaged && !unopenable)) return null;

  async function putBack() {
    if (!req || busy || locked) return;
    const fs = req("fs");
    setAsking(false);
    setBusy(true);
    onBusyChange && onBusyChange(true);
    setOutcome(null);
    onOutcome && onOutcome(null);
    const report = (o: PutBackOutcome) => { setOutcome(o); onOutcome && onOutcome(o); };
    try {
      report(await runPutBack(project.id, project.path, {
        readRecord: (p) => readRecordText(fs, p),
        writeRecord: (p, t) => writeFileAtomic(fs, p, t),
        copyFile: (a, b) => fs.copyFileSync(a, b, fs.constants.COPYFILE_EXCL),
        exists: (p) => fs.existsSync(p),
        stampOf: (p) => fileStamp(fs, p),
        relink: (id, pairs) => bridge.conform.relinkMedia(id, pairs),
        readSourceItems: (id, paths, timeoutMs) => bridge.conform.getItemsByMediaPath(id, paths, timeoutMs),
        saveProject: (id) => bridge.conform.saveProject(id),
        now: () => new Date(),
        restoreTags: (id, tags) => bridge.conform.restorePanelTags(id, tags),
      }));
    } catch (e) {
      report({ line: e instanceof Error ? e.message : String(e), isError: true });
    } finally {
      setBusy(false);
      onBusyChange && onBusyChange(false);
      setTick((n) => n + 1);
    }
  }

  const name = project.name.replace(/\.prproj$/i, "");
  return (
    <div className="putback">
      {waiting > 0 && busy && <p className="note" role="status">Putting the original files back.</p>}
      {waiting > 0 && !busy && asking && (
        <div className="confirm" role="group" aria-label="Put the originals back">
          <p>{putBackConfirm(name)}</p>
          <div className="actions">
            <button type="button" className="btn" disabled={locked} onClick={putBack}>Put them back</button>
            <button type="button" className="btn2" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
      {waiting > 0 && !busy && !asking && (
        <p className="pb-row">
          <button type="button" className="lnk" disabled={locked} onClick={() => setAsking(true)}>Put the originals back</button>
          <span className="note"> {putBackAside(waiting, name)}</span>
        </p>
      )}
      {unopenable && <p className="note is-error">{unopenable}</p>}
      {damaged && <p className="note is-error">{waiting > 0 ? DAMAGED_RECORD_LINE : UNREADABLE_RECORD_LINE}</p>}
      {shownOutcome && <p className={shownOutcome.isError ? "outcome is-error" : "outcome"} role="status">{shownOutcome.line}</p>}
    </div>
  );
}
