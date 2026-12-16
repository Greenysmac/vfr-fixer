/**
 * The tip card and the "Tip Jeff" footer link. Everything Jeff sets is here, all empty for now: while TIP_URL
 * is empty neither the card nor the footer link is drawn at all.
 */

/** The tip page. Empty: no card and no footer link. */
export const TIP_URL = "https://ko-fi.com/greenysmac";
/** Jeff's own one or two sentences on why a tip helps. Empty: nothing is shown in that spot. */
export const TIP_WHY = "";
/** The thank-you code from the page after a tip. Empty: no code is accepted. */
export const TIP_CODE = "";
/** The page that gives a free code to someone who can't afford a tip. Empty: the link only hides the card, like Not now. */
export const TIP_FREE_URL = "";

export const TIP_OFF_KEY = "premiere-vfr-scanner:tip-off";

type Store = Pick<Storage, "getItem" | "setItem">;

function store(): Store | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

/** True once a good thank-you code was entered on this machine. */
export function tipTurnedOff(s: Store | null = store()): boolean {
  try { return !!s && s.getItem(TIP_OFF_KEY) === "1"; } catch { return false; }
}

export function turnTipOff(s: Store | null = store()): void {
  try { if (s) s.setItem(TIP_OFF_KEY, "1"); } catch { /* the card shows again next time */ }
}

/** The card shows after a finished conform that converted a file, while there is a link and a set code, no good code yet, and no Not now. */
export function showTipCard(t: { url: string; code: string; turnedOff: boolean; notNow: boolean; converted: number; isError: boolean }): boolean {
  return !!t.url && !!t.code && !t.turnedOff && !t.notNow && t.converted > 0 && !t.isError;
}

/** What the card's state does on each event: a new finished conform clears Not now; a good code turns it off for good. */
export interface TipState { notNow: boolean; off: boolean }
export type TipEvent = "finished" | "not-now" | "code-ok";
export function tipReducer(s: TipState, e: TipEvent): TipState {
  if (e === "finished") return { ...s, notNow: false };
  if (e === "not-now") return { ...s, notNow: true };
  return { ...s, off: true };
}

/** What pressing "Turn off this card" does with what was typed: nothing when empty, else accepted or wrong. */
export function submitTipCode(entered: string, code: string): "empty" | "ok" | "wrong" {
  if (!entered.trim()) return "empty";
  return tipCodeMatches(entered, code) ? "ok" : "wrong";
}

/** A code matches when it is the set code, ignoring case and spaces around it. No set code matches nothing. */
export function tipCodeMatches(entered: string, code: string): boolean {
  const a = entered.trim().toLowerCase();
  return !!code && a.length > 0 && a === code.trim().toLowerCase();
}

/** The link's text: the URL itself without https:// (or http://). */
export function tipLinkText(url: string): string {
  return url.replace(/^https?:\/\//i, "");
}

export const TIP_LINES = {
  label: "Tip the creator",
  scan: "Scan with your phone, or open the link.",
  free: "Can't afford it? Get a free code",
  freeNone: "Can't afford it? Skip it, the panel stays free.",
  codeLabel: "Thank-you code",
  turnOff: "Turn off this card",
  thanks: "Thanks. This card won't show again. Tip Jeff stays at the bottom of the panel.",
  wrong: "That code didn't work. It's in Ko-fi's thank-you message after a tip.",
  notNow: "Not now",
  qrAlt: "QR code for the tip page",
  footer: "Tip Jeff",
  /** Each button's accessible name: its visible words first, then what it does. */
  aria: {
    link: (shown: string) => `${shown}: opens the tip page`,
    free: "Can't afford it? Get a free code: opens the free code page",
    freeNone: "Can't afford it? Skip it, the panel stays free: hides this card",
    turnOff: "Turn off this card with the thank-you code",
    notNow: "Not now: hides this card until the next fix",
  },
};
