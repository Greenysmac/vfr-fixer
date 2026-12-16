/**
 * Step 5: make constant frame rate copies of the VFR files and relink the
 * project to them, or hand the files to Media Encoder (offered, not
 * supported). The codec, destination and project choice come from
 * Settings; this step shows what they add up to, asks only what
 * is about this run (clips in sequences, files that need a choice), and runs.
 */
import React, { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ProjectInfo, ScanResult, UndoBatch } from "../../shared/types";
import type { BridgeApi, UsageReport } from "../lib/bridge-api";
import type { MediaInfoEngine } from "../lib/mediainfo-engine";
import { outputContainer } from "../../shared/conform/container";
import type { OutputContainer } from "../../shared/conform/container";
import { buildPlan, collisions, uniqueOutputs, choiceKey, pruneChoices, outputRoots, ConformSettings, IN_SEQUENCES_SKIP, plansByCodec, hevcWays, missingSources } from "../../shared/conform/plan";
import type { FilePlan, FileChoice, Layout } from "../../shared/conform/plan";
import { normalizePath } from "../../shared/conform/results";
import { audioProblem, runCodecNote } from "../../shared/conform/encode";
import type { Codec, HevcMode } from "../../shared/conform/encode";
import { buildWarnings, canStart, needByDrive, DriveSpace } from "../../shared/conform/warnings";
import { projectMode, isConformedCopy, duplicatePath, backupPath, SAVE_FIRST_LINE } from "../../shared/conform/project";
import { finishedCard, projectName as nameOf, reveal, revealLabel } from "./guide";
import type { FinishedCard } from "./guide";
import { finishedAfterRun, finishedClipsAfterRun, finishedSources, rowsLeft, addFinished } from "../../shared/conform/finished";
import { chosenRows, heldBackByPath } from "../../shared/conform/selection";
import { emptyProbes, forgetFailed, freshProbes, pathsToProbe, stillChecking, withProbe, probeAll, scanKey, encodePaths, decodePaths } from "./probe-cache";
import type { ProbeState } from "./probe-cache";
import { TRADITIONAL_RATES, TargetRate } from "../../shared/conform/rates";
import { makePreset, presetName, PRORES_PRESET_DIR, PRORES_PRESET } from "../../shared/conform/ame";
import { readRecordText } from "../../shared/conform/record";
import { writeFileAtomic } from "../lib/atomic-write";
import { moveIntoPlace } from "../lib/place";
import { runConform, freeBytes, findAddMeta, addMetadataTracks, probeSource } from "../lib/ffmpeg";
import type { TrackChild } from "../lib/ffmpeg";
import { folderProblem } from "../lib/folder-check";
import { runConformJob, FileStatus, NO_METADATA_LEAD } from "./conform-run";
import { refreshWithMemory, applyRefined, withVerdicts } from "./refresh";
import type { Refreshed, RefinedMap } from "./refresh";
import { newGateLine } from "./run-gate";
import { claimFreeNames, isStopped } from "./output-names";
import { saveCopyAs } from "./save-copy";
import { mediaEncoderPlans, reserveFirst, releaseOutputs, rejectedOutputs, withoutReservations, takenOrQueued, readFolderReservations, outputFolders, freeReserved, reserveForEncode, releaseAfterEncode, cleanReservationFiles, writeNamesFile, makeFolderLock, reservationsText, NO_ALPHA_CHECK_LINE, NOTHING_TO_SEND_LINE } from "./media-encoder";
import type { Reservation } from "./media-encoder";
import { noFfmpegLine, fixBytes, canRun, stopButton, STOPPED_ME_LINE, runningLine, stoppedRunLine, errorRunEnd, statusView } from "./conform-lines";
import type { RunEnd } from "./conform-lines";
import { openLink } from "./About";
import { ISSUES_URL } from "./first-run";
import { preselectedCodec, runCodec, canMake, placeOf, placeWord, codecOptionViews, fullColourNote, tenBitStutters, checkFailedLine, decisionGroups, splitGroup, groupView, effectiveHevcMode, hevcWaysView, smallerDropped } from "./codec-choice";
import type { DecisionGroup } from "./codec-choice";
import { checkingLine, untestedLine, whyTestLabel } from "./machine-lines";
import { GroupQuestion } from "./CodecChoice";
import { QualityGroup, PlaceGroup, ProjectGroup, FixingCard, DoneCard, waysLine } from "./FixViews";
import { PinBar } from "./Chrome";
import { clipsWord } from "./screens";
import { qualityChoices } from "./quality-choice";
import { placeChoices, projectChoices, withPlaceChoice, withProjectChoice, pickPlace } from "./fix-choices";
import { doneFacts } from "./run-report";
import { saveSummary, summaryText } from "./summary";
import { weightsFromPlans } from "./time-left";
import { gb } from "../../shared/conform/warnings";
import { noBreakBits as nb } from "./NoBreak";
import TipCard from "./TipCard";
import { TIP_URL, TIP_WHY, TIP_CODE, TIP_FREE_URL, showTipCard, tipTurnedOff, turnTipOff, tipReducer } from "./tip";
import type { RunStage } from "./conform-lines";
import type { PanelSettings } from "../lib/settings";
import type { Machine } from "./useMachine";
import { buildRunReport, doneProblems, leftUnplanned, fixedBeforeRun } from "./run-report";
import type { RunReport } from "./run-report";
import { statSize } from "./quality-choice";
import { version as panelVersion } from "../../../package.json";

interface Props {
  /** The other items of More with these clips (Mark, Save a list); Send to Media Encoder instead is added here, third. */
  more?: React.ReactNode;
  /** Put the originals back, drawn inside the Done card. */
  putBack?: React.ReactNode;
  /** Put back's confirm is open: its Put them back is the one main button. */
  putBackAsking?: boolean;
  /** The gallery's drawn run end (stopped, or an error). */
  initialRunEnd?: RunEnd;
  /** Done's "Fix the N that failed": tick only these clips and open Fix. */
  onFixFailed?: (ids: string[]) => void;
  /** Done's Scan again, when what didn't go as planned can't be fixed by trying again (a file that is gone). */
  onScanAgain?: () => void;
  /** Done's Next: fix N clips in another scanned project: Fix opens on that project. */
  onFixNext?: () => void;
  results: ScanResult[];
  projects: ProjectInfo[];
  bridge: BridgeApi;
  engine: MediaInfoEngine | null;
  isCepMode: boolean;
  machine: Machine;
  settings: PanelSettings;
  onOpenPreferences: () => void;
  /** Scan, tag, undo or a put-back is running: Conform waits for it. */
  otherBusy?: boolean;
  /** The app holds the conform lock (a run started by this panel, or by an earlier mount of it): nothing new starts. */
  conformLocked?: boolean;
  /** True from the first click on Conform until the run, the project switch and the record are all finished. */
  onBusyChange?: (busy: boolean) => void;
  /** The run is over. `switchedFrom` and `switchedTo` are set when Premiere moved to a new project (a duplicate conform). */
  onFinished?: (switchedFrom: string | null, switchedTo: string | null) => void | Promise<void>;
  /** Goes up when a new scan or a put-back changes what is on the original media; the files conformed so far are then offered again. */
  resetKey?: number;
  /** The card after a run reached the project, or null; the step takes its heading as its line. */
  onCardChange?: (card: FinishedCard | null) => void;
  /** The full record of a run that reached the project, for the Done screen and the summary (run-report.ts), or null. */
  onReportChange?: (report: RunReport | null) => void;
  /** Files relinked to their CFR copies since the last scan or put-back, as finishedKey(project, path): steps 2 to 4 stop offering them. */
  onRelinkedChange?: (keys: ReadonlySet<string>) => void;
  /** The plans this step builds for its project, each time they change: the scan list's format marks follow them. */
  onPlansChange?: (projectId: string, plans: FilePlan[]) => void;
  /** The step's line while a conform runs ("Converting file 3 of 5. Started at 2:14 pm."), or null. */
  onRunningLineChange?: (line: string | null) => void;
  /** Asked when Conform is clicked, before anything starts: false (the ExtendScript host is another version) stops it there. */
  beforeConform?: () => Promise<boolean>;
  /** The panel's in-memory record of the last Tag, if any: a conform sets a relinked clip's label back only from it. */
  undoBatch?: UndoBatch | null;
  /** A codec was picked in the codec choice: kept as the setting for next time. */
  onCodecChange?: (codec: Codec) => void;
  /** Smaller, slower or Fast was picked under HEVC: kept as the setting, like the codec. */
  onHevcModeChange?: (mode: HevcMode) => void;
  /** "Why test this Mac?" in the format fieldset, when this machine isn't tested or the test failed. */
  onWhyTest?: () => void;
  /** The tip card's link, why, code and free-code page (tip.ts); passed in by tests. */
  tip?: { url: string; why: string; code: string; freeUrl: string };
  /** A finished run to start on, with how many files it converted: for the dev gallery (dev/gallery). The panel never passes it. */
  initialFinished?: { card: FinishedCard; converted: number; report?: RunReport | null; statuses?: FileStatus[] };
  /**
   * Which step the panel shows (0.70): "scan" draws nothing (the panel stays mounted under the clip list, so its
   * plans, answers and probes carry over), "fix" the choices and Start fixing, "done" the record of the last run. A
   * running fix draws its progress whatever the step.
   */
  view?: "scan" | "fix" | "done";
  /** Fix the clips already used in a sequence too: the run's own state, held by the panel's flow (off on each new scan). */
  includeInUse?: boolean;
  onIncludeInUseChange?: (on: boolean) => void;
  /** What the run is doing, for the clip list's per-clip state and the steps. */
  onRunChange?: (run: { running: boolean; stage: RunStage; statuses: FileStatus[] | null }) => void;
  /** A place or project choice was picked in Fix: kept as the setting, like the codec. */
  onSettingsChange?: (s: PanelSettings) => void;
  /** Opens the folder chooser; the chosen folder, or null. */
  onChooseFolder?: () => string | null;
  /** "Back to the clips". */
  onBackToClips?: () => void;
  /** How many clips the scan found already steady, for the Done record. */
  steadyClips?: number;
  /** The heading of the shown screen, focused when the step changes. */
  headingRef?: React.Ref<HTMLHeadingElement>;
  /** The panel is wide: the pinned bar isn't needed. */
  wide?: boolean;
}

