/**
 * The update notice (0.71). Once a day, after the panel's first render, it asks GitHub for the latest release of
 * VFR Fixer. When that release is newer than the one installed, the header shows "Update 0.72", which opens the
 * release's own page in the browser. The panel downloads and installs nothing, and sends nothing but that one request.
 *
 * The last answer (tag, page, time) and the last failed try are kept in localStorage, so the chip shows on every open
 * that day. A failed check (offline, rate limited, a draft, a tag that isn't a version, any error, no answer in 5 s)
 * shows nothing and doesn't use up the day: the next open tries again. Settings can turn the check off.
 */
import { useEffect, useState } from "react";
import { nodeRequire } from "../lib/ffmpeg";
import { versionParts, compareVersions, shownVersion } from "../../shared/version.mjs";

export const RELEASES_API = "https://api.github.com/repos/Greenysmac/vfr-fixer/releases/latest";
export const UPDATE_KEY = "premiere-vfr-scanner:update-check";
export const CHECK_TIMEOUT_MS = 5000;
/** Settings' checkbox, on by default. */
export const UPDATE_CHECK_LABEL = "Check GitHub for a new version once a day";

/** What is kept between opens. */
export interface UpdateRecord {
  /** The latest release's tag, as GitHub gave it (v0.72), from the last check that worked. */
  tag?: string;
  /** That release's own page (html_url). */
  url?: string;
  /** When that check worked (ms). */
  checkedAt?: number;
  /** When the last check failed (ms). */
  failedAt?: number;
}

/** A release tag as the panel shows a version (v0.72 and 0.72.0 are 0.72); null when it isn't a version. */
export function releaseVersion(tag: unknown): string | null {
  if (typeof tag !== "string") return null;
  const v = tag.trim().replace(/^v/i, "");
  return versionParts(v) ? shownVersion(v) : null;
}

/** True when the tag is a newer version than the installed one, false when it isn't, null when the tag isn't a version. */
export function isNewer(tag: unknown, installed: string): boolean | null {
  const v = releaseVersion(tag);
  if (v === null || !versionParts(installed)) return null;
  return compareVersions(v, installed) > 0;
}

