import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { probeStamp, sameStamp, readStoredProbe, writeStoredProbe, storedStampDiffers, PROBE_KEY, PROBE_SCHEMA } from "./probe-store";
import type { ProbeStamp } from "./probe-store";
import { M1_MAX } from "../../shared/conform/fixtures";

const req = createRequire(import.meta.url);
const thisFile: string = req("url").fileURLToPath(import.meta.url);

const mem = (init: Record<string, string> = {}) => {
  const m = { ...init };
  return { m, getItem: (k: string) => (k in m ? m[k] : null), setItem: (k: string, v: string) => { m[k] = v; } };
};
const stamp: ProbeStamp = { ffmpegPath: "/ext/bin/mac/arm64/ffmpeg", ffmpegSize: 80_000_000, ffmpegMtimeMs: 1765600000000, osRelease: "25.6.0", cpuModel: "Apple M1 Max", panelVersion: "0.5.8" };

describe("the stored system test", () => {
  it("reuses a stored probe while the stamp matches", () => {
    const st = mem();
    writeStoredProbe(st, stamp, M1_MAX, new Date("2026-12-13T20:00:00Z"));
    const got = readStoredProbe(st, { ...stamp });
    expect(got!.probe).toEqual(M1_MAX);
    expect(got!.checkedAt).toBe("2026-12-13T20:00:00.000Z");
    expect(st.m[PROBE_KEY]).toBeDefined();
    expect(PROBE_KEY.indexOf("premiere-vfr-scanner:")).toBe(0);
  });
  it("probes again when anything in the stamp changed", () => {
    const st = mem();
    writeStoredProbe(st, stamp, M1_MAX, new Date());
    for (const change of [
      { ffmpegPath: "/opt/homebrew/bin/ffmpeg" }, { ffmpegSize: 1 }, { ffmpegMtimeMs: 2 },
      { osRelease: "26.0.0" }, { cpuModel: "Apple M4 Max" }, { panelVersion: "0.5.9" },
    ]) {
      expect(sameStamp(stamp, { ...stamp, ...change })).toBe(false);
      expect(readStoredProbe(st, { ...stamp, ...change })).toBeNull();
    }
  });
  it("ignores an older record, a broken one, and the 0.5.8 shape", () => {
    expect(readStoredProbe(mem({ [PROBE_KEY]: "not json" }), stamp)).toBeNull();
    expect(readStoredProbe(mem({ [PROBE_KEY]: JSON.stringify({ stamp: "/ext/ffmpeg:123", probe: M1_MAX }) }), stamp)).toBeNull();
    expect(readStoredProbe(mem({ [PROBE_KEY]: JSON.stringify({ schema: PROBE_SCHEMA - 1, stamp, probe: M1_MAX, checkedAt: "" }) }), stamp)).toBeNull();
    expect(readStoredProbe(mem(), stamp)).toBeNull();
  });
  it("without a stamp or storage nothing is reused or written, and storage that throws is harmless", () => {
    const st = mem();
    writeStoredProbe(st, null, M1_MAX, new Date());
    expect(Object.keys(st.m)).toEqual([]);
    expect(readStoredProbe(null, stamp)).toBeNull();
    expect(readStoredProbe(st, null)).toBeNull();
    const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); } };
    expect(() => writeStoredProbe(throwing, stamp, M1_MAX, new Date())).not.toThrow();
    expect(readStoredProbe(throwing, stamp)).toBeNull();
  });
  it("stamps a real file with its size and time, the OS release and the processor", () => {
    const s = probeStamp(req, thisFile, "1.2.3")!;
    const st = req("fs").statSync(thisFile);
    expect(s).toEqual({ ffmpegPath: thisFile, ffmpegSize: st.size, ffmpegMtimeMs: st.mtimeMs, osRelease: req("os").release(), cpuModel: req("os").cpus()[0].model, panelVersion: "1.2.3" });
    expect(probeStamp(req, "/no/such/ffmpeg", "1.2.3")).toBeNull();
  });
});

describe("why the test runs again", () => {
  it("says the stamp changed only when a stored test exists for another stamp", () => {
    const st = mem();
    expect(storedStampDiffers(st, stamp)).toBe(false);
    writeStoredProbe(st, stamp, M1_MAX, new Date());
    expect(storedStampDiffers(st, stamp)).toBe(false);
    expect(storedStampDiffers(st, { ...stamp, panelVersion: "0.6.0" })).toBe(true);
    expect(storedStampDiffers(mem({ [PROBE_KEY]: "not json" }), stamp)).toBe(false);
    expect(storedStampDiffers(null, stamp)).toBe(false);
  });
});
