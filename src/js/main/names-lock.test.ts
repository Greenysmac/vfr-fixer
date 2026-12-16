/** FFmpeg outputs held in the locked names file, the clean-up write under the lock, and Stop during Media Encoder preparation. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { reserveForEncode, releaseAfterEncode, cleanReservationFiles, reserveFirst, readFolderReservations, makeFolderLock, namesFiles, reservationsText, clearQueued, lockPath } from "./media-encoder";
import { stopButton, STOPPED_ME_LINE } from "./conform-lines";

let dir = "";
const exists = (p: string) => fs.existsSync(p);
const read = (folders: string[]) => readFolderReservations(fs as any, folders, new Date(), exists);
const write = (file: string, text: string) => fs.writeFileSync(file, text);
const saved = () => JSON.parse(fs.readFileSync(namesFiles(dir).write[0], "utf8")).outputs.map((o: any) => o.path);

afterEach(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp folder */ } });
beforeEach(() => {
  clearQueued();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-names-"));
});

describe("an FFmpeg output's name is held while it encodes", () => {
  it("is saved in the folder's names file, so Media Encoder can't be given the same path", () => {
    const out = path.join(dir, "clip CFR 30.mov");
    expect(reserveForEncode(read, out, new Date(), write, makeFolderLock(fs as any))).toBeNull();
    expect(saved()).toEqual([out]);
    const me = reserveFirst(read, [out], new Date(), write, makeFolderLock(fs as any));
    expect(me.failed).toContain("Another project just took one of these file names");
  });
  it("is refused when Media Encoder already holds the name", () => {
    const out = path.join(dir, "clip CFR 30.mov");
    expect(reserveFirst(read, [out], new Date(), write, makeFolderLock(fs as any)).failed).toBeNull();
    expect(reserveForEncode(read, out, new Date(), write, makeFolderLock(fs as any))).toContain("Another project just took this file name");
  });
  it("takes the folder lock for the write, and gives it back", () => {
    const out = path.join(dir, "clip CFR 30.mov");
    let lockedDuringWrite = false;
    reserveForEncode(read, out, new Date(), (f, t) => { lockedDuringWrite = fs.existsSync(lockPath(dir)); write(f, t); }, makeFolderLock(fs as any));
    expect(lockedDuringWrite).toBe(true);
    expect(fs.existsSync(lockPath(dir))).toBe(false);
  });
  it("is given back after the run, leaving other panels' names", () => {
    const mine = path.join(dir, "a CFR 30.mov");
    const theirs = path.join(dir, "b CFR 30.mov");
    reserveForEncode(read, mine, new Date(), write, makeFolderLock(fs as any));
    reserveFirst(read, [theirs], new Date(), write, makeFolderLock(fs as any));
    releaseAfterEncode(read, [mine], write, makeFolderLock(fs as any));
    expect(saved()).toEqual([theirs]);
    expect(reserveFirst(read, [mine], new Date(), write, makeFolderLock(fs as any)).failed).toBeNull();
  });
  it("says why when the lock can't be taken, and writes nothing", () => {
    const out = path.join(dir, "clip CFR 30.mov");
    fs.writeFileSync(lockPath(dir), JSON.stringify({ pid: 1, time: Date.now() }));
    const line = reserveForEncode(read, out, new Date(), write, makeFolderLock(fs as any, { waitMs: 0 }));
    expect(line).toContain("Nothing was written");
    expect(fs.existsSync(namesFiles(dir).write[0])).toBe(false);
  });
});

