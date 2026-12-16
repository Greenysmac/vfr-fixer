import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TipCard from "./TipCard";
import About from "./About";
import {
  TIP_URL, TIP_WHY, TIP_CODE, TIP_FREE_URL, TIP_OFF_KEY, showTipCard, tipReducer, submitTipCode, tipCodeMatches, tipLinkText, tipTurnedOff, turnTipOff,
} from "./tip";
import { qrMatrix, qrPenalty, qrPath, QR_MAX_VERSION } from "../lib/qr";

const mem = () => {
  const m: Record<string, string> = {};
  return { m, getItem: (k: string) => (k in m ? m[k] : null), setItem: (k: string, v: string) => { m[k] = v; } };
};
const URL = "https://jgreenbergconsulting.com/tip";
const draw = (over: Partial<React.ComponentProps<typeof TipCard>> = {}) => renderToStaticMarkup(
  <TipCard url={URL} why="" code="THANKS1" freeUrl="" onNotNow={() => {}} onTurnOff={() => {}} {...over} />
);

describe("the tip constants (H14)", () => {
  it("the link is Ko-fi and the rest is empty, so only the footer link shows, not the card", () => {
    expect(TIP_URL).toBe("https://ko-fi.com/greenysmac");
    expect([TIP_WHY, TIP_CODE, TIP_FREE_URL]).toEqual(["", "", ""]);
    expect(showTipCard({ url: TIP_URL, code: TIP_CODE, turnedOff: false, notNow: false, converted: 3, isError: false })).toBe(false);
  });
});

describe("when the tip card shows", () => {
  const base = { url: URL, code: "THANKS1", turnedOff: false, notNow: false, converted: 2, isError: false };
  it("after a finished conform that converted a file, while the link is set", () => {
    expect(showTipCard(base)).toBe(true);
    expect(showTipCard({ ...base, url: "" })).toBe(false);
    expect(showTipCard({ ...base, code: "" })).toBe(false);
    expect(showTipCard({ ...base, converted: 0 })).toBe(false);
    expect(showTipCard({ ...base, isError: true })).toBe(false);
  });
  it("Not now hides it for this run only: the next finished conform shows it again", () => {
    let s = tipReducer({ notNow: false, off: false }, "not-now");
    expect(showTipCard({ ...base, notNow: s.notNow, turnedOff: s.off })).toBe(false);
    s = tipReducer(s, "finished");
    expect(showTipCard({ ...base, notNow: s.notNow, turnedOff: s.off })).toBe(true);
  });
  it("a good code hides it for good, kept on this machine", () => {
    let s = tipReducer({ notNow: false, off: false }, "code-ok");
    s = tipReducer(s, "finished");
    expect(showTipCard({ ...base, notNow: s.notNow, turnedOff: s.off })).toBe(false);
    const st = mem();
    expect(tipTurnedOff(st)).toBe(false);
    turnTipOff(st);
    expect(st.m[TIP_OFF_KEY]).toBe("1");
    expect(tipTurnedOff(st)).toBe(true);
  });
});

describe("the thank-you code", () => {
  it("matches the set code, ignoring case and spaces; a wrong one says so; empty does nothing", () => {
    expect(submitTipCode(" thanks1 ", "THANKS1")).toBe("ok");
    expect(submitTipCode("nope", "THANKS1")).toBe("wrong");
    expect(submitTipCode("  ", "THANKS1")).toBe("empty");
    expect(tipCodeMatches("anything", "")).toBe(false);
  });
  it("a wrong code shows the line under the field, tied to it", () => {
    const html = draw({ initial: { entered: "nope", wrong: true } });
    expect(html).toContain('<p class="aside is-error" id="tip-code-wrong">That code didn&#x27;t work. It&#x27;s in Ko-fi&#x27;s thank-you message after a tip.</p>');
    expect(html).toContain('aria-describedby="tip-code-wrong"');
  });
  it("a good code replaces the card with the thanks", () => {
    expect(draw({ initial: { accepted: true } })).toBe('<p class="outcome" role="status">Thanks. This card won&#x27;t show again. Tip Jeff stays at the bottom of the panel.</p>');
  });
});

