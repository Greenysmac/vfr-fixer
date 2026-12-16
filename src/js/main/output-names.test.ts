import { describe, it, expect } from "vitest";
import { claimFreeNames, isStopped, NAMES_UNCONFIRMED_LINE } from "./output-names";
import { buildPlan, uniqueOutputs } from "../../shared/conform/plan";
import { M1_MAX } from "../../shared/conform/fixtures";
import type { ScanResult } from "../../shared/types";

const media = { format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: null, transfer: null, matrix: null, hdrFormat: null, frameRate: 30, frameRateOriginal: null, frameRateMin: 20, frameRateMax: 30, frameRateMode: "VFR", frameCount: 100, durationSec: 3.3, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null };
const row = (id: string, path: string): ScanResult => ({ id, name: path, binPath: "P", mediaKind: "movie", frameRate: "30", reason: "", tagged: true, selected: true, projectId: "p", path, media });
const settings = { codec: "prores" as const, destination: "/Volumes/Media/CFR", layout: "flat" as const, includeInUse: true };
const plans = () => buildPlan({ results: [row("1", "/m/a.mp4")], usage: [], settings, probe: M1_MAX });
const first = "/Volumes/Media/CFR/a CFR 30.mov";

describe("output names the project already points at", () => {
  it("skips a free-on-disk name that an offline project item points at", async () => {
    const out = await claimFreeNames((t) => uniqueOutputs(plans(), t), async (paths) => Object.fromEntries(paths.map((p) => [p, p === first ? ["n9"] : []])));
    expect(out[0].output).toBe("/Volumes/Media/CFR/a CFR 30 (2).mov");
  });
  it("keeps going when the next name is taken by an item too", async () => {
    const out = await claimFreeNames((t) => uniqueOutputs(plans(), t), async (paths) => Object.fromEntries(paths.map((p) => [p, p.includes("(2)") || p === first ? ["n9"] : []])));
    expect(out[0].output).toBe("/Volumes/Media/CFR/a CFR 30 (3).mov");
  });
  it("stops when the project can't be asked (rejects or times out)", async () => {
    await expect(claimFreeNames((t) => uniqueOutputs(plans(), t), async () => { throw new Error("no answer"); })).rejects.toThrow(NAMES_UNCONFIRMED_LINE);
  });
  it("stops when the answer isn't a table of paths", async () => {
    await expect(claimFreeNames((t) => uniqueOutputs(plans(), t), async () => null as any)).rejects.toThrow(NAMES_UNCONFIRMED_LINE);
  });
  it("stops, instead of returning unchecked names, when 50 rounds don't settle", async () => {
    // Every round finds a new taken name.
    await expect(claimFreeNames((t) => uniqueOutputs(plans(), t), async (paths) => Object.fromEntries(paths.map((p) => [p, ["n9"]])))).rejects.toThrow(NAMES_UNCONFIRMED_LINE);
  });
  it("still honours the disk check it was given", async () => {
    const out = await claimFreeNames((t) => uniqueOutputs(plans(), t), async () => ({}), (p) => p === first);
    expect(out[0].output).toBe("/Volumes/Media/CFR/a CFR 30 (2).mov");
  });
});

describe("Stop while names are being claimed", () => {
  it("stops between reads of the project instead of running up to 50 of them", async () => {
    let reads = 0;
    let stop = false;
    const itemsAt = async (paths: string[]) => { reads++; stop = true; return Object.fromEntries(paths.map((p) => [p, ["n9"]])); };
    let error: unknown = null;
    try { await claimFreeNames((t) => uniqueOutputs(plans(), t), itemsAt, () => false, () => stop); } catch (e) { error = e; }
    expect(isStopped(error)).toBe(true);
    expect(reads).toBe(1);
  });
  it("works as before when Stop is never clicked", async () => {
    const out = await claimFreeNames((t) => uniqueOutputs(plans(), t), async (paths) => Object.fromEntries(paths.map((p) => [p, p === first ? ["n9"] : []])), () => false, () => false);
    expect(out[0].output).toBe("/Volumes/Media/CFR/a CFR 30 (2).mov");
  });
});
