import { describe, it, expect, beforeEach, afterEach } from "vitest";
import nodeFs from "fs";
import os from "os";
import nodePath from "path";
import { mediaEncoderPlans, reserveOutputs, takenOrQueued, clearQueued, namesFiles, liveReservations, readReservationFile, clearCopiedAside, withReservations, reservationsText, rejectedOutputs, releaseOutputs, withoutReservations, reserveFirst, isQueued, readFolderReservations, freeReserved, outputFolders, folderOf, makeFolderLock, lockPath, reserveForEncode, releaseAfterEncode, writeNamesFile } from "./media-encoder";
import { writeFileAtomic } from "../lib/atomic-write";
import { buildPlan, uniqueOutputs } from "../../shared/conform/plan";
import { M1_MAX } from "../../shared/conform/fixtures";
import type { MediaDetails, ScanResult } from "../../shared/types";

const md = (): MediaDetails => ({
  format: "AVC", width: 1920, height: 1080, bitDepth: 8, chroma: "4:2:0", primaries: "BT.709", transfer: "BT.709", matrix: "BT.709",
  hdrFormat: null, frameRate: 28.546, frameRateOriginal: null, frameRateMin: 6.771, frameRateMax: 30, frameRateMode: "VFR",
  frameCount: 196, durationSec: 6.876, rotation: 0, audioTracks: 1, timedMetadataTracks: 0, encodedApplication: null, encodedLibrary: null,
});
const row = (id: string, path: string): ScanResult => ({ id, name: path.split("/").pop()!, binPath: "P", mediaKind: "movie", frameRate: "28.5", reason: "", tagged: true, selected: true, projectId: "/p/Show.prproj", path, media: md() });
const settings = { codec: "prores" as const, destination: "/Volumes/Media/CFR", layout: "flat" as const, includeInUse: true };
const plans = () => buildPlan({ results: [row("1", "/m/a.mp4"), row("2", "/m/b.mp4")], usage: [], settings, probe: M1_MAX });
const nothingOnDisk = () => false;

beforeEach(() => clearQueued());

describe("names queued in Media Encoder", () => {
  it("a second send before Media Encoder writes anything takes new names", () => {
    const first = mediaEncoderPlans(plans(), nothingOnDisk, new Set()).send.map((p) => p.output);
    expect(first).toEqual(["/Volumes/Media/CFR/a CFR 30.mov", "/Volumes/Media/CFR/b CFR 30.mov"]);
    reserveOutputs(first);
    expect(mediaEncoderPlans(plans(), nothingOnDisk, new Set()).send.map((p) => p.output)).toEqual(["/Volumes/Media/CFR/a CFR 30 (2).mov", "/Volumes/Media/CFR/b CFR 30 (2).mov"]);
  });
  it("an FFmpeg conform right after the send doesn't reuse a queued name", () => {
    reserveOutputs(["/Volumes/Media/CFR/a CFR 30.mov"]);
    expect(uniqueOutputs(plans(), takenOrQueued(nothingOnDisk))[0].output).toBe("/Volumes/Media/CFR/a CFR 30 (2).mov");
  });
});

describe("files whose alpha check failed", () => {
  it("are not sent, and are listed so the panel can say why", () => {
    const r = mediaEncoderPlans(plans(), nothingOnDisk, new Set(["/m/b.mp4"]));
    expect(r.send.map((p) => p.source)).toEqual(["/m/a.mp4"]);
    expect(r.unchecked.map((p) => p.source)).toEqual(["/m/b.mp4"]);
  });
});

