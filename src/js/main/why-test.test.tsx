/** "Why test this computer?": its words, the chart, This computer, and Back. */
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WhyTest, { WhyTestView } from "./WhyTest";
import Welcome from "./Welcome";
import { Flow, FlowProps } from "./App";
import { openLink } from "./About";
import { whyChart, whyText, whyThisMac, hevcChip, openWhy, backFromWhy, WHY_CLOSED, WHY_PAGE_URL, WHY_GITHUB_LINE, focusWhyTitle, whyOpener, focusAfterWhy } from "./why-test";
import type { Focusable, FocusDoc } from "./why-test";
import { welcomeTestView } from "./machine-lines";
import type { MachineFacts } from "./machine-lines";
import type { Machine } from "./useMachine";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { MAC, NVENC_PC, MAC_NO_10BIT, MAC_NO_PLAYBACK } from "../../../dev/gallery/fixtures";

const now = new Date(2026, 11, 14, 17, 30);
const at = (h: number, m: number) => new Date(2026, 11, 14, h, m).toISOString();
const facts = (over: Partial<MachineFacts> = {}): MachineFacts => ({
  hasNode: true, ffmpeg: "/x/ffmpeg", probe: null, probeState: "untested", probeError: null,
  probeCheckedAt: null, probeStartedAt: null, probeStampChanged: false, probeFromStore: false, ffmpegLine: null, ...over,
});
/** The markup with noBreakBits' spans taken out, so a sentence reads as one string. */
const plain = (html: string) => html.replace(/<span class="nowrap">([^<]*)<\/span>/g, "$1");
const draw = (over: Partial<MachineFacts> = {}, place: "mac" | "win" = "mac", pageUrl = "") => plain(renderToStaticMarkup(
  <WhyTest place={place} chart={whyChart(place, over.probe || null)} thisMac={whyThisMac(facts(over), place, now)} onTest={() => {}} onBack={() => {}} pageUrl={pageUrl} />,
));

