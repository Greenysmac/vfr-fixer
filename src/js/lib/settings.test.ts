import { describe, it, expect } from "vitest";
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from "./settings";

const mem = (init: Record<string, string> = {}) => {
  const m = { ...init };
  return { m, getItem: (k: string) => (k in m ? m[k] : null), setItem: (k: string, v: string) => { m[k] = v; } };
};

describe("preferences", () => {
  it("a first run has no answers yet and the mirror default", () => {
    const s = loadSettings(mem());
    expect(s.setupDone).toBe(false);
    expect(s.layout).toBe("mirror");
    expect(s.relinkThisProject).toBe(false);
  });
  it("every conform warning is on by default, and the turned-off list is saved with the rest", () => {
    expect(loadSettings(mem()).warningsOff).toEqual([]);
    const m = mem();
    saveSettings({ ...DEFAULT_SETTINGS, warningsOff: ["speed", "loss"] }, m);
    expect(loadSettings(m).warningsOff).toEqual(["speed", "loss"]);
  });
  it("carries over 0.4's codec, relink and label choices, and drops its speed", () => {
    const s = loadSettings(mem({
      "premiere-vfr-scanner:conform:codec": "hevc",
      "premiere-vfr-scanner:conform:speed": "software",
      "premiere-vfr-scanner:conform:relinkOriginal": "true",
      "premiere-vfr-scanner:color-label-enabled": "false",
      "premiere-vfr-scanner:selected-label-index": "7",
    }));
    expect([s.codec, s.relinkThisProject, s.label, s.labelIndex]).toEqual(["hevc", true, false, 7]);
    expect("speed" in s).toBe(false);
  });
  it("ignores a stored speed setting without an error", () => {
    const st = mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true, codec: "hevc", speed: "software" }) });
    const s = loadSettings(st);
    expect(s).toMatchObject({ setupDone: true, codec: "hevc" });
    expect("speed" in s).toBe(false);
    saveSettings(s, st);
    expect(JSON.parse(st.m["premiere-vfr-scanner:settings"]).speed).toBeUndefined();
  });
  it("a codec stored before 0.6.0 counts as picked only when it isn't the old default", () => {
    expect(loadSettings(mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true, codec: "prores" }) })).codecPicked).toBe(false);
    expect(loadSettings(mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true, codec: "h264" }) })).codecPicked).toBe(true);
    expect(loadSettings(mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true, codec: "prores", codecPicked: true }) })).codecPicked).toBe(true);
    expect(DEFAULT_SETTINGS.codecPicked).toBe(false);
  });
  it("a stored H.264 pick loads as HEVC without an error, and stays a pick", () => {
    const st = mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true, codec: "h264", codecPicked: true }) });
    const s = loadSettings(st);
    expect([s.codec, s.codecPicked, s.setupDone]).toEqual(["hevc", true, true]);
    saveSettings(s, st);
    expect(JSON.parse(st.m["premiere-vfr-scanner:settings"]).codec).toBe("hevc");
    expect(loadSettings(mem({ "premiere-vfr-scanner:conform:codec": "h264" })).codec).toBe("hevc");
    // A codec the panel never had falls back to the default.
    expect(loadSettings(mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true, codec: "vp9" }) })).codec).toBe(DEFAULT_SETTINGS.codec);
  });
  it("How HEVC is made is Fast until Smaller, slower is picked, and is kept; a value it never had loads as Fast", () => {
    expect(DEFAULT_SETTINGS.hevcMode).toBe("fast");
    expect(loadSettings(mem()).hevcMode).toBe("fast");
    const st = mem();
    saveSettings({ ...DEFAULT_SETTINGS, hevcMode: "smaller" }, st);
    expect(loadSettings(st).hevcMode).toBe("smaller");
    expect(loadSettings(mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true }) })).hevcMode).toBe("fast");
    expect(loadSettings(mem({ "premiere-vfr-scanner:settings": JSON.stringify({ setupDone: true, hevcMode: "medium" }) })).hevcMode).toBe("fast");
  });
  it("saves and loads as one value", () => {
    const st = mem();
    saveSettings({ ...DEFAULT_SETTINGS, setupDone: true, layout: "beside" }, st);
    expect(loadSettings(st)).toMatchObject({ setupDone: true, layout: "beside" });
  });
});
