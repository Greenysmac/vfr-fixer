/**
 * The VFR Fixer panel (VFR Scanner before 0.70): a first run that tests this computer, then
 * the project and three steps, Scan, Fix and Done, with Settings under the gear and How it works under the ?.
 * App holds state and talks to Premiere; Flow draws it, so every state can be rendered in a test.
 *
 * The Conform panel (Fix, the run and Done) is mounted once there are results and stays mounted at the same place
 * while the steps change and while Settings, How it works or the Why view show over it, so moving between the steps
 * never loses a plan, an answer, a probe or a running fix.
 */
import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { createBridgeApi, getMediaInfoEngine } from "../lib/bridge-api";
import type { MediaInfoEngine } from "../lib/mediainfo-engine";
import { loadSettings, saveSettings, PanelSettings, DEFAULT_SETTINGS } from "../lib/settings";
import Welcome from "./Welcome";
import { projectName as nameOf, reveal } from "./guide";
import { isConformedCopy } from "../../shared/conform/project";
import { isFinishedRow } from "../../shared/conform/finished";
import type { FinishedCard } from "./guide";
import { useMachine, chooseFolder, Machine } from "./useMachine";
import { ffmpegLine } from "./conform-lines";
import { machineSection, welcomeTestView, tenBitScanAside, whyTestLabel } from "./machine-lines";
import { noBreakBits } from "./NoBreak";
import type { MachineFacts } from "./machine-lines";
import { placeOf, placeWord, smallerEverOffered, scanTenBitVerdict } from "./codec-choice";
import type { FilePlan } from "../../shared/conform/plan";
import { rowPlans, formatSentence, countFiles, testStand } from "./scan-format";
import type { ReportedPlans } from "./scan-format";
import type { BridgeApi } from "../lib/bridge-api";
import WhyTest from "./WhyTest";
import { whyChart, whyThisMac, openWhy, backFromWhy, whyOpener, focusAfterWhy, WHY_CLOSED } from "./why-test";
import type { Focusable } from "./why-test";
import type { WhyCaller, WhyNav } from "./why-test";
import { ProjectInfo, ScanResult, UndoBatch } from "../../shared/types";
import ProjectPicker, { pickClosesPicker } from "./ProjectPicker";
import ScanSummary from "./ScanSummary";
import ApplyPanel from "./ApplyPanel";
import ExportPanel from "./ExportPanel";
import ConformPanel from "./ConformPanel";
import PutBackPanel from "./PutBackPanel";
import { useScan } from "./useScan";
import type { SteadyClipInfo } from "./useScan";
import { version } from "../../../package.json";
import { SHOWN_VERSION } from "../../shared/panel-version";
import { settleSearchBins, searchBinLine } from "../lib/search-bin";
import {
  ScanProgress,
  ScanSummaryInfo,
  tagButtonLabel,
  TagChoice,
  tagPreviewLine,
  tagResultLine,
  undoExplainLine,
  undoResultLine,
  tagProgressLine,
  mergeApplyResults,
  chunk,
  TAG_BATCH_SIZE,
  replaceProjectId,
  moveRowsToProject,
  withTagStatuses,
  sameProjects,
  nextProjectState,
  PROJECT_REFRESH_MS,
  LOOKING_FOR_PROJECTS_LINE,
  undoBatchWithTagsLeft,
} from "./flow";
import { ProjectPoll, isTimeout } from "./project-poll";
import { checkHost, HOST_UPDATE_LINE } from "../lib/host-check";
import type { ApplyResult } from "../../shared/types";
import { IN_SEQUENCES_SKIP } from "../../shared/conform/plan";
import { normalizePath } from "../../shared/conform/results";
import { initialScreen, nextScreen, settingsOnClose, testScreenWords, testTiles, makingLine, settingsTestLine, ISSUES_URL } from "./first-run";
import type { PanelScreen, ScreenState } from "./first-run";
import { Header, Footer, StepsBar, PinBar, Strip, IconChevron, useWidthClass, useSkin, useOnChange, UpdateChipContext, DRIFT_COLOR, STEADY_COLOR } from "./Chrome";
import { updateView, useUpdateCheck } from "./update-check";
import type { UpdateRecord } from "./update-check";
import { FirstScreen, TestScreen } from "./FirstRun";
import SettingsScreen from "./SettingsScreen";
import ClipList from "./ClipList";
import type { ClipGroup } from "./ClipList";
import { stepIndex, rowView, scanHeading, nextLabel, clipsWord, actingClips } from "./screens";
import type { FlowView, RunStatusLite } from "./screens";
import type { RunEnd } from "./conform-lines";
import { openLink } from "./About";
import type { FileStatus, PutBackOutcome } from "./conform-run";
import type { RunStage } from "./conform-lines";

