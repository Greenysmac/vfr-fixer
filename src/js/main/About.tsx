/**
 * The line back to Jeff and the site (0.5.8), last on every screen: his
 * name with the site's green bar, and that the panel is free to use.
 * The panel is GPL v3; while the repo is private there is no source or
 * updates link. Links open in the default browser, never inside the panel.
 */
import React from "react";
import { TIP_URL, TIP_LINES } from "./tip";

export const SITE_URL = "https://jgreenbergconsulting.com/";

/**
 * Open a web page in the user's default browser. Inside Premiere that is
 * CEP's cep.util.openURLInDefaultBrowser (what CSInterface's
 * openURLInDefaultBrowser calls); outside it, a new browser tab. The panel
 * itself never navigates away.
 */
export function openLink(url: string, w: any = typeof window !== "undefined" ? window : undefined): void {
  if (!w) return;
  try {
    if (w.cep && w.cep.util && typeof w.cep.util.openURLInDefaultBrowser === "function") {
      w.cep.util.openURLInDefaultBrowser(url);
      return;
    }
    if (typeof w.CSInterface === "function") {
      const cs = new w.CSInterface();
      if (typeof cs.openURLInDefaultBrowser === "function") {
        cs.openURLInDefaultBrowser(url);
        return;
      }
    }
  } catch (_) { /* fall through to a plain new window */ }
  if (typeof w.open === "function") w.open(url, "_blank", "noopener");
}

/** The footer. "Tip Jeff" shows whenever the tip link is set, before and after a thank-you code. */
export default function About({ tipUrl = TIP_URL }: { tipUrl?: string } = {}) {
  return (
    <footer className="about">
      <span className="about-mark">
        <i aria-hidden="true"></i>
        <button className="link-button" onClick={() => openLink(SITE_URL)}>Jeff Greenberg</button>
      </span>
      {tipUrl && <button className="link-button" onClick={() => openLink(tipUrl)}>{TIP_LINES.footer}</button>}
      <span>Free to use</span>
    </footer>
  );
}