describe("names queued in Media Encoder are kept next to the project", () => {
  const now = new Date("2026-12-07T20:00:00Z");
  const a = "/Volumes/Media/CFR/a CFR 30.mov";
  it("live in the output folder, not next to a project", () => {
    expect(namesFiles("/Volumes/Media/CFR").write[0]).toBe("/Volumes/Media/CFR/VFR Fixer Media Encoder outputs.json");
  });
  it("a reopened panel (nothing in memory) treats the saved names as taken", () => {
    const text = reservationsText(withReservations([], [a], now));
    clearQueued(); // the panel was closed: the in-memory set is gone
    const saved = liveReservations(text, now, nothingOnDisk).list.map((r) => r.path);
    expect(mediaEncoderPlans(plans(), nothingOnDisk, new Set(), saved).send.map((p) => p.output)).toEqual(["/Volumes/Media/CFR/a CFR 30 (2).mov", "/Volumes/Media/CFR/b CFR 30.mov"]);
    expect(uniqueOutputs(plans(), takenOrQueued(nothingOnDisk, saved))[0].output).toBe("/Volumes/Media/CFR/a CFR 30 (2).mov");
  });
  it("an entry goes once its file exists", () => {
    const text = reservationsText(withReservations([], [a], now));
    const r = liveReservations(text, now, (p) => p === a);
    expect(r.list).toEqual([]);
    expect(r.changed).toBe(true);
  });
  it("an entry never expires by age: a paused job can wait weeks", () => {
    const text = reservationsText([{ path: a, reserved: now.toISOString() }]);
    const later = (days: number) => new Date(now.getTime() + days * 86400000);
    for (const days of [1, 7.1, 30, 400]) expect(liveReservations(text, later(days), nothingOnDisk).list).toHaveLength(1);
    // It goes only when its file exists.
    expect(liveReservations(text, later(400), (p) => p === a)).toEqual({ list: [], changed: true });
  });
  it("a malformed entry makes the whole file damaged: its path is not salvaged or reused", () => {
    for (const bad of [{}, { path: a }, { path: a, reserved: 5 }, 3, null]) {
      const r = liveReservations(JSON.stringify({ outputs: [{ path: "/o/ok.mov", reserved: now.toISOString() }, bad] }), now, nothingOnDisk);
      expect(r.damaged).toBe(true);
      expect(r.changed).toBe(false);
    }
    expect(liveReservations("nope", now, nothingOnDisk).list).toEqual([]);
    expect(liveReservations(null, now, nothingOnDisk)).toEqual({ list: [], changed: false });
  });
  it("adds a name once, however its path is written", () => {
    const first = withReservations([], [a], now);
    expect(withReservations(first, [a, "/Volumes/Media/CFR//a CFR 30.mov"], now)).toHaveLength(1);
  });
  it("is written with the atomic writer", () => {
    const written: string[] = [];
    const fs = {
      openSync: (p: string) => { written.push("open " + p); return 3; }, writeSync: (_fd: number, _b: unknown, _off: number, len: number) => len, fsyncSync: () => {}, closeSync: () => {},
      renameSync: (from: string, to: string) => { written.push("rename -> " + to); }, unlinkSync: () => {},
    };
    writeFileAtomic(fs, namesFiles("/o").write[0], reservationsText([]));
    expect(written[written.length - 1]).toBe("rename -> /o/VFR Fixer Media Encoder outputs.json");
  });
});

describe("names of jobs Media Encoder rejected", () => {
  const jobs = [{ source: "/m/a.mov", output: "/o/a CFR 30.mov" }, { source: "/m/b.mov", output: "/o/b CFR 30.mov" }, { source: "/m/c.mov", output: "/o/c CFR 30.mov" }];
  beforeEach(() => clearQueued());
  it("finds the outputs of rejected jobs only, and keeps a job the answer doesn't mention", () => {
    const r = { queued: ["/m/a.mov"], errors: ["/m/b.mov: Media Encoder didn't take the job."] };
    expect(rejectedOutputs(jobs, r)).toEqual(["/o/b CFR 30.mov"]);
  });
  it("frees them in memory, so a retry takes the plain name", () => {
    reserveOutputs(jobs.map((j) => j.output));
    releaseOutputs(["/o/b CFR 30.mov"]);
    const taken = takenOrQueued(() => false);
    expect(taken("/o/a CFR 30.mov")).toBe(true);
    expect(taken("/o/b CFR 30.mov")).toBe(false);
  });
  it("takes them out of the saved list", () => {
    const list = withReservations([], jobs.map((j) => j.output), new Date());
    expect(withoutReservations(list, ["/o/b CFR 30.mov"]).map((r) => r.path)).toEqual(["/o/a CFR 30.mov", "/o/c CFR 30.mov"]);
  });
});

