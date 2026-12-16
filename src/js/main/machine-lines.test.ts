import { describe, it, expect } from "vitest";
import { checkedWhen, codecMachineLine, machineSection, checkingLine, playsRows, softwareKinds, PLAYS_LABEL } from "./machine-lines";
import type { MachineFacts } from "./machine-lines";
import { M1_MAX } from "../../shared/conform/fixtures";
import type { ProbeResult } from "../../shared/conform/encode";

const now = new Date(2026, 11, 13, 17, 30);
const probe: ProbeResult = { ...M1_MAX, playback: { hevc: { "10bit422": "hardware" } } };
const facts = (over: Partial<MachineFacts> = {}): MachineFacts => ({
  hasNode: true, ffmpeg: "/x/ffmpeg", probe, probeState: "ready", probeError: null,
  probeCheckedAt: new Date(2026, 11, 13, 17, 20).toISOString(), probeStartedAt: null, probeStampChanged: false, probeFromStore: true,
  ffmpegLine: "FFmpeg 8.0, included with the panel (LGPL; license and source notice in the panel's bin folder).", ...over,
});

describe("the This computer section of Settings", () => {
  it("names the machine and when it was tested", () => {
    expect(checkedWhen(new Date(2026, 11, 13, 17, 20), now)).toBe("today at 5:20 pm");
    expect(checkedWhen(new Date(2026, 11, 12, 9, 5), now)).toBe("Sat 12 Dec at 9:05 am");
  });
  it("the Plays smoothly? rows, then a Makes line per format", () => {
    const s = machineSection(facts(), "mac", now);
    expect(s.heading).toBe("This computer");
    expect(s.header).toBe("Apple M1 Max. Tested today at 5:20 pm.");
    expect(s.playsRows).toEqual([
      "8-bit HEVC, most phone video: not tested.",
      "10-bit HEVC, iPhone HDR and many cameras: not tested.",
      "10-bit 4:2:2 HEVC, some pro cameras: plays smoothly.",
    ]);
    expect(s.codecLines).toEqual(["ProRes 422: made in hardware.", "HEVC: made in hardware, except 12-bit files in software, slower."]);
    expect(s.canRecheck).toBe(true);
    expect(s.checking).toBe(false);
    expect(s.ffmpegLine).toContain("FFmpeg 8.0");
  });
  it("each row reads plays smoothly, may stutter or not tested", () => {
    const p: ProbeResult = { ...M1_MAX, playback: { hevc: { "8bit420": "hardware", "10bit420": "software" } } };
    expect(playsRows(p)).toEqual([
      "8-bit HEVC, most phone video: plays smoothly.",
      "10-bit HEVC, iPhone HDR and many cameras: may stutter.",
      "10-bit 4:2:2 HEVC, some pro cameras: not tested.",
    ]);
    expect(PLAYS_LABEL).toBe("Plays smoothly?");
  });
  it("on a PC with no hardware encoder it says PC, never Mac", () => {
    const pc: ProbeResult = { platform: "win", machine: "Intel Core i7", hardware: {}, software: { prores: "prores_ks" } };
    const s = machineSection(facts({ probe: pc }), "win", now);
    expect(s.heading).toBe("This computer");
    expect(s.codecLines).toEqual(["ProRes 422: made in software, slower.", "HEVC: made in software, slower."]);
    expect(s.playsRows.every((r) => /not tested\.$/.test(r))).toBe(true);
    expect(JSON.stringify(s)).not.toContain("Mac");
  });
  it("names the kinds of file made in software: a whole depth, all 4:2:2, or one format", () => {
    const nvenc: ProbeResult = { ...M1_MAX, platform: "win", hardware: { hevc: { encoder: "hevc_nvenc", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
    expect(softwareKinds(nvenc)).toEqual(["12-bit files", "4:2:2 files"]);
    expect(codecMachineLine("hevc", nvenc)).toBe("HEVC: made in hardware, except 12-bit files and 4:2:2 files in software, slower.");
    expect(softwareKinds(M1_MAX)).toEqual(["12-bit files"]);
    const one: ProbeResult = { ...M1_MAX, hardware: { hevc: { encoder: "hevc_videotoolbox", formats: ["8bit420", "10bit420", "10bit422", "12bit420", "12bit422"], maxWidth: 8192, maxHeight: 8192 } } };
    expect(codecMachineLine("hevc", one)).toBe("HEVC: made in hardware.");
  });
  it("says software where the hardware is untested (AMF)", () => {
    const amf: ProbeResult = { ...M1_MAX, platform: "win", hardware: { hevc: { encoder: "hevc_amf", formats: ["8bit420", "10bit420"], maxWidth: 8192, maxHeight: 8192 } } };
    expect(codecMachineLine("hevc", amf)).toBe("HEVC: made in software, slower.");
  });
  it("claims no playback result for ProRes, which the test never plays back", () => {
    const pc: ProbeResult = { platform: "win", machine: "Intel Core i7", hardware: {}, software: { prores: "prores_ks" } };
    for (const [p, place] of [[probe, "mac"], [M1_MAX, "mac"], [pc, "win"]] as const) {
      void place;
      const line = codecMachineLine("prores", p);
      expect(line).not.toMatch(/smooth|stutter|play/i);
    }
  });
  it("says why it ran again", () => {
    expect(machineSection(facts({ probeStampChanged: true, probeFromStore: false }), "mac", now).header).toBe("Apple M1 Max. Tested today at 5:20 pm, again after the panel, the system or FFmpeg changed.");
  });
  it("while it runs", () => {
    const s = machineSection(facts({ probeState: "checking", probe: null, probeStartedAt: new Date(2026, 11, 13, 17, 25).toISOString() }), "mac", now);
    expect(s.checking).toBe(true);
    expect(s.status).toBe("Testing this computer. Started at 5:25 pm, done in less than a minute.");
    expect(checkingLine("checking", new Date(2026, 11, 13, 17, 25).toISOString(), "win")).toBe("Testing this computer. Started at 5:25 pm.");
    expect(checkingLine("ready", null, "mac")).toBeNull();
  });
  it("when it fails, with and without an earlier result", () => {
    expect(machineSection(facts({ probeState: "failed", probeError: "ffmpeg exited 1." }), "mac", now).error).toBe("The test didn't finish: ffmpeg exited 1. The last good result is kept.");
    expect(machineSection(facts({ probeState: "failed", probeError: "ffmpeg exited 1", probe: null }), "mac", now).error).toBe("The test didn't finish: ffmpeg exited 1. ProRes 422 works without it; HEVC needs it.");
  });
  it("outside Premiere, and without FFmpeg", () => {
    const out = machineSection(facts({ hasNode: false }), "mac", now);
    expect(out.note).toBe("The test runs inside Premiere.");
    expect(out.canRecheck).toBe(false);
    expect(machineSection(facts({ ffmpeg: null }), "mac", now).note).toBe("FFmpeg isn't installed yet; the panel needs it to fix clips.");
  });
});