describe("the card", () => {
  it("has the label, the QR code, the link without https://, the can't-afford link, the code box and Not now", () => {
    const html = draw();
    expect(html).toMatch(/^<div class="card tip"><p class="card-label">Tip the creator<\/p>/);
    expect(html).toContain('<svg class="tip-qr" role="img" aria-label="QR code for the tip page"');
    expect(html).toContain('<button class="link-button" aria-label="jgreenbergconsulting.com/tip: opens the tip page">jgreenbergconsulting.com/tip</button>');
    expect(html).toContain("Scan with your phone, or open the link.");
    expect(html).toContain("Can&#x27;t afford it? Skip it, the panel stays free.");
    expect(html).toContain('<label for="tip-code">Thank-you code</label>');
    expect(html).toContain('<button class="link-button" aria-label="Can&#x27;t afford it? Skip it, the panel stays free: hides this card">');
    expect(html).toContain('<button class="secondary-button" aria-label="Turn off this card with the thank-you code" disabled="">Turn off this card</button>');
    expect(html).toContain('<button class="link-button" aria-label="Not now: hides this card until the next fix">Not now</button>');
    // Every button on the card has a name of its own.
    expect(html.match(/<button(?![^>]*aria-label=)/g)).toBeNull();
    expect(html).not.toContain("primary-button");
  });
  it("shows the author's why only when it is written, and the free-code link when there is a page", () => {
    expect(draw()).not.toContain('class="card-value"');
    const html = draw({ why: "It keeps the panel free.", freeUrl: "https://jgreenbergconsulting.com/free" });
    expect(html).toContain('<p class="card-value">It keeps the panel free.</p>');
    expect(html).toContain("Can&#x27;t afford it? Get a free code");
    expect(html).toContain('aria-label="Can&#x27;t afford it? Get a free code: opens the free code page"');
  });
  it("the link text drops the scheme", () => {
    expect(tipLinkText("https://a.com/tip")).toBe("a.com/tip");
    expect(tipLinkText("http://a.com/tip")).toBe("a.com/tip");
  });
});

describe("Tip Jeff in the About footer", () => {
  it("shows when the link is set and opens it", () => {
    const html = renderToStaticMarkup(<About tipUrl={URL} />);
    expect(html).toContain('<button class="link-button">Tip Jeff</button><span>Free to use</span>');
    const opened: string[] = [];
    const w: any = { cep: { util: { openURLInDefaultBrowser: (u: string) => opened.push(u) } }, open: vi.fn() };
    const prev = (globalThis as any).window;
    (globalThis as any).window = w;
    try {
      const tree: any = About({ tipUrl: URL });
      const find = (n: any): any[] => (n == null || typeof n !== "object" ? [] : Array.isArray(n) ? n.flatMap(find) : [n, ...find(n.props && n.props.children)]);
      find(tree).filter((n) => n.type === "button" && n.props.children === "Tip Jeff").forEach((b) => b.props.onClick());
    } finally {
      (globalThis as any).window = prev;
    }
    expect(opened).toEqual([URL]);
  });
});

describe("the QR code maker", () => {
  it("makes a version 3 code (29 modules) for the tip link, with the three finder patterns", () => {
    const m = qrMatrix(URL)!;
    expect(m).toHaveLength(29);
    const finder = (x0: number, y0: number) => [0, 1, 2, 3, 4, 5, 6].every((i) => m[y0][x0 + i] && m[y0 + 6][x0 + i] && m[y0 + i][x0] && m[y0 + i][x0 + 6]) && m[y0 + 3][x0 + 3];
    expect(finder(0, 0) && finder(22, 0) && finder(0, 22)).toBe(true);
    expect(m[29 - 8][8]).toBe(true); // the dark module
  });
  it("is the same every time, picks a low-penalty mask, and refuses text past version 10", () => {
    expect(qrMatrix(URL)).toEqual(qrMatrix(URL));
    expect(qrMatrix("A")!).toHaveLength(21);
    expect(qrPenalty(qrMatrix(URL)!)).toBeLessThan(1000);
    expect(qrMatrix("x".repeat(400))).toBeNull();
    expect(QR_MAX_VERSION).toBe(10);
  });
  it("draws one unit square per dark module", () => {
    expect(qrPath([[true, false], [false, true]])).toBe("M0 0h1v1h-1zM1 1h1v1h-1z");
  });
});