describe("a names file that can't be read", () => {
  const file = "/o/VFR Fixer Media Encoder outputs.json";
  const now = new Date("2026-12-07T12:00:00Z");
  const a = "/Volumes/Media/CFR/a CFR 30.mov";
  beforeEach(() => clearCopiedAside());
  const fsWith = (read: () => string, log: string[] = []) => ({
    readFileSync: read,
    copyFileSync: (from: string, to: string) => { log.push(`copy ${from} -> ${to}`); },
    constants: { COPYFILE_EXCL: 1 },
  });
  const failing = (code: string) => () => { const e: any = new Error(`${code}: denied`); e.code = code; throw e; };
  it("a missing file is no names, and nothing blocks", () => {
    const r = readReservationFile(fsWith(failing("ENOENT")), file, now, nothingOnDisk);
    expect(r).toEqual({ list: [], changed: false, problem: null });
  });
  it("a file that can't be opened blocks, names the file, and is never marked for writing", () => {
    const r = readReservationFile(fsWith(failing("EACCES")), file, now, nothingOnDisk);
    expect(r.problem).toMatch(/VFR Fixer Media Encoder outputs\.json, in \/o, can't be opened \(EACCES: denied\).*Fixing and Send to Media Encoder are off/);
    expect(r.changed).toBe(false);
  });
  it("corrupt text is copied aside, blocks, and is not marked as changed (so it is never overwritten)", () => {
    const log: string[] = [];
    const r = readReservationFile(fsWith(() => "{not json", log), file, now, nothingOnDisk);
    expect(r.list).toEqual([]);
    expect(r.changed).toBe(false);
    expect(r.problem).toMatch(/VFR Fixer Media Encoder outputs\.json, in \/o, is damaged.*A copy is kept as VFR Fixer Media Encoder outputs damaged .*\.json/);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^copy \/o\/VFR Fixer Media Encoder outputs\.json -> \/o\/VFR Fixer Media Encoder outputs damaged /);
  });
  it("a file that is valid JSON but not a names file counts as damaged too", () => {
    const r = readReservationFile(fsWith(() => JSON.stringify({ version: 1 })), file, now, nothingOnDisk);
    expect(r.problem).toMatch(/is damaged/);
  });
  it("looking again at the same damaged text doesn't make another copy", () => {
    const log: string[] = [];
    const fs = fsWith(() => "{not json", log);
    readReservationFile(fs, file, now, nothingOnDisk);
    const again = readReservationFile(fs, file, now, nothingOnDisk);
    expect(log).toHaveLength(1);
    expect(again.problem).toMatch(/A copy is kept as/);
  });
  it("a good file reads as before", () => {
    const text = reservationsText([{ path: a, reserved: now.toISOString() }]);
    const r = readReservationFile(fsWith(() => text), file, now, nothingOnDisk);
    expect(r.problem).toBeNull();
    expect(r.list.map((x) => x.path)).toEqual([a]);
  });
});

/** A tiny fake disk of files, for the names files in several folders. */
function disk(files: Record<string, string> = {}) {
  const fsLike = {
    readFileSync: (p: string) => { if (p in files) return files[p]; const e: any = new Error("ENOENT"); e.code = "ENOENT"; throw e; },
    copyFileSync: (from: string, to: string) => { files[to] = files[from]; },
    constants: { COPYFILE_EXCL: 1 },
  };
  const read = (folders: string[]) => readFolderReservations(fsLike, folders, new Date("2026-12-07T12:00:00Z"), nothingOnDisk);
  const write = (file: string, text: string) => { files[file] = text; };
  return { files, read, write };
}
const F = "/o/VFR Fixer Media Encoder outputs.json";