describe("the chart", () => {
  it("has seven steps in order, two of them questions", () => {
    const c = whyChart("mac", MAC);
    expect(c.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(c.map((s) => s.title)).toEqual([
      "Test this computer", "Scan reads each file", "Finds the variable frame rate files", "Is the original already ProRes?",
      "Made as HEVC", "Quality set by the kind of file", "Fast, or smaller and slower?",
    ]);
    expect(c.filter((s) => s.question).map((s) => s.n)).toEqual([4, 7]);
  });
  it("is drawn as an ordered list, the steps in order, with dashed boxes for the questions", () => {
    const html = draw({ probe: MAC, probeState: "ready" });
    const list = html.slice(html.indexOf('<ol class="why-chart">'), html.indexOf("</ol>"));
    expect(list.match(/<li class="why-step">/g)!.length).toBe(7);
    expect(list.match(/class="step-dot">(\d)</g)!.map((m) => m.replace(/\D/g, ""))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(list.match(/why-box is-question/g)!.length).toBe(2);
    let last = -1;
    for (const t of whyChart("mac", MAC).map((s) => s.title)) {
      const i = list.indexOf(`>${t}</p>`);
      expect(i).toBeGreaterThan(last);
      last = i;
    }
  });
  it("sub-lines and answers, with mono labels", () => {
    const c = whyChart("mac", null);
    expect(c[0].sub).toBe("Once, the first time. The result is saved.");
    expect(c[1].sub).toBe("Your project and files don't change.");
    expect(c[2].sub).toBe("And tells you which ones are 10-bit.");
    expect(c[3].answers).toEqual([
      { label: "Yes", text: "Made as ProRes 422, the largest files." },
      { label: "No", text: "Go on to 5." },
    ]);
    expect(c[4].sub).toBe("Much smaller files. 10-bit files stay 10-bit.");
    expect(c[5].sub).toBe("The smallest setting that still looks like the original, for each of five kinds of file.");
    expect(c[6].sub).toBe("When the hardware can't make a file, software makes it without asking.");
    expect(c[6].answers).toEqual([
      { label: "Fast", text: "The graphics hardware makes it. This is the default." },
      { label: "Smaller, slower", text: "Software makes it, in its fastest mode." },
    ]);
    expect(whyChart("win", null)[6].answers[0].text).toBe("The graphics card makes it. This is the default.");
    expect(whyChart("win", null)[0].title).toBe("Test this computer");
    expect(draw()).toContain('<span class="why-answer-label">No</span>');
  });
  it("the chip on step 5 comes from the stored test; none when untested or not known", () => {
    expect(whyChart("mac", MAC)[4].chip).toBe("This computer: 10-bit plays smoothly");
    expect(whyChart("mac", MAC_NO_10BIT)[4].chip).toBe("This computer: 10-bit may stutter");
    expect(whyChart("win", NVENC_PC)[4].chip).toBe("This computer: most 10-bit plays smoothly");
    expect(whyChart("mac", null)[4].chip).toBeNull();
    expect(whyChart("mac", MAC_NO_PLAYBACK)[4].chip).toBeNull();
    expect(hevcChip("unknown", "mac")).toBeNull();
    expect(whyChart("mac", MAC).filter((s) => s.chip).length).toBe(1);
  });
});

describe("the words", () => {
  it("title, intro, How the panel keeps files small, the figures and What 10-bit means", () => {
    const t = whyText("mac");
    expect(t.title).toBe("Why test this computer?");
    expect(t.intro).toEqual([
      "Every computer has different video hardware. The test makes a few seconds of video and plays it back, to see what this computer makes fast and plays smoothly.",
      "It runs once and the result is saved. After the panel or the system is updated, it runs again by itself.",
    ]);
    expect(t.small[2]).toBe("One setting for every file would waste space. So each file is sorted into one of five kinds: 50 fps or faster, up to 1080p, up to 2.7K, 4K 8-bit, and 4K 10-bit. Each kind gets the smallest setting that kept its test clips looking like the original.");
    expect(t.small.join(" ")).not.toContain("Nine of the ten");
    expect(t.small.join(" ")).not.toContain("Color is checked");
    expect(t.figures).toEqual([{ label: "As shot", value: "610 MB" }, { label: "As ProRes 422", value: "7,222 MB" }, { label: "As the panel's HEVC", value: "174 MB" }]);
    expect(t.figuresCaption).toBe("Ten test clips, made by one computer's graphics hardware.");
    expect(t.tenBit).toBe("10-bit video holds many more shades of each color, so skies and gradients stay smooth. iPhones record it when HDR is on, and many cameras record it. The panel keeps 10-bit files 10-bit. Some computers can't play 10-bit HEVC smoothly; the test finds out, and the panel tells you.");
    expect(whyText("win").title).toBe("Why test this computer?");
    const html = draw();
    for (const label of ["How each file is made", "How the panel keeps files small", "What 10-bit means", "This computer"]) expect(html).toContain(`<p class="welcome-label">${label}</p>`);
  });
  it("no dashes as punctuation and no em or en dashes anywhere", () => {
    const all = JSON.stringify([whyText("mac"), whyChart("mac", MAC), whyThisMac(facts({ probe: MAC, probeState: "ready", probeCheckedAt: at(17, 20) }), "mac", now)]);
    expect(all).not.toMatch(/[–—]| - /);
  });
});

describe("This computer on the Why view", () => {
  it("tested: the three rows, when, and Test this computer again (secondary)", () => {
    const m = whyThisMac(facts({ probe: MAC, probeState: "ready", probeCheckedAt: at(17, 20) }), "mac", now);
    expect(m.rowsLabel).toBe("Plays smoothly?");
    expect(m.rows).toHaveLength(3);
    expect(m.line).toBe("Tested today at 5:20 pm.");
    expect(m.button).toBe("Test this computer again");
    expect(m.buttonPrimary).toBe(false);
    const html = draw({ probe: MAC, probeState: "ready", probeCheckedAt: at(17, 20) });
    expect(html).toContain('<button class="secondary-button">Test this computer again</button>');
    expect(html).not.toContain("primary-button");
  });
  it("untested: Not tested yet, and Test this computer is the one green button", () => {
    const m = whyThisMac(facts(), "mac", now);
    expect(m.line).toBe("Not tested yet.");
    expect(m.button).toBe("Test this computer");
    expect(m.buttonPrimary).toBe(true);
    expect(draw().match(/primary-button/g)!.length).toBe(1);
  });
  it("testing, failed, no FFmpeg and outside Premiere", () => {
    const t = whyThisMac(facts({ probeState: "checking", probeStartedAt: at(17, 20) }), "mac", now);
    expect(t.status).toBe("Testing this computer. Started at 5:20 pm, done in less than a minute.");
    expect([t.button, t.buttonDisabled]).toEqual(["Testing", true]);
    const f = whyThisMac(facts({ probeState: "failed", probeError: "it broke." }), "mac", now);
    expect(f.error).toBe("The test didn't finish: it broke. ProRes 422 works without it; HEVC needs it.");
    expect(f.button).toBe("Try again");
    expect(whyThisMac(facts({ probe: MAC, probeState: "failed", probeError: "x" }), "mac", now).error).toBe("The test didn't finish: x. The last good result is kept.");
    expect(whyThisMac(facts({ ffmpeg: null }), "mac", now)).toMatchObject({ line: "FFmpeg isn't installed, so the test can't run. The panel needs it to make new files.", button: null });
    expect(whyThisMac(facts({ hasNode: false }), "mac", now)).toMatchObject({ line: "The test runs inside Premiere.", button: null });
  });
});

describe("the GitHub line", () => {
  it("is shown with the public page's address, hidden when the address is empty", () => {
    expect(WHY_PAGE_URL).toBe("https://github.com/Greenysmac/vfr-fixer/blob/main/docs/how-files-are-made.md");
    expect(draw({}, "mac", WHY_PAGE_URL)).toContain(`<button class="link-button">${WHY_GITHUB_LINE}</button>`);
    expect(draw()).not.toContain(WHY_GITHUB_LINE);
    expect(draw({}, "mac", "https://example.com/page")).toContain(`<button class="link-button">${WHY_GITHUB_LINE}</button>`);
    expect(WHY_GITHUB_LINE).toBe("More, with a table of which hardware plays which formats, on GitHub.");
  });
  it("shows the line when no pageUrl prop is given, and the button opens WHY_PAGE_URL", () => {
    const html = renderToStaticMarkup(<WhyTest place="mac" chart={whyChart("mac", null)} thisMac={whyThisMac(facts(), "mac", now)} onTest={() => {}} onBack={() => {}} />);
    expect(html).toContain(WHY_GITHUB_LINE);
    const opened: string[] = [];
    openLink(WHY_PAGE_URL, { cep: { util: { openURLInDefaultBrowser: (u: string) => opened.push(u) } } });
    expect(opened).toEqual([WHY_PAGE_URL]);
  });
});

describe("opening the view and Back", () => {
  it("Back returns to the caller at the scroll it had", () => {
    for (const from of ["welcome", "prefs", "flow"] as const) {
      const open = openWhy(from, 640);
      expect(open).toEqual({ open: true, from, scrollY: 640 });
      expect(backFromWhy(open)).toEqual({ nav: WHY_CLOSED, to: from, scrollY: 640 });
    }
  });
  it("the Back button calls onBack", () => {
    const onBack = vi.fn();
    const tree = WhyTestView({ place: "mac", chart: whyChart("mac", null), thisMac: whyThisMac(facts(), "mac", now), onBack });
    const found: any[] = [];
    const walk = (n: any) => { if (!n || typeof n !== "object") return; if (Array.isArray(n)) return n.forEach(walk); if (n.type === "button" && n.props.children === "Back") found.push(n); walk(n.props && n.props.children); };
    walk(tree);
    expect(found.length).toBe(1);
    found[0].props.onClick();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  const machine = (probe = MAC): Machine => ({ req: (() => ({})) as any, ffmpeg: "/x/ffmpeg", probe, probeError: null, ffmpegInfo: null, probeState: "ready", recheck: () => {} });
  const base: FlowProps = {
    isCepMode: true, engineReady: true, engineError: null, projects: [{ id: "0", name: "Test.prproj", path: "/p/Test.prproj" }], projectsError: null,
    selectedProjectIds: ["0"], onProjectsChange: () => {}, onRefreshProjects: () => {}, scanning: false, progress: null, summary: null, unreadable: [],
    scanError: null, onScan: () => {}, results: [], onToggleSelect: () => {}, onSetAll: () => {}, choice: { field: "comment", label: false, labelIndex: 7, searchBin: true },
    tagging: false, tagProgress: null, onTag: () => {}, tagOutcome: null, undoBatch: null, onUndo: () => {}, machine: machine(),
  };
  const hiddenBody = (html: string) => html.slice(html.indexOf('<div class="app-body" hidden="">'));
  it("over the flow, Settings or the welcome: the caller stays mounted, hidden, under the view", () => {
    const flow = renderToStaticMarkup(<Flow {...base} initialWhyOpen />);
    expect(flow).toContain('class="welcome why"');
    expect(hiddenBody(flow)).toContain('class="projrow"');
    expect(flow.indexOf('class="welcome why"')).toBeLessThan(flow.indexOf('class="app-body"'));
    // 0.70: Settings and the first-run screen take the places of Preferences and the welcome.
    const prefs = renderToStaticMarkup(<Flow {...base} initialScreen="settings" settings={{ ...DEFAULT_SETTINGS, setupDone: true }} initialWhyOpen />);
    expect(hiddenBody(prefs)).toContain('class="single settings"');
    const welcome = renderToStaticMarkup(<Flow {...base} settings={{ ...DEFAULT_SETTINGS }} initialScreen="test" initialWhyOpen />);
    expect(hiddenBody(welcome)).toContain("Let&#x27;s test this computer");
    // Nothing under the view can be reached while it shows.
    expect(flow.indexOf('aria-label="How it works"')).toBeGreaterThan(flow.indexOf('class="app-body" hidden=""'));
  });
  it("closed: no view, and the body isn't hidden", () => {
    const html = renderToStaticMarkup(<Flow {...base} />);
    expect(html).not.toContain('class="welcome why"');
    expect(html).toContain('<div class="app-body">');
  });
});

describe("the link opens the view from every place it sits", () => {
  it("How it works (later visits) ends with Why test this computer?", () => {
    const onWhyTest = vi.fn();
    const html = renderToStaticMarkup(<Welcome projectName={null} firstRun={false} test={welcomeTestView(facts(), "mac")} onWhyTest={onWhyTest} onUseRecommended={() => {}} onChooseSettings={() => {}} onBack={() => {}} />);
    expect(html).toContain('<button class="link-button">Why test this computer?</button>');
    expect(html.indexOf("Why test this computer?")).toBeGreaterThan(html.indexOf("jgreenbergconsulting.com"));
    expect(html.indexOf("Why test this computer?")).toBeLessThan(html.indexOf(">Back</button>"));
  });
});

describe("focus: the view opens at its title, Back returns to the link that opened it", () => {
  const el = (text = "", connected = true): Focusable & { focused: number } => {
    const e = { focused: 0, textContent: text, isConnected: connected, focus() { e.focused++; } };
    return e;
  };
  const doc = (active: unknown, buttons: Focusable[] = []): FocusDoc => {
    const body = {};
    return { activeElement: active === "body" ? body : active, body, querySelectorAll: (sel: string) => (sel === ".app-body button" ? buttons : []) };
  };
  it("the title is focusable from code (tabindex -1) and takes focus when the view opens", () => {
    const html = renderToStaticMarkup(<WhyTest place="mac" chart={whyChart("mac", null)} thisMac={whyThisMac(facts(), "mac", now)} onBack={() => {}} pageUrl="" />);
    expect(html).toContain('<h2 class="visually-hidden" tabindex="-1">Why test this computer?</h2>');
    // Back sits at the top, in the header row with the view's name.
    expect(html.indexOf(">Back</button>")).toBeLessThan(html.indexOf("visually-hidden"));
    expect(html).toContain('<span class="name">Why test this computer?</span>');
    const title = el();
    focusWhyTitle(title);
    expect(title.focused).toBe(1);
    expect(() => focusWhyTitle(null)).not.toThrow();
  });
  it("remembers the control that had focus when Why test this computer? was pressed, not the page body", () => {
    const link = el("Why test this computer?");
    expect(whyOpener(doc(link))).toBe(link);
    expect(whyOpener(doc("body"))).toBeNull();
    expect(whyOpener(doc(null))).toBeNull();
    expect(whyOpener(null)).toBeNull();
  });
  it("Back focuses the control that opened the view", () => {
    const link = el("Why test this computer?");
    const other = el("Why test this computer?");
    expect(focusAfterWhy(link, doc("body", [other]), "Why test this computer?")).toBe(link);
    expect([link.focused, other.focused]).toEqual([1, 0]);
  });
  it("when that control is gone or nothing had focus, Back focuses the Why test link in the body", () => {
    const gone = el("Why test this computer?", false);
    const save = el("Save");
    const link = el("Why test this computer?");
    expect(focusAfterWhy(gone, doc("body", [save, link]), "Why test this computer?")).toBe(link);
    expect(focusAfterWhy(null, doc("body", [save, link]), "Why test this computer?")).toBe(link);
    expect([gone.focused, save.focused, link.focused]).toEqual([0, 0, 2]);
    expect(focusAfterWhy(null, doc("body", [save]), "Why test this computer?")).toBeNull();
  });
});
