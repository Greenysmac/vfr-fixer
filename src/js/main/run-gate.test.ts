import { describe, it, expect } from "vitest";
import { newGateLine } from "./run-gate";
import { buildPlan } from "../../shared/conform/plan";
import { M1_MAX } from "../../shared/conform/fixtures";
import type { Warning } from "../../shared/conform/warnings";
import type { MediaDetails, ScanResult } from "../../shared/types";

const md = (over: Partial<MediaDetails> = {}): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null, ...over,
});
const row = (path: string, media = md()): ScanResult => ({ id: "1", name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "p", path, media });
const settings = { codec: "hevc" as const, destination: "/Volumes/Media/CFR", layout: "flat" as const, includeInUse: true };
const plansFor = (media: MediaDetails) => buildPlan({ results: [row("/m/a.mp4", media)], usage: [], settings, probe: M1_MAX });
const stop = (id: string): Warning => ({ id, lead: "Not enough space.", text: "Free some up.", level: "stop", canTurnOff: false });

describe("what the run-start refresh may add", () => {
  it("nothing new: no line", () => {
    const p = plansFor(md());
    const s = { plans: p, stamps: { "/m/a.mp4": "1:1" }, warnings: [] as Warning[] };
    expect(newGateLine(s, s)).toBeNull();
  });
  it("a changed file that now needs a choice stops the run with a plain line", () => {
    const before = plansFor(md());
    // A 16-bit 4:2:2 source is more than HEVC keeps in any encoder (12-bit), so it needs a choice.
    const after = plansFor(md({ bitDepth: 16, chroma: "4:2:2", format: "ProRes" }));
    expect(before[0].decision).toBeNull();
    expect(after[0].decision).not.toBeNull();
    const line = newGateLine({ plans: before, stamps: { "/m/a.mp4": "1:1" }, warnings: [] }, { plans: after, stamps: { "/m/a.mp4": "2:2" }, warnings: [] });
    expect(line).toBe('a.mp4 changed since the list was shown and now needs a choice. Nothing was changed. Choose under "Files that need a choice", then click Conform files and project again.');
    expect(newGateLine({ plans: before, stamps: { "/m/a.mp4": "1:1" }, warnings: [] }, { plans: after, stamps: { "/m/a.mp4": "2:2" }, warnings: [] }, "Send files to Media Encoder")).toContain("then click Send files to Media Encoder again.");
  });
  it("a choice that was already on the screen at the same stamp doesn't stop it", () => {
    const after = plansFor(md({ bitDepth: 12, chroma: "4:4:4", format: "ProRes" }));
    const s = { plans: after, stamps: { "/m/a.mp4": "2:2" }, warnings: [] as Warning[] };
    expect(newGateLine(s, s)).toBeNull();
  });
  it("a stopping warning that wasn't shown stops it; one that was shown doesn't", () => {
    const p = plansFor(md());
    const st = { "/m/a.mp4": "1:1" };
    expect(newGateLine({ plans: p, stamps: st, warnings: [] }, { plans: p, stamps: st, warnings: [stop("space")] })).toBe("Not enough space. Free some up. Nothing was changed.");
    expect(newGateLine({ plans: p, stamps: st, warnings: [stop("space")] }, { plans: p, stamps: st, warnings: [stop("space")] })).toBeNull();
  });
});
