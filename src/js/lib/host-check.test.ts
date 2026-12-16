import { describe, it, expect } from "vitest";
import { checkHost, hostScriptPath, HOST_UPDATE_LINE } from "./host-check";

/** A host that answers `versions` in turn (an Error is thrown), and counts reloads. */
function host(versions: Array<string | null | Error>) {
  const calls = { version: 0, reload: 0 };
  return {
    calls,
    deps: {
      version: async () => {
        const v = versions[Math.min(calls.version++, versions.length - 1)];
        if (v instanceof Error) throw v;
        return v;
      },
      reload: async () => { calls.reload++; },
    },
  };
}

describe("A: the page checks the host is its own version", () => {
  it("match: nothing is reloaded", async () => {
    const h = host(["0.6.0"]);
    expect(await checkHost("0.6.0", h.deps)).toBe("same");
    expect(h.calls.reload).toBe(0);
  });
  it("mismatch, then loading the host file again fixes it", async () => {
    const h = host(["0.5.8", "0.6.0"]);
    expect(await checkHost("0.6.0", h.deps)).toBe("reloaded");
    expect(h.calls.reload).toBe(1);
  });
  it("a host from before 0.6.0 has no version at all, and the reload fixes it", async () => {
    const h = host([null, "0.6.0"]);
    expect(await checkHost("0.6.0", h.deps)).toBe("reloaded");
  });
  it("mismatch stays after the reload", async () => {
    const h = host([null, null]);
    expect(await checkHost("0.6.0", h.deps)).toBe("different");
    expect(h.calls.reload).toBe(1);
    expect(await checkHost("0.6.0", host(["0.5.8", "0.5.8"]).deps)).toBe("different");
  });
  it("a reload that fails is judged by the look after it", async () => {
    const h = host([null, null]);
    h.deps.reload = async () => { h.calls.reload++; throw new Error("EvalScript error: no file"); };
    expect(await checkHost("0.6.0", h.deps)).toBe("different");
  });
  it("no answer from Premiere blocks nothing", async () => {
    const h = host([new Error("ExtendScript call timed out after 30000ms")]);
    expect(await checkHost("0.6.0", h.deps)).toBe("unknown");
    expect(h.calls.reload).toBe(0);
  });
  it("the line", () => {
    expect(HOST_UPDATE_LINE).toBe("Quit and reopen Premiere to finish updating VFR Fixer.");
  });
  it("the host file's path from the extension folder CEP reports", () => {
    expect(hostScriptPath("file:///Users/j/Library/Application%20Support/Adobe/CEP/extensions/com.premiere-vfr-scanner.cep")).toBe("/Users/j/Library/Application Support/Adobe/CEP/extensions/com.premiere-vfr-scanner.cep/jsx/index.js");
    expect(hostScriptPath("file:///C:/Program%20Files/Common%20Files/Adobe/CEP/extensions/x/")).toBe("C:/Program Files/Common Files/Adobe/CEP/extensions/x/jsx/index.js");
    expect(hostScriptPath("/Users/j/ext")).toBe("/Users/j/ext/jsx/index.js");
  });
});
