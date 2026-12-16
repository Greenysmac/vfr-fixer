import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import About, { openLink, SITE_URL } from "./About";
import Welcome from "./Welcome";

/** The buttons in an element tree, by their text. */
function buttons(node: any, out: Array<{ text: string; props: any }> = []): Array<{ text: string; props: any }> {
  if (node == null || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((n) => buttons(n, out)); return out; }
  if (node.type === "button") {
    const kids = ([] as any[]).concat(node.props.children);
    out.push({ text: kids.filter((k) => typeof k === "string").join(""), props: node.props });
  }
  if (node.props) buttons(node.props.children, out);
  return out;
}

describe("the About footer", () => {
  it("names Jeff Greenberg with the green bar and says the panel is free to use, with no source link", () => {
    const html = renderToStaticMarkup(<About />);
    expect(html).toMatch(/^<footer class="about">/);
    expect(html).toContain('<span class="about-mark"><i aria-hidden="true"></i><button class="link-button">Jeff Greenberg</button></span>');
    expect(html).toContain("<span>Free to use</span>");
    // No source link until the repo is public.
    expect(html).not.toMatch(/Source and updates|Updates/);
  });
  it("each link opens its page in the default browser", () => {
    const opened: string[] = [];
    const w: any = { cep: { util: { openURLInDefaultBrowser: (u: string) => opened.push(u) } }, open: vi.fn() };
    const prev = (globalThis as any).window;
    (globalThis as any).window = w;
    try {
      const tree = About({ tipUrl: "" });
      buttons(tree).forEach((b) => b.props.onClick());
    } finally {
      (globalThis as any).window = prev;
    }
    expect(opened).toEqual([SITE_URL]);
    expect(w.open).not.toHaveBeenCalled();
    expect(SITE_URL).toBe("https://jgreenbergconsulting.com/");
  });
});

describe("openLink", () => {
  it("uses CEP when it is there", () => {
    const util = { openURLInDefaultBrowser: vi.fn() };
    const w = { cep: { util }, open: vi.fn() };
    openLink(SITE_URL, w);
    expect(util.openURLInDefaultBrowser).toHaveBeenCalledWith(SITE_URL);
    expect(w.open).not.toHaveBeenCalled();
  });
  it("falls back to CSInterface, then to a new window outside Premiere", () => {
    const cs = vi.fn();
    function CSInterface(this: any) { this.openURLInDefaultBrowser = cs; }
    const w1 = { CSInterface, open: vi.fn() };
    openLink(SITE_URL, w1);
    expect(cs).toHaveBeenCalledWith(SITE_URL);
    expect(w1.open).not.toHaveBeenCalled();

    const w2 = { open: vi.fn() };
    openLink(SITE_URL, w2);
    expect(w2.open).toHaveBeenCalledWith(SITE_URL, "_blank", "noopener");
  });
  it("a CEP call that throws still opens the page", () => {
    const w = { cep: { util: { openURLInDefaultBrowser: () => { throw new Error("no"); } } }, open: vi.fn() };
    openLink(SITE_URL, w);
    expect(w.open).toHaveBeenCalledWith(SITE_URL, "_blank", "noopener");
  });
});

describe("How it works names who made it", () => {
  const draw = (firstRun: boolean) => renderToStaticMarkup(
    <Welcome projectName="Interview" firstRun={firstRun} onUseRecommended={() => {}} onChooseSettings={() => {}} onBack={() => {}} />
  );
  it("ends with the line and the site link, after setup", () => {
    const html = draw(false);
    expect(html).toContain("Made by Jeff Greenberg. I help make smart people smarter. <button class=\"link-button\">jgreenbergconsulting.com</button>");
    expect(html.indexOf("Made by Jeff Greenberg")).toBeLessThan(html.indexOf(">Back<"));
  });
  it("the first-run welcome leaves it to the footer", () => {
    expect(draw(true)).not.toContain("Made by Jeff Greenberg");
  });
});