describe("reserving names before anything is queued", () => {
  beforeEach(() => { clearQueued(); clearCopiedAside(); });
  const now = new Date("2026-12-07T12:00:00Z");
  it("holds the names in memory and writes the output folder's file, before the caller queues", () => {
    const d = disk();
    const r = reserveFirst(d.read, ["/o/a.mov"], now, d.write);
    expect(r.failed).toBeNull();
    expect(r.saved).toEqual([{ path: "/o/a.mov", reserved: now.toISOString() }]);
    expect(JSON.parse(d.files[F]).outputs[0].path).toBe("/o/a.mov");
    expect(isQueued("/o/a.mov")).toBe(true);
  });
  it("when the file can't be written, says why, holds nothing and leaves the caller nothing to queue", () => {
    const d = disk();
    const r = reserveFirst(d.read, ["/o/a.mov"], now, () => { throw new Error("disk full"); });
    expect(r.failed).toContain("disk full");
    expect(r.failed).toContain("nothing was sent to Media Encoder");
    expect(isQueued("/o/a.mov")).toBe(false);
  });
  it("two projects using one folder see each other's names, with nothing in memory (a restarted panel, or a duplicate project)", () => {
    const d = disk();
    reserveFirst(d.read, ["/o/a CFR 30.mov"], now, d.write);
    clearQueued(); // the panel was closed and reopened, or this is another project's panel
    const held = d.read(["/o"]).list.map((x) => x.path);
    expect(held).toEqual(["/o/a CFR 30.mov"]);
    expect(uniqueOutputs(plans(), takenOrQueued(nothingOnDisk, held)).map((p) => p.output)[0]).not.toBe("/o/a CFR 30.mov");
  });
  it("keeps one file per output folder", () => {
    const d = disk();
    reserveFirst(d.read, ["/o/a.mov", "/p/q/b.mov", "/o/c.mov"], now, d.write);
    expect(Object.keys(d.files).sort()).toEqual(["/o/VFR Fixer Media Encoder outputs.json", "/p/q/VFR Fixer Media Encoder outputs.json"]);
    expect(JSON.parse(d.files[F]).outputs.map((x: any) => x.path)).toEqual(["/o/a.mov", "/o/c.mov"]);
  });
  it("refuses a name another project saved after this one chose it", () => {
    const d = disk({ [F]: reservationsText([{ path: "/o/a.mov", reserved: now.toISOString() }]) });
    const r = reserveFirst(d.read, ["/o/a.mov"], now, d.write);
    expect(r.failed).toMatch(/Another project just took/);
    expect(isQueued("/o/a.mov")).toBe(false);
  });
  it("a names file that has become unreadable stops the reservation and is not written over", () => {
    const d = disk({ [F]: "{not json" });
    const before = d.files[F];
    const r = reserveFirst(d.read, ["/o/a.mov"], now, d.write);
    expect(r.failed).toMatch(/is damaged/);
    expect(d.files[F]).toBe(before);
    expect(isQueued("/o/a.mov")).toBe(false);
  });
  it("a file with one malformed entry blocks and keeps its text, so the old path is not reused", () => {
    const text = JSON.stringify({ outputs: [{ path: "/o/a CFR 30.mov" }] });
    const d = disk({ [F]: text });
    expect(d.read(["/o"]).problem).toMatch(/is damaged/);
    expect(reserveFirst(d.read, ["/o/b.mov"], now, d.write).failed).toMatch(/Nothing was sent/);
    expect(d.files[F]).toBe(text);
  });
  it("freeing rejected names rewrites only the files that held them, and says so when a file is damaged", () => {
    const d = disk();
    reserveFirst(d.read, ["/o/a.mov", "/o/b.mov"], now, d.write);
    expect(freeReserved(d.read, ["/o/b.mov"], d.write)).toBe("");
    expect(JSON.parse(d.files[F]).outputs.map((x: any) => x.path)).toEqual(["/o/a.mov"]);
    d.files[F] = "oops";
    expect(freeReserved(d.read, ["/o/a.mov"], d.write)).toMatch(/couldn't be freed/);
    expect(d.files[F]).toBe("oops");
  });
  it("finds folders for either kind of path", () => {
    expect(outputFolders(["/o/a.mov", "/o/b.mov", "C:\\Out\\c.mov"])).toEqual(["/o", "C:\\Out"]);
    expect(folderOf("/a.mov")).toBe("/");
    // On a Mac a backslash is part of a file name, not a separator.
    expect(folderOf("/Users/me/a\\b.mov")).toBe("/Users/me");
    expect(outputFolders(["/Users/me/a\\b.mov"])).toEqual(["/Users/me"]);
  });
});

describe("the lock on the names files", () => {
  beforeEach(() => { clearQueued(); clearCopiedAside(); });
  const now = new Date("2026-12-07T12:00:00Z");
  const L = "/o/VFR Scanner Media Encoder outputs.lock";
  function memFs(start: Record<string, string> = {}) {
    const files: Record<string, string> = { ...start };
    const fs = {
      writeFileSync: (p: string, t: string, o: any) => {
        if (o && o.flag === "wx" && p in files) throw Object.assign(new Error("exists"), { code: "EEXIST" });
        files[p] = t;
      },
      readFileSync: (p: string) => { if (!(p in files)) throw Object.assign(new Error("none"), { code: "ENOENT" }); return files[p]; },
      unlinkSync: (p: string) => { if (!(p in files)) throw Object.assign(new Error("none"), { code: "ENOENT" }); delete files[p]; },
      renameSync: (a: string, b: string) => { if (!(a in files)) throw Object.assign(new Error("none"), { code: "ENOENT" }); files[b] = files[a]; delete files[a]; },
    };
    return { files, fs };
  }
  const clock = (t0: number) => { const c = { t: t0 }; return { c, now: () => c.t, sleep: (ms: number) => { c.t += ms; } }; };

  it("holds a lock file with a pid and time while it works, and removes it after", () => {
    const m = memFs(); const k = clock(1000);
    const lock = makeFolderLock(m.fs, { now: k.now, sleep: k.sleep, pid: 42, token: () => "T" });
    let seen = "";
    lock(["/o"], () => { seen = m.files[L]; });
    expect(JSON.parse(seen)).toEqual({ pid: 42, time: 1000, token: "T" });
    expect(L in m.files).toBe(false);
  });
  it("removes it when the work throws", () => {
    const m = memFs(); const k = clock(1000);
    const lock = makeFolderLock(m.fs, { now: k.now, sleep: k.sleep });
    expect(() => lock(["/o"], () => { throw new Error("boom"); })).toThrow("boom");
    expect(L in m.files).toBe(false);
  });
  it("waits for a lock another panel holds, then goes ahead when it is released", () => {
    const m = memFs({ [L]: JSON.stringify({ pid: 7, time: 1000 }) }); const k = clock(1000);
    let sleeps = 0;
    const lock = makeFolderLock(m.fs, { now: k.now, sleep: (ms) => { k.sleep(ms); if (++sleeps === 3) delete m.files[L]; } });
    let ran = false;
    lock(["/o"], () => { ran = true; });
    expect(ran).toBe(true);
    expect(sleeps).toBe(3);
  });
  it("gives up with a plain line when the lock stays held, and writes nothing", () => {
    const m = memFs({ [L]: JSON.stringify({ pid: 7, time: 1000 }) }); const k = clock(1000);
    const lock = makeFolderLock(m.fs, { now: k.now, sleep: k.sleep, waitMs: 500 });
    const d = disk();
    const r = reserveFirst(d.read, ["/o/a.mov"], now, d.write, lock);
    expect(r.failed).toMatch(/Nothing was sent to Media Encoder, because another copy of the panel is using the file names in \/o/);
    expect(d.files[F]).toBeUndefined();
    expect(isQueued("/o/a.mov")).toBe(false);
    expect(L in m.files).toBe(true); // not ours, so not removed
  });
  it("takes over a lock older than 2 minutes, and not one younger", () => {
    const old = memFs({ [L]: JSON.stringify({ pid: 7, time: 1000 }) }); const k = clock(1000 + 121000);
    let ran = false;
    makeFolderLock(old.fs, { now: k.now, sleep: k.sleep })(["/o"], () => { ran = true; });
    expect(ran).toBe(true);
    const young = memFs({ [L]: JSON.stringify({ pid: 7, time: 1000 }) }); const k2 = clock(1000 + 119000);
    expect(() => makeFolderLock(young.fs, { now: k2.now, sleep: k2.sleep, waitMs: 300 })(["/o"], () => {})).toThrow(/another copy of the panel/);
  });
  it("the lock file sits in the output folder", () => {
    expect(lockPath("/o")).toBe(L);
  });
  it("reserving takes the lock around the read and the write", () => {
    const m = memFs(); const k = clock(1000);
    const lock = makeFolderLock(m.fs, { now: k.now, sleep: k.sleep });
    const d = disk();
    const lockedDuring: boolean[] = [];
    const r = reserveFirst((f) => { lockedDuring.push(L in m.files); return d.read(f); }, ["/o/a.mov"], now, (f, t) => { lockedDuring.push(L in m.files); d.write(f, t); }, lock);
    expect(r.failed).toBeNull();
    expect(lockedDuring.every(Boolean)).toBe(true);
    expect(L in m.files).toBe(false);
  });
  it("when a later folder can't be written, only this send's names come out of the earlier file; names others added stay", () => {
    const d = disk({ [F]: reservationsText([{ path: "/o/x.mov", reserved: now.toISOString() }]) });
    const write = (file: string, text: string) => {
      if (file.startsWith("/p/")) {
        // another panel adds a name to /o's file meanwhile
        d.files[F] = reservationsText([...JSON.parse(d.files[F]).outputs, { path: "/o/y.mov", reserved: now.toISOString() }]);
        throw new Error("disk full");
      }
      d.write(file, text);
    };
    const r = reserveFirst(d.read, ["/o/a.mov", "/p/b.mov"], now, write);
    expect(r.failed).toContain("disk full");
    expect(JSON.parse(d.files[F]).outputs.map((x: any) => x.path).sort()).toEqual(["/o/x.mov", "/o/y.mov"]);
  });
  it("freeing names reads again under the lock and keeps names others added", () => {
    const m = memFs(); const k = clock(1000);
    const lock = makeFolderLock(m.fs, { now: k.now, sleep: k.sleep });
    const d = disk();
    reserveFirst(d.read, ["/o/a.mov", "/o/b.mov"], now, d.write, lock);
    d.files[F] = reservationsText([...JSON.parse(d.files[F]).outputs, { path: "/o/z.mov", reserved: now.toISOString() }]);
    expect(freeReserved(d.read, ["/o/b.mov"], d.write, lock)).toBe("");
    expect(JSON.parse(d.files[F]).outputs.map((x: any) => x.path)).toEqual(["/o/a.mov", "/o/z.mov"]);
    expect(L in m.files).toBe(false);
  });
});

describe("the locked reservation looks at the disk", () => {
  beforeEach(() => { clearQueued(); clearCopiedAside(); });
  const now = new Date("2026-12-07T12:00:00Z");
  it("refuses an output that exists by now, and holds and writes nothing", () => {
    const d = disk();
    const r = reserveFirst(d.read, ["/o/a.mov", "/o/b.mov"], now, d.write, undefined, (p) => p === "/o/b.mov");
    expect(r.failed).toMatch(/b\.mov.*nothing was sent/);
    expect(isQueued("/o/a.mov")).toBe(false);
    expect(Object.keys(d.files)).toEqual([]);
  });
  it("reserves when nothing is on disk", () => {
    const d = disk();
    expect(reserveFirst(d.read, ["/o/a.mov"], now, d.write, undefined, () => false).failed).toBeNull();
  });
});

describe("no empty names file beside files Media Encoder never touched", () => {
  beforeEach(() => { clearQueued(); clearCopiedAside(); });
  it("an FFmpeg run holds its name while it encodes, and giving it back removes the file", () => {
    const d = disk();
    const fsLike = { existsSync: (p: string) => p in d.files, unlinkSync: (p: string) => { delete d.files[p]; } };
    const w = (file: string, text: string) => writeNamesFile(fsLike, d.write, file, text);
    expect(reserveForEncode(d.read, "/o/a CFR 30.mov", new Date("2026-12-07T12:00:00Z"), w)).toBeNull();
    expect(F in d.files).toBe(true);
    releaseAfterEncode(d.read, ["/o/a CFR 30.mov"], w);
    expect(F in d.files).toBe(false);
  });
  it("a file that still holds a name is written as before", () => {
    const d = disk();
    const fsLike = { existsSync: (p: string) => p in d.files, unlinkSync: (p: string) => { delete d.files[p]; } };
    const w = (file: string, text: string) => writeNamesFile(fsLike, d.write, file, text);
    reserveForEncode(d.read, "/o/a CFR 30.mov", new Date("2026-12-07T12:00:00Z"), w);
    reserveForEncode(d.read, "/o/b CFR 30.mov", new Date("2026-12-07T12:00:00Z"), w);
    releaseAfterEncode(d.read, ["/o/a CFR 30.mov"], w);
    expect(JSON.parse(d.files[F]).outputs.map((r: any) => r.path)).toEqual(["/o/b CFR 30.mov"]);
  });
});

describe("the names file goes once the FFmpeg run's file is made (Windows and Mac check, 0.70)", () => {
  // Real files in a temp folder, read and written the way ConformPanel does: the run's own file is on disk when its name is given back.
  let dir = "";
  beforeEach(() => { clearQueued(); clearCopiedAside(); dir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), "vfr-names-")); });
  afterEach(() => { nodeFs.rmSync(dir, { recursive: true, force: true }); });
  const now = new Date("2026-12-07T12:00:00Z");
  const read = (folders: string[]) => readFolderReservations(nodeFs as any, folders, new Date(), (p) => nodeFs.existsSync(p));
  const write = (file: string, text: string) => writeNamesFile(nodeFs, (f, t) => writeFileAtomic(nodeFs, f, t), file, text);
  const lock = () => makeFolderLock(nodeFs as any);
  const oldF = () => nodePath.join(dir, "VFR Scanner Media Encoder outputs.json");
  const newF = () => nodePath.join(dir, "VFR Fixer Media Encoder outputs.json");
  const paths = (f: string) => JSON.parse(nodeFs.readFileSync(f, "utf8")).outputs.map((x: any) => x.path);
  /** Holds the name, makes the file the way FFmpeg would, then gives the name back. */
  const run = () => {
    const out = nodePath.join(dir, "clip CFR 30.mov");
    expect(reserveForEncode(read, out, now, write, lock())).toBeNull();
    expect(isQueued(out)).toBe(true);
    nodeFs.writeFileSync(out, "made");
    expect(releaseAfterEncode(read, [out], write, lock())).toBe("");
    expect(isQueued(out)).toBe(false);
  };
  const left = () => nodeFs.readdirSync(dir).filter((n) => n.endsWith(".json") || n.endsWith(".lock") || n.endsWith(".tmp")).sort();

  it("a folder with no names file: the new one is made for the run and gone after", () => {
    run();
    expect(left()).toEqual([]);
  });
  it("a folder with only the old file: it is used for the run and gone after", () => {
    nodeFs.writeFileSync(oldF(), reservationsText([{ path: nodePath.join(dir, "done.mov"), reserved: now.toISOString() }]));
    nodeFs.writeFileSync(nodePath.join(dir, "done.mov"), "made earlier");
    run();
    expect(left()).toEqual([]);
  });
  it("a folder with both files: both are gone after", () => {
    nodeFs.writeFileSync(oldF(), reservationsText([{ path: nodePath.join(dir, "done.mov"), reserved: now.toISOString() }]));
    nodeFs.writeFileSync(newF(), reservationsText([{ path: nodePath.join(dir, "done.mov"), reserved: now.toISOString() }]));
    nodeFs.writeFileSync(nodePath.join(dir, "done.mov"), "made earlier");
    run();
    expect(left()).toEqual([]);
  });
  it("a name another panel still holds stays, in each file there, and only the run's name goes", () => {
    const other = nodePath.join(dir, "other CFR 30.mov");
    nodeFs.writeFileSync(oldF(), reservationsText([{ path: other, reserved: now.toISOString() }]));
    nodeFs.writeFileSync(newF(), reservationsText([{ path: other, reserved: now.toISOString() }]));
    run();
    expect(left()).toEqual(["VFR Fixer Media Encoder outputs.json", "VFR Scanner Media Encoder outputs.json"]);
    expect(paths(oldF())).toEqual([other]);
    expect(paths(newF())).toEqual([other]);
  });
  it("when sending fails partway, names whose files have appeared leave the files that were written", () => {
    const second = nodePath.join(dir, "second");
    nodeFs.mkdirSync(second);
    const done = nodePath.join(dir, "done.mov");
    nodeFs.writeFileSync(newF(), reservationsText([{ path: done, reserved: now.toISOString() }]));
    nodeFs.writeFileSync(done, "made earlier");
    const failing = (file: string, text: string) => { if (file.startsWith(second)) throw new Error("read-only"); write(file, text); };
    const r = reserveFirst(read, [nodePath.join(dir, "a.mov"), nodePath.join(second, "b.mov")], now, failing, lock());
    expect(r.failed).toMatch(/couldn't be saved/);
    expect(left()).toEqual([]);
  });
});