/** The local calendar day of a time, so "once a day" turns over at midnight here. */
export function dayOf(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** A check is due unless one already worked today. A failed one doesn't count. */
export function checkDue(rec: UpdateRecord, now: number, enabled = true): boolean {
  if (!enabled) return false;
  return !(rec.checkedAt && dayOf(rec.checkedAt) === dayOf(now));
}

/** Asks one URL and gives back the status and body. Rejects on any network error. */
export type Fetcher = (url: string) => Promise<{ status: number; body: string }>;

export type CheckResult = { ok: true; tag: string; url: string } | { ok: false; why: string };

/** Rejects after `ms` when `p` hasn't settled. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** One check: the release, its tag and its page, or why it failed. Never throws. */
export async function checkLatest(fetcher: Fetcher, timeoutMs = CHECK_TIMEOUT_MS): Promise<CheckResult> {
  let res: { status: number; body: string };
  try {
    res = await withTimeout(fetcher(RELEASES_API), timeoutMs);
  } catch (e) {
    return { ok: false, why: e instanceof Error && e.message === "timeout" ? "timeout" : "offline" };
  }
  // 403 and 429: GitHub's limit of 60 an hour. 404: no release yet. Anything but 200 is a failed check.
  if (res.status !== 200) return { ok: false, why: res.status === 403 || res.status === 429 ? "rate limited" : `status ${res.status}` };
  let data: any;
  try { data = JSON.parse(res.body); } catch { return { ok: false, why: "not JSON" }; }
  if (!data || typeof data !== "object" || data.draft || data.prerelease) return { ok: false, why: "not a release" };
  if (releaseVersion(data.tag_name) === null) return { ok: false, why: "tag" };
  // Only a GitHub page is ever opened.
  if (typeof data.html_url !== "string" || !/^https:\/\/github\.com\//.test(data.html_url)) return { ok: false, why: "page" };
  return { ok: true, tag: data.tag_name.trim(), url: data.html_url };
}

/** The record after a check at `now`: a good answer replaces the last one; a failure keeps it and notes the time. */
export function afterCheck(rec: UpdateRecord, r: CheckResult, now: number): UpdateRecord {
  return r.ok ? { tag: r.tag, url: r.url, checkedAt: now } : { ...rec, failedAt: now };
}

export interface UpdateLine {
  text: string;
  /** "Get it on GitHub", opening the release page. */
  link?: { label: string; url: string };
}

export interface UpdateView {
  /** The header chip, or null for none. */
  chip: { version: string; url: string } | null;
  /** Settings' line under the version. */
  line: UpdateLine;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function shortDay(t: number): string {
  const d = new Date(t);
  return `${DAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`;
}
function clock(t: number): string {
  const d = new Date(t);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
}

/**
 * What shows, from the record. The chip only for a check that worked today, with nothing failed since, naming a newer
 * version than the one installed. Off, offline, failed, rate limited, a bad tag or an older release: no chip.
 */
export function updateView(rec: UpdateRecord, o: { enabled: boolean; installed: string; now: number }): UpdateView {
  if (!o.enabled) return { chip: null, line: { text: "Not checking for updates." } };
  const failedLast = !!rec.failedAt && rec.failedAt > (rec.checkedAt || 0);
  if (failedLast) {
    return { chip: null, line: { text: `Couldn't reach GitHub. ${rec.checkedAt ? `Last checked ${shortDay(rec.checkedAt)}.` : "Not checked yet."}` } };
  }
  if (!rec.checkedAt || !rec.tag || !rec.url) return { chip: null, line: { text: "Not checked yet." } };
  const newer = isNewer(rec.tag, o.installed);
  const v = releaseVersion(rec.tag);
  if (newer && v) {
    const today = dayOf(rec.checkedAt) === dayOf(o.now);
    return { chip: today ? { version: v, url: rec.url } : null, line: { text: `${v} is out.`, link: { label: "Get it on GitHub", url: rec.url } } };
  }
  const when = dayOf(rec.checkedAt) === dayOf(o.now) ? "today" : shortDay(rec.checkedAt);
  return { chip: null, line: { text: `Up to date. Checked ${when} at ${clock(rec.checkedAt)}.` } };
}

/** The chip's tooltip and accessible name. */
export function chipTitle(version: string): string {
  return `VFR Fixer ${version} is out. Opens its page on GitHub.`;
}

type Store = Pick<Storage, "getItem" | "setItem">;
function store(): Store | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

export function readRecord(s: Store | null = store()): UpdateRecord {
  try {
    const raw = s && s.getItem(UPDATE_KEY);
    const v = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== "object") return {};
    const out: UpdateRecord = {};
    if (typeof v.tag === "string") out.tag = v.tag;
    if (typeof v.url === "string") out.url = v.url;
    if (typeof v.checkedAt === "number") out.checkedAt = v.checkedAt;
    if (typeof v.failedAt === "number") out.failedAt = v.failedAt;
    return out;
  } catch {
    return {};
  }
}

export function writeRecord(rec: UpdateRecord, s: Store | null = store()): void {
  try { if (s) s.setItem(UPDATE_KEY, JSON.stringify(rec)); } catch { /* the check runs again next open */ }
}

/** Node's https in the panel (CEP's mixed context): no CORS, and GitHub's required User-Agent can be set. */
export function nodeFetcher(req: (m: string) => any): Fetcher {
  return (url) => new Promise((resolve, reject) => {
    const https = req("https");
    const r = https.get(url, { headers: { "User-Agent": "VFR-Fixer", Accept: "application/vnd.github+json" }, timeout: CHECK_TIMEOUT_MS }, (res: any) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => { body += c; if (body.length > 2_000_000) r.destroy(new Error("too big")); });
      res.on("end", () => resolve({ status: res.statusCode || 0, body }));
      res.on("error", reject);
    });
    r.on("timeout", () => r.destroy(new Error("timeout")));
    r.on("error", reject);
  });
}

/** The browser's fetch, outside Premiere (the dev page). */
export function browserFetcher(f: typeof fetch): Fetcher {
  return async (url) => {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), CHECK_TIMEOUT_MS) : null;
    try {
      const res = await f(url, { headers: { Accept: "application/vnd.github+json" }, signal: ctl ? ctl.signal : undefined });
      return { status: res.status, body: await res.text() };
    } finally {
      if (t) clearTimeout(t);
    }
  };
}

/** Node's https when there is Node, otherwise fetch, otherwise nothing (no check). */
export function defaultFetcher(): Fetcher | null {
  const req = nodeRequire();
  if (req) return nodeFetcher(req);
  if (typeof fetch === "function") return browserFetcher(fetch);
  return null;
}

/**
 * One open's check: when it is on and due, asks GitHub and stores the new record. Gives back the stored record, new or
 * not. Turned off, nothing is asked.
 */
export async function runDailyCheck(o: { enabled: boolean; fetcher: Fetcher | null; now?: () => number; store?: Store | null; timeoutMs?: number }): Promise<UpdateRecord> {
  const now = o.now || Date.now;
  const s = o.store === undefined ? store() : o.store;
  const stored = readRecord(s);
  if (!o.enabled || !o.fetcher || !checkDue(stored, now())) return stored;
  const r = await checkLatest(o.fetcher, o.timeoutMs);
  const next = afterCheck(readRecord(s), r, now());
  writeRecord(next, s);
  return next;
}

/**
 * Checks after the first render when one is due, and gives back the record. Runs at most once per open; the record
 * is written whatever the panel does meanwhile.
 */
export function useUpdateCheck(enabled: boolean, fetcher: () => Fetcher | null = defaultFetcher): UpdateRecord {
  const [rec, setRec] = useState<UpdateRecord>(() => readRecord());
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    const t = setTimeout(() => {
      void runDailyCheck({ enabled, fetcher: fetcher() }).then((next) => { if (live) setRec(next); });
    }, 0);
    return () => { live = false; clearTimeout(t); };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return rec;
}
