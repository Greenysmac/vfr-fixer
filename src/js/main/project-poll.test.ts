import { describe, it, expect } from "vitest";
import { ProjectPoll, backoffMs, isTimeout, MAX_BACKOFF_MS } from "./project-poll";

describe("B: the quiet refresh of the project list", () => {
  it("never starts while a call is out; a refresh asked for still does", () => {
    const p = new ProjectPoll();
    expect(p.mayStart(0, true)).toBe(true);
    p.started();
    expect(p.mayStart(4000, true)).toBe(false);
    expect(p.mayStart(8000, true)).toBe(false);
    expect(p.mayStart(8000, false)).toBe(true);
    p.answered();
    expect(p.mayStart(12000, true)).toBe(true);
  });
  it("backs off after each timeout, up to a minute, and starts over when Premiere answers", () => {
    const p = new ProjectPoll();
    p.started();
    p.failed(30000, true);
    expect(p.mayStart(30000 + 7999, true)).toBe(false);
    expect(p.mayStart(30000 + 8000, true)).toBe(true);
    p.started();
    p.failed(70000, true);
    expect(p.mayStart(70000 + 15999, true)).toBe(false);
    expect(p.mayStart(70000 + 16000, true)).toBe(true);
    expect(backoffMs(1)).toBe(8000);
    expect(backoffMs(3)).toBe(32000);
    expect(backoffMs(10)).toBe(MAX_BACKOFF_MS);
    p.started();
    p.answered();
    expect(p.mayStart(86001, true)).toBe(true);
    p.started();
    p.failed(90000, true);
    expect(p.mayStart(90000 + 8000, true)).toBe(true);
  });
  it("a failure that is not a timeout doesn't hold the next refresh back", () => {
    const p = new ProjectPoll();
    p.started();
    p.failed(1000, false);
    expect(p.mayStart(1001, true)).toBe(true);
  });
  it("logs the first failure of a run once, and again only after Premiere has answered", () => {
    const p = new ProjectPoll();
    const logged: boolean[] = [];
    for (let i = 0; i < 5; i++) { p.started(); logged.push(p.failed(i * 60000, true)); }
    expect(logged).toEqual([true, false, false, false, false]);
    p.started();
    p.answered();
    p.started();
    expect(p.failed(1e6, true)).toBe(true);
  });
  it("knows a timeout from the bridge's message", () => {
    expect(isTimeout(new Error("Premiere could not list the open projects: ExtendScript call timed out after 30000ms"))).toBe(true);
    expect(isTimeout(new Error("Premiere could not list the open projects: EvalScript error: x"))).toBe(false);
  });
});