function uniqueProjects(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

function joinLines(a: string, b: string): string {
  return b ? `${a} ${b}` : a;
}

const bridgeApi = createBridgeApi();

const NO_MACHINE: Machine = { req: null, ffmpeg: null, probe: null, probeError: null, ffmpegInfo: null };

/** The Scan step's words after Stop: a scan only reads, so nothing in the project changed. */
export const SCAN_STOPPED_SAY = "Scan stopped. Nothing in the project changed.";
/** The line when the chosen projects aren't the ones the results came from (A19). */
export const STALE_SAY = "The chosen projects changed since the scan. Scan again to see them as they are now.";
export const ENGINE_SAY = "VFR Fixer couldn't start the part that reads clips. Close and reopen the panel. If it happens again,";

export interface FlowProps {
  isCepMode: boolean;
  engineReady: boolean;
  engineError: string | null;
  projects: ProjectInfo[];
  projectsError: string | null;
  /** Premiere hasn't answered with its open projects yet: it says it is looking, not that none is open. */
  projectsLoading?: boolean;
  /** The ExtendScript host is another version than the page (HOST_UPDATE_LINE): scan, tag and fix are off. */
  hostError?: string | null;
  /** Asked before a fix starts: false when the host is another version, and the fix doesn't start. */
  onBeforeConform?: () => Promise<boolean>;
  selectedProjectIds: string[];
  onProjectsChange: (ids: string[]) => void;
  onRefreshProjects: () => void;
  scanning: boolean;
  progress: ScanProgress | null;
  summary: ScanSummaryInfo | null;
  unreadable: Array<{ path: string; error: string }>;
  scanError: string | null;
  onScan: () => void;
  /** Stops a scan that is running (A13). */
  onStopScan?: () => void;
  /** The last scan was stopped. */
  scanStopped?: boolean;
  results: ScanResult[];
  /** The clips the scan found steady, by name and rate. */
  steady?: SteadyClipInfo[];
  onToggleSelect: (id: string) => void;
  onSetAll: (selected: boolean) => void;
  /** Tick only these clips (Done's "Fix the 1 that failed"). */
  onSelectOnly?: (ids: string[]) => void;
  choice: TagChoice;
  onChoiceChange?: (c: TagChoice) => void;
  tagging: boolean;
  /** A fix is running: nothing else in the panel may start or change the project choice. */
  conforming?: boolean;
  /** Goes up each time a fix finishes, so the put-back record is read again. */
  conformRevision?: number;
  onConformBusyChange?: (busy: boolean) => void;
  /** A put-back is running: it holds the same lock as scan, tag, undo and fix. */
  putBackBusy?: boolean;
  onPutBackBusyChange?: (busy: boolean) => void;
  /** Goes up on a new scan and after a put-back; the fix list starts over then. */
  conformResetKey?: number;
  onConformFinished?: (switchedFrom: string | null, switchedTo: string | null) => void | Promise<void>;
  tagProgress: { done: number; total: number; undoing: boolean } | null;
  onTag: () => void;
  tagOutcome: { line: string; isError: boolean } | null;
  undoBatch: UndoBatch | null;
  onUndo: () => void;
  engine?: MediaInfoEngine | null;
  settings?: PanelSettings;
  machine?: Machine;
  onSaveSettings?: (s: PanelSettings) => void;
  /** Opens the folder chooser (the panel's own when not given). */
  onChooseFolder?: () => string | null;
  /** The projects the last scan read. When the chosen ones differ, the results belong to other projects. */
  scannedProjectIds?: string[];
  /** Files now playing their new copies, as finishedKey(project, path), reported by the Fix step. */
  relinkedKeys?: ReadonlySet<string>;
  onRelinkedChange?: (keys: ReadonlySet<string>) => void;
  /** Opens with "Why test this computer?" already showing over the caller (the gallery and tests). */
  initialWhyOpen?: boolean;
  /** The GitHub page the Why view links to; WHY_PAGE_URL when not given. */
  whyPageUrl?: string;
  /** The bridge the Fix step reads clip usage through; the panel's own when not given (the gallery passes one). */
  conformBridge?: BridgeApi;
  /** The screen to open on (tests and the gallery); otherwise worked out from the first-run state. */
  initialScreen?: PanelScreen;
  /** The step to open on after a scan (tests and the gallery). */
  initialView?: FlowView;
  /** How it works open (tests and the gallery). */
  initialHelpOpen?: boolean;
  /** "Fix the clips already used in a sequence too", on from the start (the gallery). */
  initialIncludeInUse?: boolean;
  /** The project picker open (the gallery). */
  initialPickerOpen?: boolean;
  /** A finished run to start the Done step on (the gallery). */
  initialFinished?: React.ComponentProps<typeof ConformPanel>["initialFinished"];
  /** The tip card's values (the gallery). */
  tip?: React.ComponentProps<typeof ConformPanel>["tip"];
  /** The gallery's Settings states: one starting choice open, or the reset asked. */
  initialSettingsOpen?: "set-quality" | "set-where" | "set-project" | "reset" | null;
  /** The gallery's Put back states (PutBackPanel's preview). */
  putBackPreview?: { waiting: number; asking?: boolean };
  /** The gallery's drawn end of a run that stopped or ended with an error (ConformPanel). */
  initialRunEnd?: RunEnd;
  /** The gallery's and the tests' put-back result. */
  initialPutBackOutcome?: PutBackOutcome;
  /** The update check's record (update-check.ts); no chip and "Not checked yet." when not given. */
  update?: UpdateRecord;
  /** The time the update record is read against (tests); now when not given. */
  updateNow?: number;
}

/** Layout effects only where there is a window (the tests render on the server). */
const useLayoutEffectHere = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** What the screens need to know about the test of this machine (machine-lines.ts). */
export function machineFacts(machine: Machine, ffmpegLineNow: string | null): MachineFacts {
  return {
    hasNode: !!machine.req, ffmpeg: machine.ffmpeg, probe: machine.probe, probeState: machine.probeState || (machine.probe ? "ready" : "idle"),
    probeError: machine.probeError, probeCheckedAt: machine.probeCheckedAt || null, probeStartedAt: machine.probeStartedAt || null,
    probeStampChanged: !!machine.probeStampChanged, probeFromStore: !!machine.probeFromStore, ffmpegLine: ffmpegLineNow,
  };
}

/** Focuses the heading of the screen now shown (the first visible one that takes focus). */
function focusShownHeading() {
  if (typeof document === "undefined") return;
  const all = Array.from(document.querySelectorAll<HTMLElement>("h1[tabindex='-1'], h2[tabindex='-1']"));
  const shown = all.find((h) => h.offsetParent !== null || h.getClientRects().length > 0);
  if (shown) shown.focus({ preventScroll: true } as any);
}

export function Flow(p: FlowProps) {
  const settings = p.settings || { ...DEFAULT_SETTINGS, setupDone: true };
  const machine = p.machine || NO_MACHINE;
  const save = (s: PanelSettings) => p.onSaveSettings && p.onSaveSettings(s);
  const place = placeOf(machine.probe, machine.req);
  const whyLabel = whyTestLabel(place);
  const probeState = machine.probeState || (machine.probe ? "ready" : "idle");
  const canTest = !!machine.req && !!machine.ffmpeg && !!machine.recheck;

  // Which screen: the first run, the test, home (the steps) or Settings (first-run.ts).
  const [screen, setScreen] = useState<ScreenState>(() =>
    p.initialScreen
      ? { screen: p.initialScreen, from: p.initialScreen === "settings" || (settings.setupDone && p.initialScreen !== "test") ? "settings" : "first-run" }
      : initialScreen({ setupDone: settings.setupDone, probeState, hasStoredTest: !!machine.probeFromStore })
  );
  // The test moves the screens on: started elsewhere, finished, or found stored before the first results were closed.
  useEffect(() => {
    setScreen((s) => {
      if (s.screen === "testing" && (probeState === "ready" || probeState === "failed")) return nextScreen(s, "test-ended");
      if (s.screen === "test" && probeState === "checking") return { screen: "testing", from: s.from };
      if (s.screen === "test" && !settings.setupDone && probeState === "ready" && machine.probeFromStore) return { screen: "results", from: s.from };
      return s;
    });
  }, [probeState]); // eslint-disable-line react-hooks/exhaustive-deps
  const startTest = () => {
    if (machine.recheck) machine.recheck();
    setScreen((s) => nextScreen(s, "start-test"));
  };
  const closeResults = () => {
    if (settingsOnClose(screen)) save({ ...settings, setupDone: true });
    setScreen((s) => nextScreen(s, "close-results"));
  };
  const [helpOpen, setHelpOpen] = useState(!!p.initialHelpOpen);
  const [pickerOpen, setPickerOpen] = useState(!!p.initialPickerOpen);
  useEffect(() => { if (p.scanning) setPickerOpen(false); }, [p.scanning]);

  // The step after a scan, and what the run is doing (for the list and the steps).
  const [view, setView] = useState<FlowView>(p.initialView || "scan");
  const [run, setRun] = useState<{ running: boolean; stage: RunStage; statuses: FileStatus[] | null }>({ running: false, stage: null, statuses: (p.initialFinished && p.initialFinished.statuses) || null });
  // Fix the clips already used in a sequence too: the run's own state, off again on every new scan.
  const [includeInUse, setIncludeInUse] = useState(!!p.initialIncludeInUse);
  useEffect(() => { if (p.scanning) setIncludeInUse(false); }, [p.scanning]);
  // The Fix step's card after a run.
  const [card, setCard] = useState<FinishedCard | null>(null);
  useOnChange(String(p.conformResetKey || 0), () => { setCard(null); setView("scan"); });
  const cardChanged = (c: FinishedCard | null) => { setCard(c); if (c) setView("done"); };
  // The confirmation after Put the originals back, until a new fix or scan starts.
  // A put-back's result shows once: it goes on the next scan asked for, the next Start fixing,
  // and a change of project, the panel's own following of Premiere included. The scan a put-back from Scan starts keeps it.
  const [putBackOutcome, setPutBackOutcome] = useState<PutBackOutcome | null>(p.initialPutBackOutcome || null);
  const projectsKey = p.selectedProjectIds.join("|");
  const firstKey = useRef(projectsKey);
  useEffect(() => { if (p.conforming) setPutBackOutcome(null); }, [p.conforming]);
  useEffect(() => { if (projectsKey !== firstKey.current) { firstKey.current = projectsKey; setPutBackOutcome(null); } }, [projectsKey]);
  const scanAsked = () => { setPutBackOutcome(null); p.onScan(); };
  // The plans the Fix step built for its project: which clips are in a sequence, need an answer, or are left.
  const [reportedPlans, setReportedPlans] = useState<ReportedPlans | null>(null);

  // "Why test this computer?" shows over the caller, which stays mounted (hidden) under it, so Back finds it as it
  // was; the page's scroll is put back too.
  const caller: WhyCaller = helpOpen ? "welcome" : screen.screen === "settings" ? "prefs" : "flow";
  const [why, setWhy] = useState<WhyNav>(() => (p.initialWhyOpen ? openWhy(caller, 0) : WHY_CLOSED));
  const scrollTo = useRef<number | null>(null);
  const opener = useRef<Focusable | null>(null);
  const refocus = useRef(false);
  const onWhyTest = () => {
    opener.current = whyOpener(typeof document !== "undefined" ? document : null);
    scrollTo.current = 0;
    setWhy(openWhy(caller, typeof window !== "undefined" ? window.scrollY : 0));
  };
  const backFromWhyView = () => {
    const back = backFromWhy(why);
    scrollTo.current = back.scrollY;
    refocus.current = true;
    setWhy(back.nav);
  };
  useLayoutEffectHere(() => {
    if (refocus.current && !why.open && typeof document !== "undefined") {
      focusAfterWhy(opener.current, document, whyLabel);
      opener.current = null;
    }
    refocus.current = false;
    if (scrollTo.current === null || typeof window === "undefined") return;
    window.scrollTo(0, scrollTo.current);
    scrollTo.current = null;
  }, [why.open]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const width = useWidthClass(rootRef);
  const nextRef = useRef<HTMLButtonElement | null>(null);

  const chosenProjects = p.projects.filter((x) => p.selectedProjectIds.includes(x.id));
  const oneProject = chosenProjects.length === 1 ? chosenProjects[0] : p.projects.length === 1 ? p.projects[0] : null;
  const oneName = oneProject ? nameOf(oneProject.name) : null;
  const fileExists = (f: string) => { try { return !!machine.req && machine.req("fs").existsSync(f); } catch { return false; } };
  const oneIsCopy = !!oneProject && !!oneProject.path && isConformedCopy(oneProject.path, fileExists);
  const lockedNow = p.scanning || p.tagging || !!p.conforming || !!p.putBackBusy;
  const busy = lockedNow;
  // The host is another version than the page: nothing that asks it to change the project may start.
  const blocked = !!p.hostError;
  // The update notice: the chip on every screen's header, gone while anything runs and during the test (update-check.ts).
  const upd = updateView(p.update || {}, { enabled: settings.updateCheck !== false, installed: SHOWN_VERSION, now: p.updateNow || Date.now() });
  const chipShown = upd.chip && !lockedNow && probeState !== "checking" && screen.screen !== "testing" ? upd.chip : null;

  // The results.
  const stale = !p.scanning && p.summary !== null && !!p.scannedProjectIds && !sameProjects(p.selectedProjectIds, p.scannedProjectIds);
  const scanned = !p.scanning && p.summary !== null && !p.scanError && !stale;
  const viewResults = stale ? [] : p.results;
  const hasResults = viewResults.length > 0;
  const relinkedKeys = p.relinkedKeys;
  const conformedIds = new Set(viewResults.filter((r) => isFinishedRow(relinkedKeys, r)).map((r) => r.id));
  const left = viewResults.filter((r) => !conformedIds.has(r.id));
  const allConformed = hasResults && left.length === 0;
  const chosen = left.filter((r) => r.selected);
  const projectNames = chosenProjects.map((x) => x.name.replace(/\.prproj$/i, ""));
  const tagged = p.undoBatch !== null;
  const plansByRow = rowPlans(viewResults, settings, machine.probe, reportedPlans, new Set([...Array.from(conformedIds), ...viewResults.filter((r) => !r.selected).map((r) => r.id)]));
  const inSeq = (r: ScanResult) => { const pl = plansByRow.get(r.id); return !!pl && pl.inUse && !pl.alpha; };
  const seqCount = left.filter(inSeq).length;
  const allInSeq = left.length > 0 && seqCount === left.length;
  const seqLeft = !includeInUse && !allInSeq ? chosen.filter(inSeq).length : 0;
  // One count everywhere: Mark, Save a list and the bar act on the clips the Next button fixes.
  const acting = actingClips(chosen, inSeq, includeInUse, allInSeq);
  const nextCount = acting.length;
  const toTag = acting.filter((r) => !r.tagged);
  // What the ticked files will be made as, under the Scan verdict.
  // The clips Next fixes: files in a sequence left as they are are said under the button, not here.
  const fmtCounts = countFiles(acting, plansByRow);
  const fmtStand = testStand(machine.probe, machine.probeState);
  // Said only when something differs from every file made the plain way (HEVC, tested): some left, some ProRes, an
  // answer needed, or no test yet.
  const plainFormat = fmtStand === "tested" && fmtCounts.hevc > 0 && fmtCounts.prores + fmtCounts.choose + fmtCounts.left === 0;
  const formatPart = plainFormat ? "" : formatSentence(fmtCounts, fmtStand, settings.codecPicked && settings.codec === "prores", placeWord(place));
  // The 10-bit line, only when this computer may not play the chosen 10-bit files smoothly, each file judged by its own
  // kind: an iPhone 10-bit 4:2:0 file whose kind tested Real time says nothing, whatever 4:2:2 did.
  const tenBitV = scanTenBitVerdict(acting.map((r) => plansByRow.get(r.id)).filter((x): x is FilePlan => !!x), machine.probe);
  const tenBitLineNow = tenBitV ? tenBitScanAside(tenBitV, place) : null;
  const steadyList = p.steady || [];
  const steadyCount = p.summary ? Math.max(0, p.summary.candidatesVisited - p.summary.totalVfr - p.summary.errors) : 0;

  // The run, by file.
  const statusBy = new Map<string, RunStatusLite>();
  (run.statuses || []).forEach((s) => statusBy.set(normalizePath(s.source), s));
  const fixingNow = run.running && (run.stage === "encoding" || run.stage === "project");
  const shownView: FlowView = scanned && hasResults ? view : "scan";
  const listMode: "scan" | "fixing" | "done" = fixingNow ? "fixing" : shownView === "done" ? "done" : "scan";
  const groups: ClipGroup[] = [];
  for (const id of uniqueProjects(viewResults.map((r) => r.projectId))) {
    const proj = p.projects.find((x) => x.id === id);
    groups.push({
      title: proj ? nameOf(proj.name) : id,
      rows: viewResults.filter((r) => r.projectId === id).map((r) => {
        const plan = plansByRow.get(r.id) || null;
        const shownPlan = plan && includeInUse && plan.skip === IN_SEQUENCES_SKIP ? { ...plan, skip: null } : plan;
        return rowView(r, { mode: listMode, plan: shownPlan, fixed: conformedIds.has(r.id), status: r.path ? statusBy.get(normalizePath(r.path)) || null : null });
      }),
    });
  }
  const fixedCount = groups.reduce((n, g) => n + g.rows.filter((r) => r.tone === "done").length, 0);

  // A new screen: the scroll goes to the top and focus to its heading.
  const screenKey = why.open ? "why" : helpOpen ? "help" : screen.screen === "home" ? `home:${scanned ? shownView : "start"}:${fixingNow}` : screen.screen;
  useOnChange(screenKey, () => {
    if (screenKey === "why" || typeof window === "undefined") return;
    if (scrollTo.current === null) window.scrollTo(0, 0);
    setTimeout(focusShownHeading, 0);
  });

  const header = (
    <Header
      onHelp={() => setHelpOpen(true)}
      onSettings={() => setScreen((s) => nextScreen(s, "open-settings"))}
      locked={lockedNow}
    />
  );
  const sampleLine = !p.isCepMode ? <p className="note sample">Sample data: open this panel inside Premiere to scan real projects.</p> : null;
  const whyView = why.open ? (
    <div className="single">
      <WhyTest
        place={place}
        chart={whyChart(place, machine.probe)}
        thisMac={whyThisMac(machineFacts(machine, null), place, new Date())}
        onTest={canTest ? () => machine.recheck && machine.recheck() : undefined}
        onBack={backFromWhyView}
        pageUrl={p.whyPageUrl}
      />
    </div>
  ) : null;

  // ---- The first run and the test ----
  const testWords = screen.screen === "testing" || screen.screen === "results"
    ? testScreenWords({ screen: screen.screen, from: screen.from, probe: machine.probe, probeState, error: machine.probeError })
    : null;
  let over: React.ReactNode = null;
  if (helpOpen) {
    over = (
      <div className="single">
        <Header title="How it works" onBack={() => setHelpOpen(false)} lit="help" />
        <Welcome
          projectName={oneName}
          conformedCopy={oneIsCopy}
          relinkThisProject={settings.relinkThisProject}
          firstRun={false}
          test={welcomeTestView(machineFacts(machine, null), place)}
          onTest={() => { setHelpOpen(false); startTest(); }}
          onWhyTest={onWhyTest}
          onUseRecommended={() => {}}
          onChooseSettings={() => {}}
          onBack={() => setHelpOpen(false)}
        />
        <Footer />
      </div>
    );
  } else if (screen.screen === "test") {
    over = (
      <FirstScreen
        onTest={startTest}
        onWhyTest={onWhyTest}
        onHelp={() => setHelpOpen(true)}
        canTest={canTest}
        whyLabel={whyLabel}
        notice={!p.isCepMode ? "The test runs inside Premiere. Open this panel there." : !machine.ffmpeg && probeState !== "idle" ? "FFmpeg isn't here, so the test can't run. VFR Fixer can still make Editing files (ProRes 422)." : null}
      />
    );
  } else if (testWords) {
    over = (
      <TestScreen
        words={testWords}
        testing={screen.screen === "testing"}
        fromSettings={screen.from === "settings"}
        onContinue={closeResults}
        onHelp={() => setHelpOpen(true)}
        onRetry={canTest ? startTest : undefined}
        onWhyTest={onWhyTest}
        whyLabel={whyLabel}
      />
    );
  } else if (screen.screen === "settings") {
    const facts = machineFacts(machine, machine.ffmpeg ? ffmpegLine(machine.ffmpegInfo, machine.ffmpeg) || null : null);
    const section = machineSection(facts, place, new Date());
    over = (
      <SettingsScreen
        settings={settings}
        version={SHOWN_VERSION}
        test={{
          line: settingsTestLine(machine.probe ? machine.probeCheckedAt || null : null),
          tiles: testTiles(machine.probe, probeState === "checking" && !machine.probe ? "checking" : probeState === "checking" ? "ready" : probeState),
          making: makingLine(machine.probe),
          checking: probeState === "checking",
          error: section.error,
          ffmpegLine: section.ffmpegLine,
          canTest,
          tested: !!machine.probe,
          smallerOffered: smallerEverOffered(machine.probe),
        }}
        onBack={() => setScreen((s) => nextScreen(s, "back"))}
        onHelp={() => setHelpOpen(true)}
        onTest={startTest}
        onWhyTest={onWhyTest}
        whyLabel={whyLabel}
        onChooseFolder={() => (p.onChooseFolder ? p.onChooseFolder() : chooseFolder(machine.probe ? machine.probe.platform : "mac"))}
        onChange={save}
        projectName={oneName}
        projectPath={chosenProjects.length === 1 ? chosenProjects[0].path : null}
        conformedCopy={oneIsCopy}
        initialOpen={p.initialSettingsOpen}
        locked={lockedNow}
        updateLine={upd.line}
      />
    );
  }

  // ---- Home and the steps ----
  const showFlow = settings.setupDone;
  const engineLine = !p.engineReady && p.engineError ? p.engineError : null;
  const scanDisabled = busy || blocked || p.selectedProjectIds.length === 0 || !p.engineReady;
  const scanLabel = p.selectedProjectIds.length > 1 ? `Scan ${p.selectedProjectIds.length} projects` : "Scan this project";
  const projectLabel = p.projects.length === 0
    ? (p.projectsLoading ? "Looking for open projects" : "No project open")
    : chosenProjects.length === 0 ? "Choose a project" : chosenProjects.length === 1 ? nameOf(chosenProjects[0].name) : `${chosenProjects.length} projects`;
  const projRow = (
    <div className="projrow">
      <div className="who">
        <span className="lbl">{chosenProjects.length > 1 ? "Projects" : "Project"}</span>
        {p.projects.length > 1 ? (
          <button type="button" className="nm pick" aria-expanded={pickerOpen} onClick={() => setPickerOpen(!pickerOpen)} disabled={busy}>
            {projectLabel} <IconChevron />
          </button>
        ) : (
          <span className={p.projects.length === 0 ? "nm is-none" : "nm"}>{projectLabel}</span>
        )}
      </div>
      {p.scanning ? (
        p.onStopScan && <button type="button" className="btn2" onClick={p.onStopScan}>Stop</button>
      ) : scanned ? (
        <button type="button" className="btn2" disabled={scanDisabled} onClick={scanAsked}>Scan again</button>
      ) : (
        // After a scan that didn't finish, the main button reads Scan again.
        <button type="button" className="btn" disabled={scanDisabled} onClick={scanAsked}>{p.scanError ? "Scan again" : scanLabel}</button>
      )}
      {pickerOpen && p.projects.length > 1 && (
        <div className="picker">
          <ProjectPicker projects={p.projects} selectedIds={p.selectedProjectIds} onSelectionChange={(ids) => { p.onProjectsChange(ids); if (pickClosesPicker(ids)) setPickerOpen(false); }} onRefresh={p.onRefreshProjects} disabled={busy} />
        </div>
      )}
    </div>
  );

  // Before a scan, while it runs, or when it stopped, failed or belongs to other projects.
  const startLines: React.ReactNode[] = [];
  if (blocked) startLines.push(<p key="host" className="say is-error" role="alert">{p.hostError}</p>);
  if (engineLine) startLines.push(<p key="engine" className="say is-error" role="alert" title={engineLine}>{ENGINE_SAY} <button type="button" className="lnk" onClick={() => openLink(ISSUES_URL)}>Report a problem</button>.</p>);
  if (p.projectsError) startLines.push(<p key="perr" className="say is-error" role="alert">{p.projectsError}</p>);
  let startSay: React.ReactNode;
  if (p.scanning) {
    startSay = (
      <>
        <p className="say" role="status">{p.progress && p.progress.total > 0 ? `Scanning file ${p.progress.done} of ${p.progress.total}.` : "Listing the clips in the project."}</p>
        {p.progress && p.progress.total > 0 && (
          <div className="progress" role="progressbar" aria-label="Scanning" aria-valuemin={0} aria-valuemax={p.progress.total} aria-valuenow={p.progress.done}><b style={{ width: `${(p.progress.done / p.progress.total) * 100}%` }} /></div>
        )}
      </>
    );
  } else if (p.scanError) {
    startSay = <p className="say is-error" role="alert">The scan didn't finish. {p.scanError.replace(/^Scan stopped\.\s*/, "")}</p>;
  } else if (stale) {
    startSay = <p className="say" role="status">{STALE_SAY}</p>;
  } else if (p.scanStopped && !p.summary) {
    startSay = <p className="say" role="status">{SCAN_STOPPED_SAY}</p>;
  } else if (p.projects.length === 0) {
    startSay = (
      <p className="say">{p.projectsLoading ? LOOKING_FOR_PROJECTS_LINE : <>Open a project in Premiere, then scan it here. <button type="button" className="lnk" onClick={p.onRefreshProjects}>Refresh the list</button></>}</p>
    );
  } else if (p.selectedProjectIds.length === 0) {
    startSay = <p className="say">Choose a project above, then scan it.</p>;
  } else {
    startSay = <p className="say">Scan checks every clip in {chosenProjects.length === 1 ? nameOf(chosenProjects[0].name) : "the chosen projects"} for a frame rate that wanders. Nothing changes until you choose to fix.</p>;
  }
  const startCard = (
    <section className="start" aria-labelledby="start-heading">
      <h2 id="start-heading" className="visually-hidden" tabIndex={-1}>Step 1, Scan</h2>
      {startLines}
      {startSay}
      {!p.scanning && (
        <div className="explain">
          <Strip seed={4} steady={false} color={DRIFT_COLOR} w={92} h={18} n={16} />
          <span><b>Phone and screen recordings</b> often have uneven frame timing. In Premiere their picture can slip away from the sound.</span>
          <Strip seed={4} steady color={STEADY_COLOR} w={92} h={18} n={16} />
          <span><b>VFR Fixer</b> makes steady copies. Your original files stay as they are.</span>
        </div>
      )}
      {!stale && <ScanSummary unreadable={p.unreadable} />}
    </section>
  );

  // Step 1 after a scan: the verdict and Next.
  const found = viewResults.length;
  const scanCard = scanned ? (
    <section className="next scan" aria-labelledby="scan-heading">
      <div>
        <h2 id="scan-heading" tabIndex={-1}>{scanHeading({ found, fixedAlready: conformedIds.size, candidates: p.summary ? p.summary.candidatesVisited : 0 })}</h2>
        {startLines}
        {found > 0 && !allConformed && (
          <p className="say">{allInSeq && !includeInUse ? "All of them are already used in a sequence." : "Their frame rate wanders, so the picture can slip away from the sound. Uncheck any clip you want left as it is."}</p>
        )}
        {found > 0 && !allConformed && conformedIds.size > 0 && <p className="note">{conformedIds.size === 1 ? "1 already plays a fixed copy." : `${conformedIds.size} already play fixed copies.`}</p>}
        {found > 0 && !allConformed && formatPart && !(allInSeq && !includeInUse) && <p className="note">{noBreakBits(formatPart.trim())}</p>}
        {found > 0 && !allConformed && tenBitLineNow && <p className="note">{noBreakBits(tenBitLineNow)}</p>}
        {found === 0 && p.summary && p.summary.errors > 0 && <p className="say">{p.summary.errors === 1 ? "1 file couldn't be read." : `${p.summary.errors} files couldn't be read.`}</p>}
        {found > 0 && !allConformed && seqCount > 0 && (!allInSeq || includeInUse) && (
          <label className="seq-switch">
            <input type="checkbox" checked={includeInUse} disabled={busy} onChange={(e) => setIncludeInUse(e.target.checked)} />
            <span>Fix the {clipsWord(seqCount).replace(/^1 clip$/, "1 clip")} already used in a sequence too<span className="note">Your edits stay where they are.</span></span>
          </label>
        )}
      </div>
      {found > 0 && !allConformed && (
        <div className="go">
          <button type="button" className="btn" ref={nextRef} disabled={nextCount === 0 || busy} onClick={() => { if (allInSeq && !includeInUse) setIncludeInUse(true); setView("fix"); }}>{nextLabel(nextCount)}</button>
          {seqLeft > 0 && <p className="note">{seqLeft === 1 ? "1 clip in a sequence is left as it is." : `${seqLeft} clips in a sequence are left as they are.`}</p>}
        </div>
      )}
    </section>
  ) : null;
  // More with these clips: Mark and Save a list here; the Fix step adds Send to Media Encoder instead, third.
  const more = scanned && hasResults ? (
    <>
      <div>
        <ApplyPanel
          showTag={!allConformed && !(tagged && toTag.length === 0)}
          previewLine={tagPreviewLine(acting, p.choice, projectNames, left)}
          tagLabel={tagButtonLabel(toTag.length, p.tagging)}
          canTag={toTag.length > 0 && !blocked}
          tagIsPrimary={false}
          onTag={p.onTag}
          resultLine={p.tagProgress ? tagProgressLine(p.tagProgress.done, p.tagProgress.total, p.tagProgress.undoing) : p.tagOutcome ? p.tagOutcome.line : null}
          resultIsError={p.tagOutcome ? p.tagOutcome.isError : false}
          undoAvailable={tagged}
          undoLine={p.undoBatch ? undoExplainLine(p.undoBatch.items.length, p.undoBatch.items[0] ? p.undoBatch.items[0].metadataField : p.choice.field, p.undoBatch.items.some((i) => i.labelApplied)) : null}
          onUndo={p.onUndo}
          busy={busy || blocked}
        />
      </div>
      {!allConformed && <div><ExportPanel results={acting} projects={p.projects} canWriteFiles={p.isCepMode} /></div>}
    </>
  ) : null;
  // Put the originals back: in the Done card, and under Step 1's verdict for a project that already
  // plays fixed copies. A put-back that worked goes back to the clips, with Fix ready again.
  const [putBackAsking, setPutBackAsking] = useState(!!(p.putBackPreview && p.putBackPreview.asking));
  // A put-back that worked lists the clips that drift again at once: from Done the panel goes back to the clips; from
  // Scan, where the clips on the new files were never listed, it scans again.
  const putBackDone = (o: PutBackOutcome | null) => {
    setPutBackOutcome(o);
    if (!o || o.isError) return;
    if (shownView === "done") setView("scan");
    else if (!p.scanning) p.onScan();
  };
  const putBacks = (p.isCepMode || p.putBackPreview) && !fixingNow
    ? chosenProjects.map((x) => <PutBackPanel key={x.id} project={x} bridge={bridgeApi} req={machine.req} preview={p.putBackPreview} revision={p.conformRevision || 0} locked={busy || blocked} onBusyChange={p.onPutBackBusyChange} onOutcome={putBackDone} onAskingChange={setPutBackAsking} />)
    : null;
  const showList = scanned && (hasResults || steadyCount > 0) && (fixingNow || shownView !== "fix");
  const single = !scanned || (shownView === "fix" && !fixingNow);

  const flowBody = showFlow ? (
    <div className="single-or-wide" hidden={!!over || undefined}>
      {header}
      {sampleLine}
      {projRow}
      <StepsBar at={scanned && hasResults ? stepIndex(shownView) : 0} />
      <div className={single ? "layout is-single" : "layout"}>
        <div className="next-wrap">
          {!scanned && startCard}
          {putBackOutcome && !fixingNow && (
            <p className={putBackOutcome.isError ? "outcome is-error" : "outcome"} role="status">
              {putBackOutcome.line}
              {putBackOutcome.kept && machine.req && <>{" "}<button type="button" className="lnk" onClick={() => putBackOutcome.kept!.forEach((x) => reveal(machine.req!, x))}>Show them</button></>}
            </p>
          )}
          {scanned && shownView === "scan" && !fixingNow && scanCard}
          {shownView === "scan" && putBacks}
          {p.results.length > 0 && (
            // Mounted from the first results on, at this one place: hidden while the chosen projects differ from the scanned ones.
            <div className="conform-slot" data-conform="" hidden={stale || undefined}>
              <ConformPanel
                view={shownView}
                results={p.results}
                projects={p.projects}
                bridge={p.conformBridge || bridgeApi}
                engine={p.engine || null}
                isCepMode={p.isCepMode}
                machine={machine}
                settings={settings}
                onOpenPreferences={() => setScreen((s) => nextScreen(s, "open-settings"))}
                onWhyTest={onWhyTest}
                onBusyChange={p.onConformBusyChange}
                otherBusy={p.scanning || p.tagging || !!p.putBackBusy || blocked}
                beforeConform={p.onBeforeConform}
                conformLocked={!!p.conforming}
                onFinished={p.onConformFinished}
                resetKey={p.conformResetKey}
                onCardChange={cardChanged}
                onRelinkedChange={p.onRelinkedChange}
                onPlansChange={(projectId, plans) => setReportedPlans({ projectId, plans })}
                onRunChange={setRun}
                undoBatch={p.undoBatch}
                onCodecChange={(c) => save({ ...settings, codec: c, codecPicked: true })}
                onHevcModeChange={(m) => save({ ...settings, hevcMode: m })}
                onSettingsChange={save}
                onChooseFolder={() => (p.onChooseFolder ? p.onChooseFolder() : chooseFolder(machine.probe ? machine.probe.platform : "mac"))}
                includeInUse={includeInUse}
                onIncludeInUseChange={setIncludeInUse}
                onBackToClips={() => setView("scan")}
                steadyClips={steadyList.length || steadyCount}
                wide={width === "is-wide"}
                initialFinished={p.initialFinished}
                more={scanned && shownView === "scan" && !fixingNow ? more : null}
                putBack={shownView === "done" ? putBacks : null}
                putBackAsking={putBackAsking}
                initialRunEnd={p.initialRunEnd}
                onFixFailed={(ids) => { if (p.onSelectOnly) p.onSelectOnly(ids); setView("fix"); }}
                onFixNext={() => setView("fix")}
                onScanAgain={() => { setView("scan"); scanAsked(); }}
                tip={p.tip}
              />
            </div>
          )}
        </div>
        {showList && (
          <div className="clips-wrap">
            <ClipList
              mode={listMode}
              groups={groups}
              steady={steadyList}
              steadyCount={steadyCount}
              onToggle={p.onToggleSelect}
              onSetAll={p.onSetAll}
              disabled={busy}
              fixedCount={fixedCount}
            />
            {listMode === "scan" && !stale && <ScanSummary unreadable={p.unreadable} />}
          </div>
        )}
      </div>
      <Footer />
      {scanned && shownView === "scan" && !fixingNow && found > 0 && !allConformed && (
        <PinBar target={nextRef} wide={width === "is-wide"} what={`${clipsWord(nextCount)} chosen. Nothing changes yet.`}>
          <button type="button" className="btn" disabled={nextCount === 0 || busy} onClick={() => { if (allInSeq && !includeInUse) setIncludeInUse(true); setView("fix"); }}>{nextLabel(nextCount)}</button>
        </PinBar>
      )}
    </div>
  ) : null;

  return (
    <UpdateChipContext.Provider value={chipShown}>
      <div className={`app ${width}`} ref={rootRef}>
        {whyView}
        {/* Everything under the Why view stays mounted, hidden, so Back finds it as it was (why-test.ts looks in .app-body). */}
        <div className="app-body" hidden={why.open || undefined}>
          {over}
          {flowBody}
        </div>
      </div>
    </UpdateChipContext.Provider>
  );
}

export default function App() {
  const [isCepMode, setIsCepMode] = useState(false);
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [engine, setEngine] = useState<MediaInfoEngine | null>(null);

  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  // False until Premiere first answers with its open projects (or the last startup try fails).
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [hostError, setHostError] = useState<string | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);

  const [settings, setSettings] = useState<PanelSettings>(() => loadSettings());
  useSkin();
  // Once a day, after the first render, ask GitHub whether a newer version is out (update-check.ts).
  const update = useUpdateCheck(settings.updateCheck !== false);
  const choice: TagChoice = {
    field: settings.field,
    label: settings.label,
    labelIndex: settings.labelIndex,
    searchBin: settings.searchBin,
  };
  const [tagging, setTagging] = useState(false);
  const [tagProgress, setTagProgress] = useState<{ done: number; total: number; undoing: boolean } | null>(null);
  const [tagOutcome, setTagOutcome] = useState<{ line: string; isError: boolean } | null>(null);
  const [undoBatch, setUndoBatch] = useState<UndoBatch | null>(null);
  const [conforming, setConforming] = useState(false);
  const [putBackBusy, setPutBackBusy] = useState(false);
  const [conformRevision, setConformRevision] = useState(0);
  // A new scan or a put-back changes which files are VFR again, so the conform list is rebuilt from the results.
  const [conformResetKey, setConformResetKey] = useState(0);

  const scan = useScan(bridgeApi, engine, engineReady);
  // With nothing stored, the test waits for "Test this Mac" unless first-run setup was already done when the panel opened.
  const machine = useMachine(engine, { setupDone: settings.setupDone });

  // The projects the last scan read, so a change of choice in step 1 can be told apart from the results on screen.
  const [scannedProjectIds, setScannedProjectIds] = useState<string[] | undefined>(undefined);
  // Files that now play their CFR copies, by finishedKey(project, path).
  const [relinkedKeys, setRelinkedKeys] = useState<ReadonlySet<string>>(new Set());

  // Anything running holds the project list still: an automatic refresh neither starts nor lands meanwhile (A1).
  const busyNow = scan.scanning || tagging || conforming || putBackBusy;
  const busyRef = useRef(busyNow);
  const loadSeq = useRef(0);
  const projectsRef = useRef<ProjectInfo[]>([]);
  // A choice made in the picker stays until its projects close; until then the choice follows Premiere's active project.
  const handPickedRef = useRef(false);
  // Whether a scan exists for the current choice, read by the quiet refresh.
  const scanHeldRef = useRef(false);
  scanHeldRef.current = scan.summary !== null && !!scannedProjectIds && sameProjects(selectedProjectIds, scannedProjectIds);
  // When a quiet refresh may ask Premiere again: one call out at a time, a backoff after timeouts (project-poll.ts).
  const poll = useRef(new ProjectPoll());
  if (busyNow && !busyRef.current) loadSeq.current++; // a refresh already on its way is dropped
  busyRef.current = busyNow;

  /**
   * Lists the open projects again. `auto` is the quiet refresh (load, focus, timer): it is skipped while anything runs,
   * dropped if something started meanwhile or a newer read came back first, and keeps the last list when Premiere
   * doesn't answer. A list with the same projects changes nothing. Returns true when Premiere answered.
   */
  const loadProjects = useCallback(async (auto = false): Promise<boolean> => {
    if (auto && busyRef.current) return false;
    // A quiet refresh waits for the call that is out, and backs off after a timeout (see project-poll.ts).
    if (!poll.current.mayStart(Date.now(), auto)) return false;
    const seq = ++loadSeq.current;
    poll.current.started();
    let list: ProjectInfo[];
    try {
      list = await bridgeApi.getOpenProjects();
      poll.current.answered();
    } catch (e: unknown) {
      if (poll.current.failed(Date.now(), isTimeout(e))) console.warn("getOpenProjects failed:", e instanceof Error ? e.message : e);
      // The last list Premiere gave stays on screen; only a refresh asked for says it failed.
      if (!auto && seq === loadSeq.current) {
        setProjectsError(e instanceof Error ? e.message : "Premiere could not list the open projects.");
        setProjectsLoaded(true);
      }
      return false;
    }
    try {
      if (seq !== loadSeq.current || (auto && busyRef.current)) return false;
      const prevProjects = projectsRef.current;
      setSelectedProjectIds((prev) => {
        const sel = nextProjectState(prevProjects, prev, list, { handPicked: handPickedRef.current, follow: !busyRef.current && !scanHeldRef.current }).selected;
        // Every project picked by hand has closed: the choice may follow Premiere again.
        if (handPickedRef.current && prev.length > 0 && !prev.some((id) => list.some((x) => x.id === id))) handPickedRef.current = false;
        return sel;
      });
      const next = nextProjectState(prevProjects, [], list).projects;
      projectsRef.current = next;
      setProjects(next);
      setProjectsError(null);
      setProjectsLoaded(true);
      return true;
    } catch {
      return false;
    }
  }, []);

  /**
   * Is the host this page's version? On a mismatch the host file is loaded again; if it still isn't, the one line
   * shows and scan, tag and conform are off. Returns false only then. No answer from Premiere blocks nothing.
   */
  const ensureHost = useCallback(async (): Promise<boolean> => {
    const r = await checkHost(version, { version: () => bridgeApi.hostVersion(), reload: () => bridgeApi.reloadHost() });
    if (r === "different") {
      setHostError(HOST_UPDATE_LINE);
      return false;
    }
    if (r !== "unknown") setHostError(null);
    return true;
  }, []);

  // The list keeps itself current: when the panel gets focus, and on a short timer while nothing runs.
  useEffect(() => {
    const quiet = () => { void loadProjects(true); };
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      quiet();
    }, PROJECT_REFRESH_MS);
    window.addEventListener("focus", quiet);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", quiet);
    };
  }, [loadProjects]);

  useEffect(() => {
    let disposed = false;
    setIsCepMode(bridgeApi.isCepMode());
    (async () => {
      try {
        const mediaEngine = getMediaInfoEngine();
        await mediaEngine.initialize();
        if (!disposed) {
          setEngine(mediaEngine);
          setEngineReady(true);
        }
      } catch (e: unknown) {
        if (!disposed) setEngineError(e instanceof Error ? e.message : "MediaInfo failed to start");
      }
      // The page and the host can be different versions after an update with Premiere left open.
      if (!disposed) await ensureHost();
      // Premiere may not answer while it is still starting: try again for a while before saying so.
      for (let tries = 0; !disposed; tries++) {
        if (await loadProjects(tries < 9)) break;
        if (tries >= 9) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
    })();
    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function saveAll(s: PanelSettings) {
    setSettings(s);
    saveSettings(s);
  }

  async function refreshTagged(rows: ScanResult[]) {
    const asked = rows.map((r) => ({ nodeId: r.id, projectId: r.projectId }));
    const statuses = await bridgeApi.refreshTagStatuses(asked);
    scan.setResults((prev) => withTagStatuses(prev, asked, statuses));
    return { asked, statuses };
  }

  /** The Tagged chips read again after a conform or a Put back changed tags. A failed read leaves them as they were. */
  async function refreshTaggedQuietly(rows: ScanResult[]) {
    try {
      return await refreshTagged(rows);
    } catch {
      // The chips stay as they were; the finished card says what happened to the tags.
      return null;
    }
  }

  /** A conform ended. When Premiere moved to a copy of the project, follow it before anything else can start. */
  async function conformFinished(switchedFrom: string | null, switchedTo: string | null) {
    let rows = scan.results;
    if (switchedFrom && switchedTo) {
      setSelectedProjectIds((prev) => replaceProjectId(prev, switchedFrom, switchedTo));
      setScannedProjectIds((prev) => (prev ? replaceProjectId(prev, switchedFrom, switchedTo) : prev));
      scan.setResults((prev) => moveRowsToProject(prev, switchedFrom, switchedTo));
      setUndoBatch((prev) => (prev ? { ...prev, items: moveRowsToProject(prev.items, switchedFrom, switchedTo) } : prev));
      rows = moveRowsToProject(rows, switchedFrom, switchedTo);
      await loadProjects();
    }
    setConformRevision((n) => n + 1);
    // The conform takes the panel's tag off the clips it relinked.
    if (isCepMode && rows.length > 0) {
      const read = await refreshTaggedQuietly(rows);
      if (read) {
        // Tags the conform took off can't be undone, and the Tag result line no longer says what is on the clips.
        const before = undoBatch ? undoBatch.items.length : 0;
        const left = undoBatchWithTagsLeft(undoBatch ? { ...undoBatch, items: switchedFrom && switchedTo ? moveRowsToProject(undoBatch.items, switchedFrom, switchedTo) : undoBatch.items } : null, read.asked, read.statuses);
        if ((left ? left.items.length : 0) < before) {
          setUndoBatch(left);
          setTagOutcome(null);
        }
      }
    }
  }

  /** Put back ended: it writes the tags back on the clips it restored. */
  function putBackBusyChanged(busy: boolean) {
    setPutBackBusy(busy);
    if (busy) return;
    setConformResetKey((n) => n + 1);
    if (isCepMode && scan.results.length > 0) void refreshTaggedQuietly(scan.results);
  }

  async function startScan() {
    if (hostError) return;
    setTagOutcome(null);
    setUndoBatch(null);
    setConformResetKey((n) => n + 1);
    setScannedProjectIds(selectedProjectIds);
    await scan.startScan(selectedProjectIds);
  }

  /** Bring each project's search bin in line with the tags; one line on what it lists. */
  async function checkSearchBins(projectIds: string[]): Promise<string> {
    try {
      const statuses = await settleSearchBins(projectIds, {
        status: (ids) => bridgeApi.searchBinStatus(ids),
        resave: (projectId, nodeId) => bridgeApi.resaveClipMetadata(projectId, nodeId),
        wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      });
      return searchBinLine(statuses);
    } catch (e: unknown) {
      return e instanceof Error ? e.message : "";
    }
  }

  async function tag() {
    // A clip that now plays its CFR copy needs no tag.
    const rows = scan.results.filter((r) => r.selected && !r.tagged && !isFinishedRow(relinkedKeys, r));
    if (rows.length === 0 || hostError) return;
    setTagging(true);
    setTagOutcome(null);
    try {
      // Small batches, so the panel can count clips as Premiere writes them.
      const parts: ApplyResult[] = [];
      const batches = chunk(rows, TAG_BATCH_SIZE);
      let done = 0;
      for (const batch of batches) {
        setTagProgress({ done, total: rows.length, undoing: false });
        parts.push(
          await bridgeApi.applyVfrTags(
            batch.map((r) => ({ id: r.id, nodeId: r.id, frameRate: r.frameRate, projectId: r.projectId })),
            {
              metadataField: choice.field,
              applyColorLabel: choice.label,
              labelIndex: choice.labelIndex,
              createSearchBin: choice.searchBin,
            }
          )
        );
        done += batch.length;
      }
      setTagProgress(null);
      const result = mergeApplyResults(parts);
      let line = tagResultLine(result, choice);
      if (choice.searchBin && result.taggedCount > 0) {
        line = joinLines(line, await checkSearchBins(uniqueProjects(rows.map((r) => r.projectId))));
      }
      setTagOutcome({ line, isError: result.taggedCount === 0 && result.errors.length > 0 });
      if (result.taggedItems && result.taggedItems.length > 0) {
        // The label Tag set is kept with each clip, so a conform sets the label back only on a clip that still has it.
        const applied = choice.labelIndex;
        setUndoBatch({ items: result.taggedItems.map((i) => (i.labelApplied ? { ...i, appliedLabel: applied } : i)), timestamp: Date.now() });
      }
      await refreshTagged(scan.results);
    } catch (e: unknown) {
      setTagOutcome({ line: e instanceof Error ? e.message : "Marking failed.", isError: true });
    } finally {
      setTagProgress(null);
      setTagging(false);
    }
  }

  async function undo() {
    if (!undoBatch) return;
    setTagging(true);
    try {
      const field = undoBatch.items[0] ? undoBatch.items[0].metadataField : choice.field;
      const total = undoBatch.items.length;
      const result = { restoredCount: 0, skippedCount: 0, errors: [] as string[] };
      let done = 0;
      for (const batch of chunk(undoBatch.items, TAG_BATCH_SIZE)) {
        setTagProgress({ done, total, undoing: true });
        const part = await bridgeApi.undoLastApply(batch);
        result.restoredCount += part.restoredCount;
        result.skippedCount += part.skippedCount;
        result.errors.push(...part.errors);
        done += batch.length;
      }
      setTagProgress(null);
      const binLine = await checkSearchBins(uniqueProjects(undoBatch.items.map((i) => i.projectId)));
      setTagOutcome({
        line: joinLines(undoResultLine(result, field, undoBatch.items.some((i) => i.labelApplied)), binLine),
        isError: result.restoredCount === 0,
      });
      setUndoBatch(null);
      await refreshTagged(scan.results);
      scan.setResults((prev) => prev.map((r) => ({ ...r, selected: r.selected || !r.tagged })));
    } catch (e: unknown) {
      setTagOutcome({ line: e instanceof Error ? e.message : "Undo failed.", isError: true });
    } finally {
      setTagProgress(null);
      setTagging(false);
    }
  }

  return (
    <Flow
      update={update}
      isCepMode={isCepMode}
      engineReady={engineReady}
      engineError={engineError}
      projects={projects}
      projectsError={projectsError}
      projectsLoading={bridgeApi.isCepMode() && !projectsLoaded}
      hostError={hostError}
      onBeforeConform={ensureHost}
      selectedProjectIds={selectedProjectIds}
      onProjectsChange={(ids) => { handPickedRef.current = true; setSelectedProjectIds(ids); }}
      onRefreshProjects={() => { void loadProjects(); }}
      scanning={scan.scanning}
      progress={scan.progress}
      summary={scan.summary}
      unreadable={scan.unreadable}
      scanError={scan.scanError}
      onScan={startScan}
      onStopScan={scan.stopScan}
      scanStopped={scan.scanStopped}
      results={scan.results}
      steady={scan.steady}
      onToggleSelect={scan.toggleSelect}
      onSetAll={scan.setAllSelected}
      onSelectOnly={(ids) => scan.setResults((prev) => prev.map((r) => ({ ...r, selected: ids.indexOf(r.id) >= 0 })))}
      choice={choice}
      tagging={tagging}
      conforming={conforming}
      conformRevision={conformRevision}
      onConformBusyChange={setConforming}
      putBackBusy={putBackBusy}
      onPutBackBusyChange={putBackBusyChanged}
      conformResetKey={conformResetKey}
      onConformFinished={conformFinished}
      tagProgress={tagProgress}
      onTag={tag}
      tagOutcome={tagOutcome}
      undoBatch={undoBatch}
      onUndo={undo}
      engine={engine}
      settings={settings}
      machine={machine}
      onSaveSettings={saveAll}
      scannedProjectIds={scannedProjectIds}
      relinkedKeys={relinkedKeys}
      onRelinkedChange={setRelinkedKeys}
    />
  );
}