/**
 * The labels Tag recorded for one project's clips, from the panel's undo record: the label before tagging and the one
 * Tag set. Only clips Tag gave a label to, with a label known from before, are in it.
 */
export function tagLabelsFor(batch: UndoBatch | null | undefined, projectId: string): Record<string, { original: number; applied: number }> {
  const out: Record<string, { original: number; applied: number }> = {};
  if (!batch) return out;
  for (const i of batch.items) {
    if (i.projectId !== projectId || !i.labelApplied || typeof i.appliedLabel !== "number") continue;
    if (typeof i.originalLabel !== "number" || i.originalLabel < 0 || i.appliedLabel < 0) continue;
    out[i.nodeId] = { original: i.originalLabel, applied: i.appliedLabel };
  }
  return out;
}

export default function ConformPanel({ results, projects, bridge, engine, isCepMode, machine, settings: prefs, onOpenPreferences, otherBusy = false, conformLocked = false, onBusyChange, onFinished, resetKey = 0, onCardChange, onReportChange, onRelinkedChange, onPlansChange, onRunningLineChange, beforeConform, undoBatch = null, onCodecChange, onHevcModeChange, onWhyTest = () => {}, tip = { url: TIP_URL, why: TIP_WHY, code: TIP_CODE, freeUrl: TIP_FREE_URL }, initialFinished, more, putBack, putBackAsking = false, initialRunEnd, onFixFailed, onScanAgain, onFixNext, view = "fix", includeInUse: inUseProp, onIncludeInUseChange, onRunChange, onSettingsChange, onChooseFolder, onBackToClips, steadyClips = 0, headingRef, wide }: Props) {
  const { req, ffmpeg, probe, probeError } = machine;
  const decoders = machine.audioDecoders || null;
  const projectIds = Array.from(new Set(results.map((r) => r.projectId)));
  const [chosenProjectId, setProjectId] = useState(projectIds[0] || "");
  // The chosen project can vanish after a duplicate conform (its rows move to the copy); fall back to the first.
  const projectId = projectIds.indexOf(chosenProjectId) >= 0 ? chosenProjectId : projectIds[0] || "";
  const project = projects.find((p) => p.id === projectId) || null;
  // Project and source path (finishedKey) already conformed (or no longer used) by an earlier run: they leave the list, so a second click can't encode them again.
  // A finished run handed in (the gallery) counts its relinked files as done, as the run itself would.
  const [finished, setFinished] = useState<ReadonlySet<string>>(() =>
    initialFinished && initialFinished.statuses && results.length
      ? addFinished(new Set(), results[0].projectId, finishedAfterRun(initialFinished.statuses, true), null, finishedClipsAfterRun(initialFinished.statuses, true))
      : new Set());
  // What run-start refreshes learned about changed files (new details, no longer VFR, unreadable), by path and stamp. A later attempt starts from it.
  const [refined, setRefined] = useState<RefinedMap>({});
  // The files that now play their CFR copies (relinked in full by a run that ended with the project saved).
  const [relinked, setRelinked] = useState<ReadonlySet<string>>(new Set());
  // Cleared when resetKey changes, not on mount, so a finished run handed in (the gallery) keeps its done files.
  const finishedSeen = useRef(resetKey);
  useEffect(() => {
    if (finishedSeen.current === resetKey) return;
    finishedSeen.current = resetKey;
    setFinished(new Set()); setRefined({}); setRelinked(new Set());
  }, [resetKey]);
  useEffect(() => { onRelinkedChange && onRelinkedChange(relinked); }, [relinked]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every row of this project still to do, ticked or not: usage is read for all of them, so ticking one needs no new read.
  const allRows = rowsLeft(results, projectId, finished);
  // Only the ticked rows are fixed: the plan, sizes, warnings, Media Encoder and the run all come from them.
  const rows = chosenRows(allRows);
  // Unticked clips on a file that is being fixed for its ticked clips: they stay on the original (selection.ts).
  const heldBack = useMemo(() => heldBackByPath(allRows), [results, projectId, finished]); // eslint-disable-line react-hooks/exhaustive-deps
  // The rows themselves, not how many there are: a rescan with the same count must read usage and build plans again.
  const resultsKey = useMemo(() => scanKey(results.filter((r) => r.projectId === projectId)), [results, projectId]);
  const rowsKey = useMemo(() => JSON.stringify([scanKey(rows), heldBack]), [results, projectId, finished]); // eslint-disable-line react-hooks/exhaustive-deps
  // A project that was never saved has no path to put a copy or a backup next to.
  const unsaved = !!project && !project.path;

  const [usage, setUsage] = useState<UsageReport | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [ownInUse, setOwnInUse] = useState(false);
  const includeInUse = inUseProp !== undefined ? inUseProp : ownInUse;
  const setIncludeInUse = (on: boolean) => { if (onIncludeInUseChange) onIncludeInUseChange(on); else setOwnInUse(on); };
  const [chosenRates, setChosenRates] = useState<Record<string, TargetRate>>({});
  // Per-file answers for files the run's codec can't keep (a codec, or leave it), by choiceKey.
  const [chosenOutputs, setChosenOutputs] = useState<Record<string, FileChoice>>({});
  // What FFmpeg said about each source (alpha channel, audio codecs), by path. A failed probe is held apart and asked again on the next scan.
  const [probesRaw, setProbes] = useState<ProbeState>(emptyProbes);
  const [free, setFree] = useState<Record<string, number | null>>({});

  const [running, setRunning] = useState(false);
  // What the running job is doing: Stop acts only while files are converting.
  const [stage, setStage] = useState<RunStage>(null);
  // Bumped after every attempt, so the output names are worked out again against what is now on disk.
  const [attempt, setAttempt] = useState(0);
  const [statuses, setStatuses] = useState<FileStatus[] | null>(initialFinished && initialFinished.statuses ? initialFinished.statuses : null);
  // Each file's weight for the time left, from the plans the run was given.
  const [runWeights, setRunWeights] = useState<Record<string, number | null>>({});
  // The summary saved after the last run, or why it couldn't be.
  const [savedSummary, setSavedSummary] = useState<{ path: string } | { error: string } | null>(null);
  const [runLine, setRunLine] = useState<RunEnd | null>(initialRunEnd || null);
  // The last action was Send to Media Encoder: its line shows under that item in More, not on Fix.
  const [meLast, setMeLast] = useState(false);
  // What the run left, once it reached the project: which project is open, what was left alone, how to go back.
  const [card, setCard] = useState<FinishedCard | null>(initialFinished ? initialFinished.card : null);
  // The same run's full record; set and cleared with the card.
  const [report, setReport] = useState<RunReport | null>(initialFinished && initialFinished.report ? initialFinished.report : null);
  useEffect(() => { onReportChange && onReportChange(card ? report : null); setSavedSummary(null); }, [card, report]); // eslint-disable-line react-hooks/exhaustive-deps
  // After a run reached the project, the body sits behind "Show each file and conform more"; open when the step stays open.
  const [showMore, setShowMore] = useState(false);
  const [startedAt, setStartedAt] = useState<Date | null>(null);
  // The tip card under the finished card: how many files the run converted, and Not now (until the next finished conform).
  const [cardConverted, setCardConverted] = useState(initialFinished ? initialFinished.converted : 0);
  // The thank-you line stays in place of the card for this view after a good code.
  const [tipThanks, setTipThanks] = useState(false);
  const [tipState, tipEvent] = useReducer(tipReducer, undefined, () => ({ notNow: false, off: tipTurnedOff() }));
  const cardRef = useRef<HTMLDivElement | null>(null);
  // Cleared when resetKey changes, not on mount (nothing is set then, except a gallery's initialFinished).
  const resetSeen = useRef(resetKey);
  useEffect(() => {
    if (resetSeen.current === resetKey) return;
    resetSeen.current = resetKey;
    setCard(null); setRunLine(null); setStatuses(null);
  }, [resetKey]);
  useEffect(() => {
    onCardChange && onCardChange(card);
    setShowMore(!!card && !card.allDone);
    tipEvent("finished");
    setTipThanks(false);
    if (card && cardRef.current && cardRef.current.scrollIntoView) cardRef.current.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card]);
  const hostAsking = useRef(false);
  const [cancelRef] = useState<{ cancelled: boolean; current: { cancel(): void } | null }>({ cancelled: false, current: null });

  // How the project's clips are used, for the in-use split and the warnings.
  useEffect(() => {
    if (!projectId || allRows.length === 0) return;
    // An answer for a project that is no longer the chosen one must not land as this project's usage.
    let cancelled = false;
    setUsage(null);
    setUsageError(null);
    bridge.conform.getClipUsage(projectId, allRows.map((r) => r.id))
      .then((u) => { if (!cancelled) setUsage(u); })
      .catch((e) => { if (!cancelled) setUsageError(e.message); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, resultsKey]);

  // Ask FFmpeg about each source. A good answer is kept; a failed one is not, so a new scan asks again.
  const sourceList = Array.from(new Set(rows.map((r) => r.path).filter(Boolean) as string[]));
  const sourceKey = encodePaths(sourceList);
  // A file's size and modification time: an answer is only kept while the file looks the same.
  const stampOf = (p: string): string | null => {
    try { const st = req!("fs").statSync(p); return `${st.size}:${st.mtimeMs}`; } catch { return null; }
  };
  // Answers for files that have changed since are dropped, so a replaced file is probed again.
  const probes = useMemo(() => (req ? freshProbes(probesRaw, stampOf) : probesRaw), [req, probesRaw, results, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const probeByPath = probes.good;
  // Every source's stamp now (looked at again when a scan, a run or a put-back happens, and at the start of a run).
  const stamps = useMemo(
    () => Object.fromEntries(sourceList.map((p) => [p, req ? stampOf(p) : null] as const)),
    [sourceKey, req, results, resetKey, attempt] // eslint-disable-line react-hooks/exhaustive-deps
  );
  // An answer given for one version of a file doesn't carry over to another one at the same path.
  useEffect(() => {
    setChosenRates((prev) => pruneChoices(prev, stamps));
    setChosenOutputs((prev) => pruneChoices(prev, stamps));
  }, [stamps]);
  useEffect(() => {
    if (!req || !ffmpeg || sourceList.length === 0) return;
    const todo = pathsToProbe(decodePaths(sourceKey), probes);
    if (todo.length === 0) return;
    let live = true;
    setProbes((prev) => forgetFailed(freshProbes(prev, stampOf)));
    probeAll(
      todo,
      (s) => probeSource(req, ffmpeg, s),
      stampOf,
      (s, found, stamp) => setProbes((prev) => withProbe(prev, s, found, stamp)),
      () => live,
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req, ffmpeg, sourceKey, results, resetKey]);
  const checkingAlpha = !!req && !!ffmpeg && stillChecking(sourceList, probes);
  const alphaSources = useMemo(() => new Set(Object.keys(probeByPath).filter((k) => probeByPath[k].alpha)), [probeByPath]);
  // Files FFmpeg couldn't check for alpha: every path leaves them alone (FFmpeg and Media Encoder).
  const alphaUnchecked = probes.failed;
  // Files gone from disk since the scan: "The original file wasn't found.", not an alpha question. Only with Node can it tell.
  const missing = useMemo(() => (req ? missingSources(stamps, allRows) : new Set<string>()), [req, stamps, allRows]);
  // Streams the conform drops (subtitles, captions, data tracks), by path, for the warning.
  const droppedStreams = useMemo(() => Object.fromEntries(Object.keys(probeByPath).map((k) => [k, probeByPath[k].dropped || []])), [probeByPath]);
  // Each source's stream frame rate (r_frame_rate), for the class of file its quality value and size figure come from.
  const streamRates = useMemo(() => Object.fromEntries(Object.keys(probeByPath).map((k) => [k, probeByPath[k].streamRate])), [probeByPath]);
  // Files whose sound can neither go into the copy's container as it is nor be converted by this FFmpeg: left alone before
  // any encoding. The container follows the codec each file is made in, so the plan asks with it (outputContainer).
  const audioProblems = useMemo(() => Object.fromEntries(Object.keys(probeByPath).map((k) => [k, (c: OutputContainer) => audioProblem(probeByPath[k].audioCodecs, decoders, c)])), [probeByPath, decoders]);

  const homeDir = useMemo(() => { try { return req ? String(req("os").homedir()) : undefined; } catch { return undefined; } }, [req]);
  // The codec of this run: picked here (and kept as the setting), else the remembered pick or the recommended one.
  const [picked, setPicked] = useState<Codec | null>(null);
  const codec: Codec = runCodec(picked, prefs, probe, !!onCodecChange);
  const chooseCodec = (c: Codec) => { setPicked(c); if (onCodecChange) onCodecChange(c); };
  // Groups of files split into one question each ("Choose for each file"), by group key.
  const [splitKeys, setSplitKeys] = useState<ReadonlySet<string>>(new Set());
  // How HEVC is made: the remembered way (or the one picked here) while Smaller, slower is offered, else Fast.
  const [pickedMode, setPickedMode] = useState<HevcMode | null>(null);
  const chooseHevcMode = (m: HevcMode) => { setPickedMode(m); if (onHevcModeChange) onHevcModeChange(m); };
  const baseSettings: ConformSettings = { codec, destination: prefs.folder, layout: prefs.layout, includeInUse, homeDir };
  const exists = (p: string) => { try { return !!req && req("fs").existsSync(p); } catch { return false; } };
  // Names queued in Media Encoder, saved in each output folder, so a reopened panel and every other project using the folder still hold them.
  const [reserved, setReserved] = useState<Reservation[]>([]);
  // Set while a names file exists but can't be read. The file is never written over. A run button looks at it again when clicked, so fixing the file needs no rescan.
  const [reservedProblem, setReservedProblem] = useState<string | null>(null);
  /** The folders new files would go to. */
  const foldersOf = (ps: FilePlan[]) => outputFolders(ps.filter((p) => !p.skip && !!p.output).map((p) => p.output));
  const readRaw = (folders: string[]) => readFolderReservations(req!("fs"), folders, new Date(), exists);
  const readReservedIn = (folders: string[]): { list: Reservation[]; problem: string | null } => {
    if (!req || !project || !project.path) return { list: [], problem: null };
    const fs = req("fs");
    const r = readFolderReservations(fs, folders, new Date(), exists);
    // Names whose file has appeared are dropped from the file too, under the folder lock and from a fresh read.
    cleanReservationFiles(readRaw, r, (file, text) => writeNamesFile(fs, (f, t) => writeFileAtomic(fs, f, t), file, text), makeFolderLock(fs));
    return { list: r.list, problem: r.problem };
  };
  // A new file's name must be free on disk and not queued in Media Encoder.
  const taken = takenOrQueued(exists, reserved.map((r) => r.path));
  // The scan's rows, with what earlier refreshes learned about files that changed since.
  const applied = useMemo(() => applyRefined(rows, refined, stamps), [rowsKey, refined, stamps]); // eslint-disable-line react-hooks/exhaustive-deps
  // The same files as HEVC made each way, for the How HEVC is made choice and its sizes.
  const ways = useMemo(
    () => {
      const w = hevcWays({ results: applied.rows, usage: usage ? usage.usage : [], settings: baseSettings, probe, chosenRates, chosenOutputs, stamps, alphaSources, alphaUnchecked, missing, droppedStreams, audioProblems, streamRates });
      return { fast: withVerdicts(w.fast, applied.unreadable, applied.notVfr), smaller: withVerdicts(w.smaller, applied.unreadable, applied.notVfr) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowsKey, applied, projectId, usage, prefs, includeInUse, probe, chosenRates, chosenOutputs, stamps, homeDir, alphaSources, alphaUnchecked, droppedStreams, audioProblems, streamRates]
  );
  // As with the codec, a saved pick is read back from the setting.
  const modeNow = (onHevcModeChange ? null : pickedMode) || prefs.hevcMode;
  const hevcMode: HevcMode = effectiveHevcMode(modeNow, probe, ways);
  const settings: ConformSettings = { ...baseSettings, hevcMode };
  const rawPlans = useMemo(
    () => withVerdicts(buildPlan({ results: applied.rows, usage: usage ? usage.usage : [], settings, probe, chosenRates, chosenOutputs, stamps, alphaSources, alphaUnchecked, missing, droppedStreams, audioProblems, streamRates, heldBack }), applied.unreadable, applied.notVfr),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowsKey, applied, projectId, usage, prefs, codec, hevcMode, includeInUse, probe, chosenRates, chosenOutputs, stamps, homeDir, alphaSources, alphaUnchecked, droppedStreams, audioProblems, streamRates]
  );
  // The scan list marks each file with what these plans make it, so they follow a new pick, usage or probe at once.
  useEffect(() => { if (onPlansChange) onPlansChange(projectId, rawPlans); }, [rawPlans, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The same files under each codec, for the sizes, playback and notes of the codec choice. HEVC is the way it's made now.
  const byCodec = useMemo(() => {
    const all = plansByCodec({ results: applied.rows, usage: usage ? usage.usage : [], settings: { ...settings, codec: "prores" }, probe, chosenRates, chosenOutputs, stamps, alphaSources, alphaUnchecked, missing, droppedStreams, audioProblems, streamRates });
    return { prores: withVerdicts(all.prores, applied.unreadable, applied.notVfr), hevc: ways[hevcMode] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsKey, applied, projectId, usage, prefs, includeInUse, probe, chosenRates, chosenOutputs, stamps, homeDir, alphaSources, alphaUnchecked, droppedStreams, audioProblems, streamRates, ways, hevcMode]);
  // The saved names for the folders the new files go to, read again when the folders or the project change.
  const reserveFolders = foldersOf(rawPlans);
  const reserveKey = reserveFolders.join("|");
  useEffect(() => {
    const r = readReservedIn(reserveFolders);
    setReserved(r.list);
    setReservedProblem(r.problem);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req, project ? project.path : "", resetKey, attempt, reserveKey]);
  const clash = prefs.layout === "flat" ? collisions(rawPlans) : [];
  const plans = useMemo(() => uniqueOutputs(rawPlans, taken), [rawPlans, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const drives = needByDrive(plans);
  const driveKey = drives.map((d) => d.drive + "|" + d.sample).join(";");

  // Free space on each drive the new media goes to.
  useEffect(() => {
    if (!req) return;
    let live = true;
    Promise.all(drives.map((d) => freeBytes(req, d.sample).then((b) => [d.drive, b] as const).catch(() => [d.drive, null] as const))).then((pairs) => {
      if (live) setFree(Object.fromEntries(pairs));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req, driveKey]);

  const space: DriveSpace[] = drives.map((d) => ({ drive: d.drive, needBytes: d.needBytes, freeBytes: free[d.drive] === undefined ? null : free[d.drive] }));
  const mode = projectMode(prefs.relinkThisProject, project ? project.path : "", exists);
  const addMetaTool = useMemo(() => (req ? findAddMeta(req) : null), [req]);
  const warningsFor = (ps: FilePlan[]) => buildWarnings({
    plans: ps, alphaPlans: ps.filter((p) => p.alpha), space: needByDrive(ps).map((d) => ({ drive: d.drive, needBytes: d.needBytes, freeBytes: free[d.drive] === undefined ? null : free[d.drive] })), platform: probe ? probe.platform : "mac", afterEffectsComps: usage ? usage.afterEffectsComps : 0, mergedClips: usage ? usage.mergedClips : 0, mode,
    noFolder: prefs.layout === "flat" && !prefs.folder,
    addMetadata: !!addMetaTool,
    conformedCopy: !!project && isConformedCopy(project.path, exists),
    turnedOff: prefs.warningsOff,
    codecNote: runCodecNote(codec, probe),
  });
  const warnings = warningsFor(plans);
  const inUseCount = rawPlans.filter((p) => p.inUse && !p.alpha).length;
  // Conform and Send to Media Encoder start under the same conditions.
  // A failed test, or none yet, still lets ProRes 422 run (prores_ks needs no hardware).
  const mayRun = canRun({ isCepMode, unsaved, hasProject: !!project, hasFfmpeg: !!ffmpeg, hasProbe: !!probe || machine.probeState === "failed" || machine.probeState === "untested", usageLoaded: !!usage && !usageError, checkingAlpha, running: running || conformLocked, otherBusy, startable: canStart(warnings) });
  const ready = mayRun && plans.some((p) => !p.skip);

  /** Looks at every source again: any whose stamp changed since it was probed is probed and read again. What it learns is kept for the next attempt. */
  async function refreshNow(track?: TrackChild, isCancelled?: () => boolean): Promise<Refreshed> {
    const { refreshed: r, refined: learned } = await refreshWithMemory(rows, probesRaw, refined, {
      stampOf,
      probeSource: (s) => probeSource(req!, ffmpeg!, s, track),
      readDetails: async (s) => (engine ? (await engine.analyzePath(s)).details : undefined),
      readScan: async (s) => {
        const a = engine ? await engine.analyzePath(s) : null;
        return { details: a ? a.details : undefined, isVfr: a ? a.isVfr : true };
      },
      isCancelled,
    });
    // A refresh that Stop cut short has answers for only some files; they are asked for again next time.
    if (r.changed.length > 0 && !r.cancelled) { setProbes(r.probes); setRefined(learned); }
    return r;
  }
  /** The plans from what a refresh found, with names not yet made free. A changed file that can't be read again is skipped. */
  function plansFrom(r: Refreshed, forFfmpeg = true): FilePlan[] {
    const good = r.probes.good;
    const alpha = new Set(Object.keys(good).filter((k) => good[k].alpha));
    const dropped = Object.fromEntries(Object.keys(good).map((k) => [k, good[k].dropped || []]));
    const built = buildPlan({ results: r.rows, usage: usage ? usage.usage : [], settings, probe, chosenRates, chosenOutputs, stamps: r.stamps, alphaSources: alpha, alphaUnchecked: r.probes.failed, missing: missingSources(r.stamps, r.rows), droppedStreams: dropped, streamRates: Object.fromEntries(Object.keys(good).map((k) => [k, good[k].streamRate])), heldBack, audioProblems: forFfmpeg ? Object.fromEntries(Object.keys(good).map((k) => [k, (c: OutputContainer) => audioProblem(good[k].audioCodecs, decoders, c)])) : undefined });
    return withVerdicts(built, r.unreadable, r.notVfr);
  }

  async function conform() {
    if (!req || !ffmpeg || !project || !project.path || !ready) return;
    // An old host (the panel updated with Premiere left open) lacks calls the run needs, such as taking the tags off.
    if (beforeConform) {
      // A second click while the host is asked doesn't start a second run.
      if (hostAsking.current) return;
      hostAsking.current = true;
      let sameHost = false;
      try { sameHost = await beforeConform(); } catch { sameHost = true; } finally { hostAsking.current = false; }
      if (!sameHost) return;
    }
    setMeLast(false);
    setRunning(true);
    setStage("encoding");
    const runStarted = new Date();
    setStartedAt(runStarted);
    setReport(null);
    setStatuses(null);
    onBusyChange && onBusyChange(true);
    setRunLine(null);
    setCard(null);
    cancelRef.cancelled = false;
    const fs = req("fs");
    const tool = findAddMeta(req);
    // Set once Premiere has moved to the copy, even if the run fails afterwards.
    let switchedTo = null as string | null;
    // Set when the project step begins; before it, an error leaves the project as it was.
    let projectTouched = false;
    let lastStatuses: FileStatus[] = [];
    // True once the run ended without an error, which means the record was written and the project saved.
    let runCompleted = false;
    // Final names held in the folders' names files while their encodes run, so Media Encoder can't be given the same path meanwhile.
    const heldNames: string[] = [];
    const folderLock = makeFolderLock(fs);
    const writeNames = (file: string, text: string) => writeNamesFile(fs, (f, t) => writeFileAtomic(fs, f, t), file, text);
    // Stop reaches whatever child process is running: the encode, a probe or the metadata helper.
    const track: TrackChild = (c) => {
      cancelRef.current = { cancel: () => c.kill() };
      if (cancelRef.cancelled) c.kill();
    };
    try {
      // Files may have changed since the scan or the last look. Look at each again, and probe the ones that did.
      // The names file may have become unreadable since the panel last looked: look again before anything starts.
      const names = readReservedIn(foldersOf(plans));
      setReservedProblem(names.problem);
      if (names.problem) { setRunLine({ text: names.problem, isError: true }); return; }
      const stoppedLine = () => setRunLine({ text: "Stopped. The project was not changed. No new files were made.", isError: false });
      const fresh = await refreshNow(track, () => cancelRef.cancelled);
      if (fresh.cancelled || cancelRef.cancelled) { stoppedLine(); return; }
      const probesNow = fresh.probes.good;
      // Files from an earlier failed or partial run may be on disk now; FFmpeg -n refuses them, so pick free names again.
      // A name an offline project item points at counts as taken too.
      let runPlans: FilePlan[];
      try {
        // The folders can differ from the last look (the refresh may change plans), so the saved names are read again for them.
        const heldNow = readReservedIn(foldersOf(plansFrom(fresh)));
        setReservedProblem(heldNow.problem);
        if (heldNow.problem) { setRunLine({ text: heldNow.problem, isError: true }); return; }
        runPlans = await claimFreeNames(
          (t) => uniqueOutputs(plansFrom(fresh), t),
          (paths) => bridge.conform.getItemsByMediaPath(projectId, paths),
          takenOrQueued(exists, heldNow.list.map((r) => r.path)),
          () => cancelRef.cancelled,
        );
      } catch (e) {
        if (isStopped(e)) { stoppedLine(); return; }
        throw e;
      }
      // The refresh may have made a file need a choice, or brought a warning that stops the run. If the user wasn't shown it, show it first.
      const gate = newGateLine({ plans, stamps, warnings }, { plans: runPlans, stamps: fresh.stamps, warnings: warningsFor(runPlans) }, "Start fixing");
      if (gate) { setRunLine({ text: gate, isError: true }); return; }
      setRunWeights(weightsFromPlans(runPlans));
      const out = await runConformJob(
        { plans: runPlans, projectId, projectPath: project.path, mode, includeInUse, refreshStamps: fresh.stamps, tagLabels: tagLabelsFor(undoBatch, projectId) },
        {
          encode: (plan, output, onFraction) => {
            // The name the file will end up with, not an intermediate one, is held before the encode starts.
            const refused = heldNames.indexOf(plan.output) >= 0 ? null : reserveForEncode(readRaw, plan.output, new Date(), writeNames, folderLock);
            if (refused) return Promise.resolve(refused);
            if (heldNames.indexOf(plan.output) < 0) heldNames.push(plan.output);
            const h = runConform(req, ffmpeg, {
              source: plan.source, output, rate: plan.rate!, codec: plan.codec, format: plan.format, container: outputContainer(plan.source, plan.codec).muxer,
              details: plan.details, audioCodecs: (probesNow[plan.source] || { audioCodecs: null }).audioCodecs,
              // ProRes on the CPU (no hardware ProRes, or a frame too large for it) gets no hardware encoder name.
              hardwareEncoder: plan.speed === "hardware" && probe && probe.hardware[plan.codec] ? probe.hardware[plan.codec]!.encoder : undefined,
            }, (p) => onFraction(plan.details && plan.details.durationSec ? Math.min(0.99, p.outTimeSec / plan.details.durationSec) : 0));
            cancelRef.current = h;
            return h.done.then((r) => r.error);
          },
          readDetails: async (p) => (engine ? (await engine.analyzePath(p)).details : undefined),
          addMetadata: tool ? (e, s, f) => addMetadataTracks(req, tool, e, s, f, track) : null,
          stampOf,
          checkFolder: (dir) => folderProblem(req, dir),
          exists,
          moveIntoPlace: (a, b) => moveIntoPlace(fs, a, b),
          audioCount: async (p) => { const r = await probeSource(req, ffmpeg, p, track); return r.audioCodecs ? r.audioCodecs.length : null; },
          saveProject: (id) => bridge.conform.saveProject(id),
          copyFile: (a, b) => fs.copyFileSync(a, b, fs.constants.COPYFILE_EXCL),
          // Premiere can move to another project even when Save As fails or times out; follow it either way.
          switchedTo: () => switchedTo,
          saveProjectAs: (id, p) => saveCopyAs({ saveProjectAs: bridge.conform.saveProjectAs, getOpenProjects: bridge.getOpenProjects }, id, p, (to) => { switchedTo = to; }),
          relink: (id, pairs) => bridge.conform.relinkMedia(id, pairs),
          readRecord: (p) => readRecordText(fs, p),
          writeRecord: (p, text) => writeFileAtomic(fs, p, text),
          now: () => new Date(),
          readUsage: async (id, clipIds) => (await bridge.conform.getClipUsage(id, clipIds)).usage,
          readSourceItems: (id, paths, timeoutMs) => bridge.conform.getItemsByMediaPath(id, paths, timeoutMs),
          remove: (p) => fs.unlinkSync(p),
          onProjectChange: () => { projectTouched = true; setStage("project"); },
          removeTags: (id, items) => bridge.conform.removePanelTags(id, items),
        },
        (s) => { lastStatuses = s; setStatuses(s); },
        () => cancelRef.cancelled
      );
      runCompleted = true;
      // The top folders the new files of this run went into, for the card and the stopped line.
      const runFolders = (states: string[]) => outputRoots(out.statuses.filter((s) => states.indexOf(s.state) >= 0).map((s) => s.source), settings).filter(Boolean);
      if (out.stopped) {
        const kept = out.statuses.filter((s) => s.state === "converted").length;
        const folders = kept && prefs.layout !== "beside" ? runFolders(["converted"]) : [];
        setRunLine({ ...stoppedRunLine(kept, folders.map((f) => f.split(/[\\/]/).pop() || f)), folders });
        return;
      }
      const relinkedAll = out.statuses.filter((s) => s.state === "relinked");
      const partly = relinkedAll.filter((s) => s.partial).length;
      const done = relinkedAll.length - partly;
      const failed = out.statuses.filter((s) => s.state === "failed").length;
      let text = done ? `Fixed ${done} ${done === 1 ? "file" : "files"}.` : partly ? "" : "No file was relinked.";
      if (partly) text += `${text ? " " : ""}${partly} ${partly === 1 ? "file was" : "files were"} only partly relinked; ${partly === 1 ? "it stays" : "they stay"} in the list for the clips still on the original.`;
      if (out.relinkedProjectPath && mode === "duplicate") text += ` Premiere switched to the new project, ${out.relinkedProjectPath.split(/[\\/]/).pop()}; the original is as it was.`;
      if (out.backup && mode === "in-place") text += ` A backup of the project as it was: ${out.backup.split(/[\\/]/).pop()}.`;
      if (failed) text += ` ${failed} failed; see the list.`;
      if (out.stopTooLate) text += " Stop came after the project had started changing, so the run went on to the end.";
      if (out.relinkedProjectPath) {
        // Every file still on its original that isn't counted above: skipped, or converted but left by the late usage checks.
        const leftOver = out.statuses.filter((s) => s.state !== "relinked" && s.state !== "failed" && finishedSources([s]).length === 0);
        // Of those, the files left only because conforming clips in sequences is turned off: that is the setting, not a failure.
        const asSet = leftOver.filter((s) => s.state === "skipped" && s.detail === IN_SEQUENCES_SKIP).length;
        setCardConverted(done + partly);
        const stutters = tenBitStutters(runPlans.filter((p) => out.statuses.some((s) => s.source === p.source && s.state === "relinked")), probe).map((p) => p.name);
        const noMeta = out.statuses.filter((s) => s.state === "relinked" && s.detail.indexOf(NO_METADATA_LEAD) >= 0).map((s) => s.name);
        setReport(buildRunReport({
          panelVersion, projectPath: project.path, mode, outcome: out, plans: runPlans, rows: allRows, fixedBefore: fixedBeforeRun(results, projectId, relinked, out.statuses),
          startedAt: runStarted, endedAt: new Date(), codec, hevcMode, layout: prefs.layout, folder: prefs.folder,
          folders: runFolders(["relinked", "converted", "failed"]), mayStutter: stutters, noMetadata: noMeta, sizeOf: statSize(req),
        }));
        setCard(finishedCard({
          mode, done, partly, failed,
          skipped: leftOver.length - asSet,
          leftAsSet: asSet,
          openPath: out.relinkedProjectPath, otherPath: out.backup, layout: prefs.layout,
          folders: runFolders(["relinked", "converted", "failed"]), stopTooLate: out.stopTooLate,
          noMetadata: out.statuses.filter((s) => s.state === "relinked" && s.detail.indexOf(NO_METADATA_LEAD) >= 0).map((s) => s.name),
          tagsRemoved: out.tagsRemoved,
          mayStutter: tenBitStutters(runPlans.filter((p) => out.statuses.some((s) => s.source === p.source && s.state === "relinked")), probe).map((p) => p.name),
          placeWord: placeWord(placeOf(probe, req)),
        }));
      } else if (failed > 0 || out.statuses.some(leftUnplanned)) {
        // Every file failed, or was left alone for a reason the person didn't choose, such as a file that is gone:
        // the same Done card as when one of two fails, with those files listed. It says nothing in the
        // project changed only when the run never reached it.
        setReport(buildRunReport({
          panelVersion, projectPath: project.path, mode, outcome: out, plans: runPlans, rows: allRows, fixedBefore: fixedBeforeRun(results, projectId, relinked, out.statuses),
          startedAt: runStarted, endedAt: new Date(), codec, hevcMode, layout: prefs.layout, folder: prefs.folder,
          folders: runFolders(["converted", "failed"]), mayStutter: [], noMetadata: [], sizeOf: statSize(req),
          projectUnchanged: !projectTouched,
        }));
        setCard(finishedCard({
          mode, done: 0, partly: 0, failed, skipped: out.statuses.filter(leftUnplanned).length, openPath: project.path, otherPath: out.backup, layout: prefs.layout,
          folders: runFolders(["converted", "failed"]), placeWord: placeWord(placeOf(probe, req)),
        }));
      } else {
        setRunLine({ text, isError: done === 0 && partly === 0 });
      }
    } catch (e) {
      setRunLine(errorRunEnd(e instanceof Error ? e.message : String(e), projectTouched, lastStatuses.filter((s) => s.state === "relinked").length));
    } finally {
      // Premiere may now hold the copy under a new path; the app catches up before anything else can start.
      try {
        if (onFinished) await onFinished(switchedTo ? projectId : null, switchedTo);
      } catch {
        // The project list refresh reports its own error.
      }
      cancelRef.current = null;
      // The run is over: each name is either a file now or free again.
      releaseAfterEncode(readRaw, heldNames, writeNames, folderLock);
      // Files that relinked leave the list only when the run ended with the project saved. After an error the relinks may not be kept.
      const done = finishedAfterRun(lastStatuses, runCompleted);
      // A file made for its ticked clips only isn't done, but those clips are (selection.ts).
      const doneClips = finishedClipsAfterRun(lastStatuses, runCompleted);
      // Kept under the project the rows belong to now: after a duplicate conform they moved to the copy.
      if (done.length > 0 || doneClips.length > 0 || switchedTo) setFinished((prev) => addFinished(prev, switchedTo || projectId, done, switchedTo ? projectId : null, doneClips));
      // The same rule for the files that now play their copies; a file no clip uses any more is not one of them.
      const nowCfr = runCompleted ? lastStatuses.filter((s) => s.state === "relinked" && !s.partial && !(s.heldBack && s.heldBack.length > 0)).map((s) => s.source) : [];
      if (nowCfr.length > 0 || doneClips.length > 0 || switchedTo) setRelinked((prev) => addFinished(prev, switchedTo || projectId, nowCfr, switchedTo ? projectId : null, doneClips));
      setAttempt((n) => n + 1);
      setRunning(false);
      setStage(null);
      onBusyChange && onBusyChange(false);
    }
  }

  async function sendToMediaEncoder() {
    // The same conditions as Conform: usage read, no stopping warning, nothing else running. Without FFmpeg nothing was
    // checked for alpha, and Media Encoder's ProRes 422 would drop it.
    if (!req || !ffmpeg || !project || !project.path || !mayRun) return;
    setRunning(true);
    setMeLast(true);
    setStage("media-encoder-prep");
    cancelRef.cancelled = false;
    const track: TrackChild = (c) => {
      cancelRef.current = { cancel: () => c.kill() };
      if (cancelRef.cancelled) c.kill();
    };
    onBusyChange && onBusyChange(true);
    setRunLine(null);
    setCard(null);
    try {
      const stopped = () => { setRunLine({ text: STOPPED_ME_LINE, isError: false }); };
      const fs = req("fs");
      const path = req("path");
      const os = req("os");
      const folderLock = makeFolderLock(fs); // one send at a time across panels, for the saved names
      const names = readReservedIn(foldersOf(plans));
      setReservedProblem(names.problem);
      if (names.problem) { setRunLine({ text: `Media Encoder: ${names.problem}`, isError: true }); return; }
      // Files may have changed since the scan; look at each again first.
      const fresh = await refreshNow(track, () => cancelRef.cancelled);
      if (fresh.cancelled || cancelRef.cancelled) { stopped(); return; }
      const planned = plansFrom(fresh, false); // Media Encoder decodes the sound itself
      // A file may now need a choice, or a warning may now stop the run. Show that first, as Conform does.
      const gate = newGateLine({ plans, stamps, warnings }, { plans: planned, stamps: fresh.stamps, warnings: warningsFor(planned) }, "Send to Media Encoder instead");
      if (gate) { setRunLine({ text: gate, isError: true }); return; }
      // Names saved in these folders by an earlier panel session or another project count as taken. So does a name a project item points at.
      const heldNow = readReservedIn(foldersOf(planned));
      setReservedProblem(heldNow.problem);
      if (heldNow.problem) { setRunLine({ text: `Media Encoder: ${heldNow.problem}`, isError: true }); return; }
      const queuedNames = heldNow.list.map((r) => r.path);
      let send: FilePlan[];
      try {
        send = await claimFreeNames(
          (t) => mediaEncoderPlans(planned, t, fresh.probes.failed, queuedNames).send,
          (paths) => bridge.conform.getItemsByMediaPath(projectId, paths),
          exists,
          () => cancelRef.cancelled,
        );
      } catch (e) {
        if (isStopped(e)) { stopped(); return; }
        throw e;
      }
      if (send.length === 0) {
        // Nothing to queue: don't open Media Encoder for it.
        setRunLine({ text: NOTHING_TO_SEND_LINE, isError: false });
        return;
      }
      const app = await bridge.conform.premiereAppPath();
      const mac = os.platform() === "darwin";
      const base = mac
        ? path.join(app.path, "Contents", "MediaIO", "systempresets", PRORES_PRESET_DIR, PRORES_PRESET)
        : path.join(app.path, "MediaIO", "systempresets", PRORES_PRESET_DIR, PRORES_PRESET);
      const baseXml = fs.readFileSync(base, "utf8");
      const presetDir = path.join(os.homedir(), "Documents", "VFR Fixer", "Media Encoder presets");
      fs.mkdirSync(presetDir, { recursive: true });
      const jobs: Array<{ source: string; output: string; preset: string }> = [];
      for (const p of send) {
        const spec = { width: p.details!.width!, height: p.details!.height!, rate: p.rate! };
        const name = presetName(spec);
        const file = path.join(presetDir, name + ".epr");
        if (!fs.existsSync(file)) fs.writeFileSync(file, makePreset(baseXml, { ...spec, name }, cryptoId(req)), "utf8");
        fs.mkdirSync(path.dirname(p.output), { recursive: true });
        jobs.push({ source: p.source, output: p.output, preset: file });
      }
      // Reserved, in memory and in the file next to the project, before anything is queued: the jobs outlive this panel,
      // so a name held only in memory could be handed out again. If the file can't be written, nothing is queued.
      // Last chance to stop: from here the names are held and the jobs are queued.
      if (cancelRef.cancelled) { stopped(); return; }
      setStage("media-encoder");
      const outputs = jobs.map((j) => j.output);
      const held = reserveFirst(readRaw, outputs, new Date(), (file, text) => writeNamesFile(fs, (f, t) => writeFileAtomic(fs, f, t), file, text), folderLock, (p) => fs.existsSync(p));
      if (held.failed) { setRunLine({ text: `Media Encoder: ${held.failed}`, isError: true }); return; }
      const saved = held.saved;
      let saveNote = "";
      setReserved(saved);
      const r = await bridge.conform.sendToMediaEncoder(jobs);
      // Jobs Media Encoder turned down will write nothing, so their names are free again, in memory and in the saved file.
      const rejected = rejectedOutputs(jobs, r);
      if (rejected.length > 0) {
        releaseOutputs(rejected);
        saveNote += freeReserved(readRaw, rejected, (file, text) => writeNamesFile(fs, (f, t) => writeFileAtomic(fs, f, t), file, text), folderLock);
        const kept = withoutReservations(saved, rejected);
        setReserved(kept);
      }
      // The line after Mark them in the project.
      setRunLine({
        text: r.queued.length === 0
          ? `Media Encoder didn't take them: ${(r.errors[0] || "no reason given").replace(/[.\s]+$/, "")}.${saveNote}`
          : `Sent ${r.queued.length} ${r.queued.length === 1 ? "file" : "files"} to Media Encoder.${r.errors.length ? ` ${r.errors.length} didn't go: ${r.errors[0]}` : ""}${saveNote}`,
        isError: r.queued.length === 0,
      });
    } catch (e) {
      setRunLine({ text: `Media Encoder: ${e instanceof Error ? e.message : String(e)}`, isError: true });
    } finally {
      cancelRef.current = null;
      setAttempt((n) => n + 1);
      setRunning(false);
      setStage(null);
      onBusyChange && onBusyChange(false);
    }
  }

  const nowLine = running && startedAt ? runningLine(stage, statuses, startedAt) : null;
  useEffect(() => { onRunningLineChange && onRunningLineChange(nowLine); }, [nowLine]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onRunChange && onRunChange({ running, stage, statuses }); }, [running, stage, statuses]); // eslint-disable-line react-hooks/exhaustive-deps
  // The main button of the Fix screen, for the pinned bar.
  const startRef = useRef<HTMLButtonElement | null>(null);

  const fixingNow = running && (stage === "encoding" || stage === "project");
  // On the Scan step the panel shows only More with these clips, with Send to Media Encoder instead third.
  if (view === "scan" && !fixingNow) {
    if (!more) return null;
    const meBusy = stage === "media-encoder" || stage === "media-encoder-prep";
    const meStop = stopButton(running, stage);
    return (
      <details className="more" open={meBusy || undefined}>
        <summary>More with these clips</summary>
        <div className="more-body">
          {more}
          <div className="me">
            <button type="button" className="btn2" disabled={!isCepMode || !req || !mayRun} onClick={sendToMediaEncoder}>Send to Media Encoder instead</button>
            {meBusy && meStop.show && <button type="button" className="btn2" disabled={!meStop.enabled} onClick={() => { if (!stopButton(running, stage).enabled) return; cancelRef.cancelled = true; cancelRef.current && cancelRef.current.cancel(); }}>Stop</button>}
            {meLast && runLine
              ? <p className={runLine.isError ? "outcome is-error" : "outcome"} role="status">{nb(runLine.text)}</p>
              : <p>{!isCepMode ? "Media Encoder works inside Premiere only." : "Media Encoder makes ProRes 422 copies. It doesn't relink the project, and VFR Fixer can't put them back."}</p>}
            {isCepMode && !ffmpeg && <p className="note">{NO_ALPHA_CHECK_LINE}</p>}
          </div>
        </div>
      </details>
    );
  }

  if (!isCepMode) return <p className="note">Fixing works inside Premiere only.</p>;
  if (!req) return <p className="note is-error">The panel can't reach Node, so it can't run FFmpeg.</p>;

  // Files with no clear rate, and the questions for files the run's codec can't keep, one per group.
  const askRate = plans.filter((p) => !p.rate && !p.skip);
  const groups = decisionGroups(plans);
  const platform = probe ? probe.platform : "mac";
  const place = placeOf(probe, req);
  const probeState = machine.probeState || (probe ? "ready" : "idle");
  const waysView = hevcWaysView({ probe, place, ways, detailsLoading: checkingAlpha, mode: hevcMode, chosen: codec });
  const options = codecOptionViews({ probe, probeState, place, byCodec, detailsLoading: checkingAlpha, chosen: codec, hevcWaysShown: !!waysView, smallerDropped: !waysView && smallerDropped(modeNow, probe, ways, codec) });
  const answer = (g: DecisionGroup, c: string) => {
    const next = { ...chosenOutputs };
    for (const p of g.plans) next[choiceKey(p.source, stamps[p.source] ?? null)] = c as FileChoice;
    setChosenOutputs(next);
  };
  const setSplit = (key: string, on: boolean) => setSplitKeys((prev) => { const n = new Set(prev); if (on) n.add(key); else n.delete(key); return n; });
  // The project line is what the project choice says now; the other warnings show before Start fixing.
  const shownWarnings = warnings.filter((w) => w.id !== "project");
  const revealLink = (paths: string[] | undefined, label?: string) =>
    paths && paths.length > 0 ? (
      <>
        {" "}
        <button type="button" className="lnk" onClick={() => paths.forEach((x) => reveal(req, x))}>{label || revealLabel(platform)}</button>
      </>
    ) : null;
  // The newest outcome sits at the top of the card.
  const outcome = runLine && !meLast && (runLine.headline ? (
    <div className={runLine.isError ? "run-end is-error" : "run-end"} role="status">
      <p className="run-head">{runLine.headline}</p>
      <p>{nb(runLine.text)}{revealLink(runLine.folders, "Show them")}</p>
      {runLine.changed && <p>{runLine.changed}</p>}
      {runLine.report && <p><button type="button" className="lnk" onClick={() => openLink(ISSUES_URL)}>Report a problem</button></p>}
    </div>
  ) : <p className={runLine.isError ? "outcome is-error" : "outcome"} role="status">{nb(runLine.text)}{revealLink(runLine.folders)}</p>);
  const fixClips = plans.filter((p) => !p.skip).reduce((n, p) => n + Math.max(1, p.clipIds.length), 0);
  const locked = running || otherBusy;
  const stopNow = stopButton(running, stage);
  const stopRun = () => { if (!stopButton(running, stage).enabled) return; cancelRef.cancelled = true; cancelRef.current && cancelRef.current.cancel(); };

  if (fixingNow && startedAt) {
    const live = (statuses || []).filter((s) => s.state !== "skipped").map((s) => s.source);
    const runClips = live.length ? plans.filter((p) => live.indexOf(p.source) >= 0).reduce((n, p) => n + Math.max(1, p.clipIds.length), 0) || live.length : fixClips;
    return (
      <div className="conform">
        <FixingCard clips={runClips} stage={stage} statuses={statuses} weights={runWeights} startedAt={startedAt} stop={stopNow} onStop={stopRun} headingRef={headingRef} />
      </div>
    );
  }

  const tipCard = card && (showTipCard({ url: tip.url, code: tip.code, turnedOff: tipState.off, notNow: tipState.notNow, converted: cardConverted, isError: card.isError }) || tipThanks) ? (
    <TipCard url={tip.url} why={tip.why} code={tip.code} freeUrl={tip.freeUrl} onNotNow={() => tipEvent("not-now")} onTurnOff={() => { turnTipOff(); setTipThanks(true); tipEvent("code-ok"); }} initial={tipThanks ? { accepted: true } : undefined} />
  ) : null;
  const backToClips = onBackToClips && allRows.length > 0 ? (
    <p className="later"><button type="button" className="lnk" onClick={onBackToClips}>{allRows.length === 1 ? "Back to the clip left" : `Back to the ${allRows.length} clips left`}</button></p>
  ) : null;

  // Fix works one project at a time; Done offers the next scanned project that still has chosen clips to fix.
  const waitingNext = projectIds
    .filter((id) => id !== projectId)
    .map((id) => ({ id, clips: rowsLeft(results, id, finished).filter((r) => r.selected !== false).length }))
    .filter((x) => x.clips > 0)[0];
  const nextProject = waitingNext ? projects.find((x) => x.id === waitingNext.id) : null;
  const nextButton = (main: boolean) => waitingNext && onFixNext ? (
    <button type="button" className={main ? "btn" : "btn2"} onClick={() => { setProjectId(waitingNext.id); onFixNext(); }}>
      Next: fix {clipsWord(waitingNext.clips)} in {nameOf(nextProject ? nextProject.name : waitingNext.id)}
    </button>
  ) : null;

  if (view === "done" && card && report && !running) {
    const dv = doneFacts(report, steadyClips, true);
    // Failed, partly fixed, and left alone for a reason the person didn't choose (run-report.ts doneProblems).
    const { problems, retry, scanAgain } = doneProblems(statuses || []);
    // The clips of files a second try could fix, still in the list: "Fix the 1 that failed" ticks only these and opens Fix.
    const failedSources = new Set(retry.map((s) => normalizePath(s)));
    const failedIds = allRows.filter((r) => r.path && failedSources.has(normalizePath(r.path))).map((r) => r.id);
    const saveNow = () => {
      try {
        const r = saveSummary(req("fs"), report, summaryText(report, platform === "win" ? "\r\n" : "\n", steadyClips));
        setSavedSummary(r);
      } catch (e) {
        setSavedSummary({ error: e instanceof Error ? e.message : String(e) });
      }
    };
    const savedPath = savedSummary && "path" in savedSummary ? savedSummary.path : null;
    const shownSaved: { file: string; next: string } | { error: string } | null = savedPath
      ? { file: savedPath.split(/[\\/]/).pop() || savedPath, next: report.projectPath.split(/[\\/]/).pop() || nameOf(report.projectPath) }
      : savedSummary && "error" in savedSummary ? { error: savedSummary.error } : null;
    return (
      <div className="conform" ref={cardRef}>
        <DoneCard
          view={dv} headingRef={headingRef} problems={problems} outcome={outcome}
          onReveal={(paths) => paths.forEach((x) => reveal(req, x))}
          saved={shownSaved} canSave={!!report.projectPath}
          onSave={saveNow} onShowSaved={() => { if (savedSummary && "path" in savedSummary) reveal(req, savedSummary.path); }}
          primary={failedIds.length > 0 && onFixFailed
            ? <>
                <button type="button" className="btn" onClick={() => onFixFailed(failedIds)}>Fix the {failedIds.length} that failed</button>
                {nextButton(false)}
              </>
            : scanAgain && onScanAgain
            ? <>
                <button type="button" className="btn" onClick={onScanAgain}>Scan again</button>
                {nextButton(false)}
              </>
            : nextButton(true)}
          quietSave={putBackAsking}
        >
          {putBack}
          {backToClips}
        </DoneCard>
        {tipCard}
      </div>
    );
  }

  // Step 2, Fix.
  const quality = qualityChoices({ byCodec, sizeOf: statSize(req), chosen: codec, detailsLoading: checkingAlpha });
  const hevcOption = options.find((o) => o.codec === "hevc");
  const wLine = waysView ? waysLine(fixBytes(ways.fast), fixBytes(ways.smaller)) : null;
  const mirrorRoots = outputRoots(plans.filter((p) => !p.skip).map((p) => p.source), { layout: "mirror", destination: prefs.folder, homeDir });
  const placeView = placeChoices(prefs, mirrorRoots);
  const projectView = projectChoices({ projectPath: project ? project.path : "", name: project ? project.name : "", relinkThisProject: prefs.relinkThisProject, exists });
  const chooseLayout = (l: Layout) => { if (onSettingsChange) onSettingsChange(pickPlace(prefs, l)); };
  const chooseFolderNow = onChooseFolder && onSettingsChange ? () => { const f = onChooseFolder(); if (f) onSettingsChange(withPlaceChoice(prefs, "flat", f)); } : undefined;
  const open = askRate.length + groups.filter((g) => !g.choice).length;
  const size = fixBytes(plans);
  const sum = checkingAlpha
    ? "Working out the size."
    : `${clipsWord(fixClips)}${size > 0 ? `, about ${gb(size)}` : ""}, ${mode === "duplicate" ? "in a copy of the project" : "in this project"}. Your original files never change.`;
  const pinWhat = `${clipsWord(fixClips)}${size > 0 && !checkingAlpha ? `, about ${gb(size)}` : ""}, ${mode === "duplicate" ? "in a copy of the project." : "in this project."}`;
  const stops = shownWarnings.filter((w) => w.level === "stop");
  const cautions = shownWarnings.filter((w) => w.level !== "stop");
  const qualityIntro = (
    <>
      {(() => { const c = checkingLine(probeState, machine.probeStartedAt || null, place, !!machine.probeStampChanged); return c ? <p className="note" role="status">{c}</p> : null; })()}
      {probeState === "untested" && <p className="note">{untestedLine(place)}</p>}
      {(probeState === "untested" || (probeState === "checking" && !probe && !machine.probeStampChanged)) && (
        <div className="actions">
          <button type="button" className="btn2" disabled={probeState === "checking"} onClick={() => machine.recheck && machine.recheck()}>{probeState === "untested" ? `Test this ${placeWord(place)}` : "Testing"}</button>
          <button type="button" className="lnk small" onClick={onWhyTest}>{whyTestLabel(place)}</button>
        </div>
      )}
      {(() => { const f = fullColourNote(plans); return f ? <p className="note is-warning"><strong>{f.lead}</strong> {nb(f.text)}</p> : null; })()}
    </>
  );
  return (
    <div className="conform">
      <section className="next fixcard" aria-labelledby="fix-heading">
        <h2 id="fix-heading" ref={headingRef} tabIndex={-1}>Fix {clipsWord(fixClips)}</h2>
        {outcome}
        {projectIds.length > 1 && (
          <label className="field">
            Fixing clips in
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} disabled={locked}>
              {projectIds.map((id) => (
                <option key={id} value={id}>{nameOf((projects.find((p) => p.id === id) || { name: id }).name)}, {clipsWord(rowsLeft(results, id, finished).filter((r) => r.selected).length)}</option>
              ))}
            </select>
          </label>
        )}
        {!ffmpeg && <p className="note is-error">{noFfmpegLine(platform)}</p>}
        {probeError && !probe && probeState === "failed" && (
          <>
            <p className="note is-error">{checkFailedLine(probeError, place)}</p>
            <div className="actions">
              <button type="button" className="btn2" disabled={!machine.recheck} onClick={() => machine.recheck && machine.recheck()}>Try again</button>
              <button type="button" className="lnk small" onClick={onWhyTest}>{whyTestLabel(place)}</button>
            </div>
          </>
        )}
        {usageError && <p className="note is-error">{usageError}</p>}
        {reservedProblem && <p className="note is-error">{reservedProblem}</p>}
        {(askRate.length > 0 || groups.length > 0) && (
          <fieldset className="answers" disabled={running}>
            <legend>Needs your answer</legend>
            {askRate.map((p) => (
              <div key={"rate:" + p.source} className="decision">
                <label className="field">
                  <span><b>{p.name}</b> has no clear frame rate. Make it at</span>
                  <select value="" onChange={(e) => { const r = TRADITIONAL_RATES.find((x) => x.label === e.target.value); if (r) setChosenRates({ ...chosenRates, [choiceKey(p.source, stamps[p.source] ?? null)]: { ...r, from: "user" } }); }}>
                    <option value="">Choose</option>
                    {TRADITIONAL_RATES.map((r) => <option key={r.label} value={r.label}>{r.label}</option>)}
                  </select>
                </label>
                <button type="button" className="lnk small" onClick={() => setChosenOutputs({ ...chosenOutputs, [choiceKey(p.source, stamps[p.source] ?? null)]: "skip" })}>Leave it as it is</button>
              </div>
            ))}
            {groups.map((g) => {
              const split = g.plans.length > 1 && splitKeys.has(g.key);
              return (
                <div key={g.key} className="decision">
                  {split
                    ? splitGroup(g).map((one) => <div key={one.key} className="decision-one"><GroupQuestion group={one} view={groupView(one, probe, place)} onAnswer={(c) => answer(one, c)} /></div>)
                    : <GroupQuestion group={g} view={groupView(g, probe, place)} onAnswer={(c) => answer(g, c)} />}
                  {g.plans.length > 1 && (
                    <button type="button" className="lnk small" onClick={() => setSplit(g.key, !split)}>{split ? `Same answer for all ${g.plans.length}` : "Answer each one"}</button>
                  )}
                </div>
              );
            })}
          </fieldset>
        )}
        <div className="fixgrid">
          {plans.length > 0 && (
            <QualityGroup
              views={quality} options={options} chosen={codec} disabled={locked} onChoose={chooseCodec}
              ways={waysView} waysLine={wLine} onHevcMode={chooseHevcMode} smallerGone={!!(hevcOption && hevcOption.smallerGone)} intro={qualityIntro}
            />
          )}
          <PlaceGroup place={placeView} disabled={locked || !onSettingsChange} onChoose={chooseLayout} onChooseFolder={chooseFolderNow} />
          <ProjectGroup choices={projectView} disabled={locked || !onSettingsChange} onChoose={(v) => onSettingsChange && onSettingsChange(withProjectChoice(prefs, v))} />
        </div>
        {(stops.length > 0 || cautions.length > 0 || checkingAlpha || clash.length > 0) && (
          <div className="before">
            <h3>Before you start</h3>
            {checkingAlpha && <p className="note" role="status">Checking for alpha channels.</p>}
            {clash.length > 0 && <p className="note">{clash.length} {clash.length === 1 ? "name is" : "names are"} shared by files from different folders; the later ones get " (2)" added.</p>}
            {stops.length + cautions.length > 0 && <ul className="warnings">
              {[...stops, ...cautions].map((w) => (
                <li key={w.id} className={w.level === "stop" ? "is-stop" : "is-caution"}>
                  <strong>{nb(w.lead)}</strong> {nb(w.text)}
                </li>
              ))}
            </ul>}
            {cautions.some((w) => w.canTurnOff) && <p className="note">Turn notes like these off in Settings.</p>}
          </div>
        )}
        <div className="startrow">
          <button type="button" className="btn" ref={startRef} disabled={!ready} onClick={conform}>Start fixing</button>
          <span className="sum">
            {open > 0 ? `Answer the ${open === 1 ? "question" : `${open} questions`} above to start. ` : ""}{sum}{" "}
            {onBackToClips && <button type="button" className="lnk" onClick={onBackToClips} disabled={running}>Back to the clips</button>}
          </span>
        </div>
        {statuses && !card && (
          <details className="more">
            <summary>What happened to each file</summary>
            <ul className="statuses">
              {statuses.map((s) => {
                const v = statusView(s);
                return (
                  <li key={s.source} className={`status ${v.className}`}>
                    <span className="status-name">{s.name}</span>
                    <span className="status-state">{v.label}</span>
                    {v.detail && <span className="status-detail">{nb(v.detail)}</span>}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </section>
      {view === "fix" && (
        <PinBar target={startRef} wide={wide} what={pinWhat}>
          <button type="button" className="btn" disabled={!ready} onClick={conform}>Start fixing</button>
        </PinBar>
      )}
    </div>
  );
}

function cryptoId(req: (m: string) => any): string {
  try {
    return req("crypto").randomUUID();
  } catch {
    return "00000000-0000-4000-8000-" + String(Date.now()).padStart(12, "0").slice(-12);
  }
}