describe("the names file after the rename to VFR Fixer (0.70)", () => {
  beforeEach(() => { clearQueued(); clearCopiedAside(); });
  const now = new Date("2026-12-07T12:00:00Z");
  const OLDF = "/o/VFR Scanner Media Encoder outputs.json";
  const NEWF = "/o/VFR Fixer Media Encoder outputs.json";
  const held = (path: string, reserved = now.toISOString()) => ({ path, reserved });
  it("a new folder gets the new name; the lock keeps the earlier build's name, so both builds take the same one", () => {
    expect(namesFiles("/o")).toEqual({ read: [OLDF, NEWF], write: [NEWF], lock: "/o/VFR Scanner Media Encoder outputs.lock" });
    expect(lockPath("/o")).toBe("/o/VFR Scanner Media Encoder outputs.lock");
  });
  it("on Windows the names keep the folder's backslashes", () => {
    expect(namesFiles("C:\\Out", (p) => p === "C:\\Out\\VFR Scanner Media Encoder outputs.json")).toEqual({
      read: ["C:\\Out\\VFR Scanner Media Encoder outputs.json", "C:\\Out\\VFR Fixer Media Encoder outputs.json"],
      write: ["C:\\Out\\VFR Scanner Media Encoder outputs.json"],
      lock: "C:\\Out\\VFR Scanner Media Encoder outputs.lock",
    });
    expect(namesFiles("C:\\Out\\").write).toEqual(["C:\\Out\\VFR Fixer Media Encoder outputs.json"]);
  });
  it("names in an old file are still held, and new names go to that file, with no second file made", () => {
    const d = disk({ [OLDF]: reservationsText([held("/o/a.mov")]) });
    expect(d.read(["/o"]).list.map((x) => x.path)).toEqual(["/o/a.mov"]);
    expect(reserveFirst(d.read, ["/o/a.mov"], now, d.write).failed).toMatch(/Another project just took/);
    expect(reserveFirst(d.read, ["/o/b.mov"], now, d.write).failed).toBeNull();
    expect(Object.keys(d.files)).toEqual([OLDF]);
    expect(JSON.parse(d.files[OLDF]).outputs.map((x: any) => x.path)).toEqual(["/o/a.mov", "/o/b.mov"]);
  });
  it("with both files there, the names of both count, and each file is written with all of them", () => {
    const d = disk({ [OLDF]: reservationsText([held("/o/old.mov", "2026-12-07T10:00:00.000Z")]), [NEWF]: reservationsText([held("/o/new.mov", "2026-12-07T11:00:00.000Z")]) });
    const r = d.read(["/o"]);
    expect(r.list.map((x) => x.path)).toEqual(["/o/old.mov", "/o/new.mov"]);
    expect(r.files[0].targets).toEqual([OLDF, NEWF]);
    expect(r.files[0].changed).toBe(true);
    expect(reserveFirst(d.read, ["/o/old.mov"], now, d.write).failed).toMatch(/Another project just took/);
    expect(reserveFirst(d.read, ["/o/c.mov"], now, d.write).failed).toBeNull();
    const paths = (f: string) => JSON.parse(d.files[f]).outputs.map((x: any) => x.path);
    expect(paths(OLDF)).toEqual(["/o/old.mov", "/o/new.mov", "/o/c.mov"]);
    expect(paths(NEWF)).toEqual(paths(OLDF));
    // A freed name leaves both files.
    expect(freeReserved(d.read, ["/o/old.mov"], d.write)).toBe("");
    expect(paths(OLDF)).toEqual(["/o/new.mov", "/o/c.mov"]);
    expect(paths(NEWF)).toEqual(["/o/new.mov", "/o/c.mov"]);
  });
  it("a damaged old file blocks the folder even when the new one reads fine", () => {
    const d = disk({ [OLDF]: "{not json", [NEWF]: reservationsText([]) });
    expect(d.read(["/o"]).problem).toMatch(/VFR Scanner Media Encoder outputs\.json, in \/o, is damaged/);
  });
});
