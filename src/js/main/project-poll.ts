/**
 * When the quiet refresh of the project list may ask Premiere again. Premiere runs one script at a time, so a call
 * that waits behind a slow one (a Save As, a relink, a modal dialog) used to be joined by a new one every 4 seconds
 * and on every focus, each timing out 30 seconds later with its own console line (hundreds of them).
 * Now a quiet refresh never starts while a call is out; after a timeout the next ones wait longer each time, up to a
 * minute; and a run of failures is logged once. The last list Premiere gave stays on screen meanwhile.
 */
import { PROJECT_REFRESH_MS } from "./flow";

/** The longest wait between quiet refreshes after timeouts. */
export const MAX_BACKOFF_MS = 60000;

/** The wait after `timeouts` timeouts in a row: 8 s, 16 s, 32 s, then a minute. */
export function backoffMs(timeouts: number): number {
  if (timeouts <= 0) return 0;
  return Math.min(MAX_BACKOFF_MS, PROJECT_REFRESH_MS * Math.pow(2, timeouts));
}

export function isTimeout(e: unknown): boolean {
  return /timed out/i.test(e instanceof Error ? e.message : String(e));
}

export class ProjectPoll {
  /** Calls to Premiere still out. */
  private out = 0;
  private timeouts = 0;
  private notBefore = 0;
  private logged = false;

  /** May a call start now? A quiet one waits for the call that is out and for the backoff; one asked for always starts. */
  mayStart(now: number, quiet: boolean): boolean {
    if (!quiet) return true;
    return this.out === 0 && now >= this.notBefore;
  }

  started(): void {
    this.out++;
  }

  /** Premiere answered: the backoff and the logging start over. */
  answered(): void {
    this.out = Math.max(0, this.out - 1);
    this.timeouts = 0;
    this.notBefore = 0;
    this.logged = false;
  }

  /** The call failed. Returns true when this failure is the one to log (the first of a run). */
  failed(now: number, timedOut: boolean): boolean {
    this.out = Math.max(0, this.out - 1);
    if (timedOut) {
      this.timeouts++;
      this.notBefore = now + backoffMs(this.timeouts);
    }
    if (this.logged) return false;
    this.logged = true;
    return true;
  }
}