describe("cleaning the names file", () => {
  it("keeps a name another panel added after this panel looked", () => {
    const done = path.join(dir, "done.mov");
    const pending = path.join(dir, "pending.mov");
    const late = path.join(dir, "late.mov");
    const when = new Date().toISOString();
    fs.writeFileSync(namesFiles(dir).write[0], reservationsText([{ path: done, reserved: when }, { path: pending, reserved: when }]));
    fs.writeFileSync(done, "x");
    const seen = read([dir]);
    expect(seen.files[0].changed).toBe(true);
    // Another panel takes the lock and adds its name before this panel's write.
    fs.writeFileSync(namesFiles(dir).write[0], reservationsText([{ path: done, reserved: when }, { path: pending, reserved: when }, { path: late, reserved: when }]));
    cleanReservationFiles(read, seen, write, makeFolderLock(fs as any));
    expect(saved()).toEqual([pending, late]);
  });
  it("writes under the folder lock", () => {
    const done = path.join(dir, "done.mov");
    fs.writeFileSync(namesFiles(dir).write[0], reservationsText([{ path: done, reserved: new Date().toISOString() }]));
    fs.writeFileSync(done, "x");
    let locked = false;
    cleanReservationFiles(read, read([dir]), (f, t) => { locked = fs.existsSync(lockPath(dir)); write(f, t); }, makeFolderLock(fs as any));
    expect(locked).toBe(true);
    expect(saved()).toEqual([]);
  });
  it("does nothing, and doesn't lock, when no name has a file yet", () => {
    fs.writeFileSync(namesFiles(dir).write[0], reservationsText([{ path: path.join(dir, "p.mov"), reserved: new Date().toISOString() }]));
    let locks = 0;
    cleanReservationFiles(read, read([dir]), write, ((_f: string[], fn: () => any) => { locks++; return fn(); }) as any);
    expect(locks).toBe(0);
  });
  it("leaves the file alone when the lock can't be taken", () => {
    const done = path.join(dir, "done.mov");
    fs.writeFileSync(namesFiles(dir).write[0], reservationsText([{ path: done, reserved: new Date().toISOString() }]));
    fs.writeFileSync(done, "x");
    const seen = read([dir]);
    fs.writeFileSync(lockPath(dir), JSON.stringify({ pid: 1, time: Date.now() }));
    cleanReservationFiles(read, seen, write, makeFolderLock(fs as any, { waitMs: 0 }));
    expect(saved()).toEqual([done]);
  });
});

describe("Stop while Media Encoder is being prepared", () => {
  it("is shown and works before any job is queued", () => {
    expect(stopButton(true, "media-encoder-prep")).toEqual({ show: true, enabled: true });
  });
  it("is hidden once jobs are being queued", () => {
    expect(stopButton(true, "media-encoder").show).toBe(false);
  });
  it("still works for conforming, and is off while the project changes", () => {
    expect(stopButton(true, "encoding")).toEqual({ show: true, enabled: true });
    expect(stopButton(true, "project")).toEqual({ show: true, enabled: false });
    expect(stopButton(false, null).show).toBe(false);
  });
  it("ends with a line that says nothing was sent", () => {
    expect(STOPPED_ME_LINE).toBe("Stopped. Nothing was sent to Media Encoder.");
  });
});

describe("the folder lock's stale takeover", () => {
  const staleText = JSON.stringify({ pid: 1, time: Date.now() - 10 * 60 * 1000, token: "old" });
  const liveText = () => JSON.stringify({ pid: 2, time: Date.now(), token: "B" });
  it("takes over a stale lock and leaves no lock behind", () => {
    fs.writeFileSync(lockPath(dir), staleText);
    let ran = false;
    makeFolderLock(fs as any)([dir], () => { ran = true; });
    expect(ran).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
  it("doesn't remove a live lock another panel took in the moment between the stale check and the takeover", () => {
    fs.writeFileSync(lockPath(dir), staleText);
    // Panel B takes over and writes its own lock just before this panel's takeover step runs.
    const racing = Object.assign(Object.create(fs), {
      renameSync: (a: string, b: string) => {
        if (a === lockPath(dir) && !fs.existsSync(`${a}.b-done`)) { fs.writeFileSync(`${a}.b-done`, ""); fs.writeFileSync(a, liveText()); }
        fs.renameSync(a, b);
      },
    });
    let ran = false;
    expect(() => makeFolderLock(racing, { waitMs: 0 })([dir], () => { ran = true; })).toThrow(/another copy of the panel/);
    expect(ran).toBe(false);
    expect(JSON.parse(fs.readFileSync(lockPath(dir), "utf8")).token).toBe("B");
  });
  it("gives the lock back only while it still holds this panel's token", () => {
    makeFolderLock(fs as any)([dir], () => { fs.writeFileSync(lockPath(dir), liveText()); });
    expect(JSON.parse(fs.readFileSync(lockPath(dir), "utf8")).token).toBe("B");
  });
});
