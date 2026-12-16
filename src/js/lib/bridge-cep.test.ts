import { describe, it, expect, afterEach } from "vitest";
import { createBridgeApi } from "./bridge-api";

// The panel calls ExtendScript through window.__adobe_cep__.evalScript, which
// CEP injects into every panel. CSInterface.js is not loaded by index.html.
describe("CEP bridge uses __adobe_cep__.evalScript", () => {
  afterEach(() => {
    delete (globalThis as any).window;
  });

  it("returns projects from ExtendScript with no CSInterface global", async () => {
    const scripts: string[] = [];
    (globalThis as any).window = {
      __adobe_cep__: {
        evalScript: (script: string, cb: (r: string) => void) => {
          scripts.push(script);
          cb(JSON.stringify([{ id: "0", name: "Test.prproj", path: "C:\\Projects\\Test.prproj" }]));
        },
      },
    };
    const api = createBridgeApi();
    const projects = await api.getOpenProjects();
    expect(projects).toEqual([{ id: "0", name: "Test.prproj", path: "C:\\Projects\\Test.prproj" }]);
    expect(scripts[0]).toContain('$["__premiere_vfr_scanner__"].getOpenProjects(');
  });

  it("arguments survive the round trip through the script text", async () => {
    let sent = "";
    (globalThis as any).window = {
      __adobe_cep__: {
        evalScript: (script: string, cb: (r: string) => void) => {
          sent = script;
          cb("[]");
        },
      },
    };
    const api = createBridgeApi();
    await api.getProjectItems(["C:\\Projects\\0"], { includeOffline: false });
    // The script text must evaluate to the original JSON argument.
    const argMatch = sent.match(/getProjectItems\((".*?(?<!\\)"), /);
    expect(argMatch).not.toBeNull();
    expect(JSON.parse(JSON.parse(argMatch![1]))).toEqual(["C:\\Projects\\0"]);
  });

  it("never sends an empty argument when options are left out", async () => {
    let sent = "";
    (globalThis as any).window = {
      __adobe_cep__: {
        evalScript: (script: string, cb: (r: string) => void) => {
          sent = script;
          cb("[]");
        },
      },
    };
    const api = createBridgeApi();
    await api.getProjectItems(["0"]);
    // Premiere 26.5.3: `getProjectItems("[\"0\"]", )` failed with
    // "EvalScript error: JSON.parse" and the panel showed zero found.
    expect(sent).not.toMatch(/,\s*\)/);
    expect(sent).toContain('getProjectItems("[\\"0\\"]", "{}")');
  });

  it("an ExtendScript failure rejects instead of returning no clips", async () => {
    (globalThis as any).window = {
      __adobe_cep__: {
        evalScript: (_script: string, cb: (r: string) => void) =>
          cb("EvalScript error: JSON.parse"),
      },
    };
    const api = createBridgeApi();
    await expect(api.getProjectItems(["0"], {})).rejects.toThrow(/JSON\.parse/);
  });

  it("getItemsByMediaPath waits for the timeout it is given, not just the default", async () => {
    const { vi } = await import("vitest");
    vi.useFakeTimers();
    try {
      const cbs: Array<(r: string) => void> = [];
      (globalThis as any).window = { __adobe_cep__: { evalScript: (_s: string, cb: (r: string) => void) => { cbs.push(cb); } } };
      const api = createBridgeApi();
      let state = "pending";
      const p = api.conform.getItemsByMediaPath("P", ["/a"], 40 * 60 * 1000).then(() => (state = "done"), () => (state = "failed"));
      await vi.advanceTimersByTimeAsync(11 * 60 * 1000); // past the 10 minute default
      expect(state).toBe("pending");
      cbs[0](JSON.stringify({ items: { "/a": ["1"] } }));
      await p;
      expect(state).toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });

  it("A: hostVersion reads the host's version, and an old host's error as no version", async () => {
    const answers: Record<string, string> = {};
    (globalThis as any).window = { __adobe_cep__: { evalScript: (script: string, cb: (r: string) => void) => cb(answers.next) } };
    const api = createBridgeApi();
    answers.next = JSON.stringify({ version: "0.6.0" });
    expect(await api.hostVersion()).toBe("0.6.0");
    // A 0.5.8 host has no hostVersion: ExtendScript says the function isn't there.
    answers.next = "EvalScript error: hostVersion is not a function";
    expect(await api.hostVersion()).toBeNull();
  });

  it("A: reloadHost runs $.evalFile on the panel's own jsx/index.js", async () => {
    const scripts: string[] = [];
    (globalThis as any).window = {
      __adobe_cep__: {
        getSystemPath: (what: string) => (what === "extension" ? "file:///Users/j/CEP/extensions/com.premiere-vfr-scanner.cep" : ""),
        evalScript: (script: string, cb: (r: string) => void) => { scripts.push(script); cb("ok"); },
      },
    };
    await createBridgeApi().reloadHost();
    expect(scripts[0]).toContain('$.evalFile(new File("/Users/j/CEP/extensions/com.premiere-vfr-scanner.cep/jsx/index.js"))');
  });

  it("B: a failed project listing is not logged by the bridge (App logs a run of failures once)", async () => {
    const { vi } = await import("vitest");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      (globalThis as any).window = { __adobe_cep__: { evalScript: (_s: string, cb: (r: string) => void) => cb("EvalScript error: busy") } };
      await expect(createBridgeApi().getOpenProjects()).rejects.toThrow(/could not list the open projects/);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
