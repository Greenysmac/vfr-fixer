/**
 * The parts every 0.70 screen shares: the header with the name, How it works and Settings,
 * the footer, the three steps, the frame-timing strip, and the action bar pinned to the bottom while the main button
 * is scrolled away. Plus the two hooks the panel needs once: the width class and Premiere's panel color.
 */
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { openLink, SITE_URL } from "./About";
import { chipTitle } from "./update-check";
import { ISSUES_URL, REPO_URL } from "./first-run";
import { TIP_URL, TIP_LINES } from "./tip";
import { stripTicks, widthClass, panelWidth, groundFromSkin, fontsFromSkin } from "./screens";
import type { WidthClass } from "./screens";

export function IconHelp() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.5" />
      <path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" strokeLinecap="round" />
      <circle cx="8" cy="11.6" r=".5" fill="currentColor" stroke="none" />
    </svg>
  );
}
/** Settings: a six-tooth gear with a round hole, the same size and stroke as the help icon. */
export function IconGear() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M6.5 3.55L6.95 1.38L9.05 1.38L9.5 3.55A4.7 4.7 0 0 1 11.11 4.47L13.21 3.78L14.26 5.6L12.61 7.07A4.7 4.7 0 0 1 12.61 8.93L14.26 10.4L13.21 12.22L11.11 11.53A4.7 4.7 0 0 1 9.5 12.45L9.05 14.62L6.95 14.62L6.5 12.45A4.7 4.7 0 0 1 4.89 11.53L2.79 12.22L1.74 10.4L3.39 8.93A4.7 4.7 0 0 1 3.39 7.07L1.74 5.6L2.79 3.78L4.89 4.47A4.7 4.7 0 0 1 6.5 3.55Z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  );
}
export function IconCheck({ size }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function IconBack() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" focusable="false">
      <path d="M10 3.5L5.5 8l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function IconChevron() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" focusable="false">
      <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The update chip's release, or null for no chip. Flow provides it, already null while anything runs, during the
 * test, when the check is off or when nothing newer is out (update-check.ts), so every screen's header shows it.
 */
export const UpdateChipContext = createContext<{ version: string; url: string } | null>(null);

/** "Update 0.72": opens that release's page on GitHub in the browser. Left of How it works. */
export function UpdateChip({ version, url }: { version: string; url: string }) {
  const t = chipTitle(version);
  return <button type="button" className="update-chip" title={t} aria-label={t} onClick={() => openLink(url)}>Update {version}</button>;
}

/**
 * The header. `title` replaces the name with Back and a screen's own name (Settings, How it works). `noName` leaves the
 * name out (the first screen has the big title under it). `lit` marks the icon of the screen shown. The update chip, when
 * there is one (UpdateChipContext), sits left of the icons.
 */
export function Header({ noName, title, onBack, onHelp, onSettings, lit, locked }: {
  noName?: boolean;
  title?: string;
  onBack?: () => void;
  onHelp?: () => void;
  onSettings?: () => void;
  lit?: "help" | "settings";
  /** Something runs: neither icon opens another screen. */
  locked?: boolean;
}) {
  const update = useContext(UpdateChipContext);
  return (
    <header className="head">
      {title ? (
        <>
          {onBack && <button type="button" className="lnk back" onClick={onBack}><IconBack />Back</button>}
          <span className="name">{title}</span>
        </>
      ) : !noName ? <span className="name">VFR Fixer</span> : null}
      <span className="icons">
        {update && !locked ? <UpdateChip version={update.version} url={update.url} /> : null}
        {onHelp !== undefined || lit === "help" ? (
          <button type="button" className={`icon-btn${lit === "help" ? " lit" : ""}`} aria-label="How it works" title="How it works" aria-pressed={lit === "help" || undefined} disabled={locked || !onHelp} onClick={onHelp}><IconHelp /></button>
        ) : null}
        {onSettings !== undefined || lit === "settings" ? (
          <button type="button" className={`icon-btn${lit === "settings" ? " lit" : ""}`} aria-label="Settings" title="Settings" aria-pressed={lit === "settings" || undefined} disabled={locked || !onSettings} onClick={onSettings}><IconGear /></button>
        ) : null}
      </span>
    </header>
  );
}

/**
 * The footer. `big` (the first run and the test): the GitHub address written out. Otherwise "Report a problem".
 * "Tip Jeff" shows whenever the tip link is set. Every link opens in the default browser.
 */
export function Footer({ big, tipUrl = TIP_URL }: { big?: boolean; tipUrl?: string }) {
  return (
    <footer className={big ? "foot big" : "foot"}>
      VFR Fixer by <button type="button" className="lnk who" onClick={() => openLink(SITE_URL)}>Jeff Greenberg</button>. Free to use.{" "}
      {big ? (
        <>Problems? Tell me on GitHub: <button type="button" className="lnk" onClick={() => openLink(ISSUES_URL)}>{REPO_URL.replace(/^https:\/\//, "")}</button></>
      ) : (
        <button type="button" className="lnk" onClick={() => openLink(ISSUES_URL)}>Report a problem</button>
      )}
      {tipUrl && <><span className="foot-sep" aria-hidden="true">{" · "}</span><button type="button" className="lnk" onClick={() => openLink(tipUrl)}>{TIP_LINES.footer}</button></>}
    </footer>
  );
}

/** Scan, Fix, Done; `at` is the current one; the ones before it are ticked. */
export function StepsBar({ at }: { at: 0 | 1 | 2 }) {
  const names = ["Scan", "Fix", "Done"];
  return (
    <ol className="steps" aria-label="Steps">
      {names.map((n, i) => (
        <li key={n} className={i < at ? "ok" : i === at ? "on" : ""} aria-current={i === at ? "step" : undefined}>
          <span className="num" aria-hidden="true">{i < at ? <IconCheck /> : i + 1}</span>
          <span className="visually-hidden">{i < at ? "Done: " : i === at ? "Now: " : ""}</span>{n}
        </li>
      ))}
    </ol>
  );
}

export const STEADY_COLOR = "#4CC38A";
export const DRIFT_COLOR = "#F0A040";
export const OFF_COLOR = "#777777";

/** The frame-timing strip: even ticks for steady video, uneven ticks for video whose timing wanders. A drawing only. */
export function Strip({ seed, steady, color, w = 46, h = 16, n = 11 }: { seed: number; steady: boolean; color: string; w?: number; h?: number; n?: number }) {
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true" focusable="false">
      <g stroke={color} strokeWidth="1.6" strokeLinecap="round">
        {stripTicks(seed, steady, w, n).map((x, i) => <line key={i} x1={x} y1={2} x2={x} y2={h - 2} />)}
      </g>
    </svg>
  );
}

/**
 * The bar pinned to the bottom of the panel while `target` (the screen's main button) is scrolled out of view. Not on
 * wide panels, where the card stays in view beside the list.
 */
export function PinBar({ target, what, children, wide }: { target: React.RefObject<HTMLElement>; what: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = target.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      setShow(!e.isIntersecting && e.boundingClientRect.height > 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [target]);
  if (!show || wide) return null;
  return (
    <>
      <div className="pinbar-space" aria-hidden="true" />
      <div className="pinbar">
        <span className="what">{what}</span>
        {children}
      </div>
    </>
  );
}

/** The panel's width class, from a ResizeObserver on the panel's root (CEP's Chromium 88 has no container queries). */
export function useWidthClass(ref: React.RefObject<HTMLElement>): WidthClass {
  const [cls, setCls] = useState<WidthClass>(() => widthClass(typeof window !== "undefined" && window.innerWidth ? window.innerWidth : 735));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The outer width (screens.ts panelWidth), never the observer's contentRect, which leaves out the root's padding.
    const set = () => { const w = panelWidth(document, el, window); if (w > 0) setCls(widthClass(w)); };
    set();
    if (typeof (window as any).ResizeObserver === "undefined") {
      window.addEventListener("resize", set);
      return () => window.removeEventListener("resize", set);
    }
    const ro = new (window as any).ResizeObserver(() => set());
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return cls;
}

const THEME_EVENT = "com.adobe.csxs.events.ThemeColorChanged";

/** Premiere's appSkinInfo, or null outside Premiere. */
function skinInfo(): any {
  try {
    const cep = (window as any).__adobe_cep__;
    if (!cep || typeof cep.getHostEnvironment !== "function") return null;
    const env = JSON.parse(cep.getHostEnvironment());
    return env && env.appSkinInfo ? env.appSkinInfo : null;
  } catch {
    return null;
  }
}

/** The ground color and font from Premiere's panel skin, at load and on its theme change event. */
export function useSkin(): void {
  useEffect(() => {
    const apply = () => {
      const skin = skinInfo();
      const root = document.documentElement;
      root.style.setProperty("--ground", groundFromSkin(skin));
      root.style.setProperty("--sans", fontsFromSkin(skin));
    };
    apply();
    const cep = (window as any).__adobe_cep__;
    if (cep && typeof cep.addEventListener === "function") {
      try { cep.addEventListener(THEME_EVENT, apply); } catch { /* the ground stays as it was */ }
      return () => { try { cep.removeEventListener && cep.removeEventListener(THEME_EVENT, apply); } catch { /* nothing to undo */ } };
    }
    return undefined;
  }, []);
}

/** Runs `fn` when `key` changes, after the first render. */
export function useOnChange(key: string, fn: () => void): void {
  const last = useRef(key);
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    fn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
