/** moveIntoPlace and writeFileAtomic on a real folder, with hard links switched off where a drive has none. */
import { describe, it, expect, afterEach } from "vitest";
import { createRequire } from "module";
import { moveIntoPlace } from "./place";
import { writeFileAtomic } from "./atomic-write";

const real = createRequire(import.meta.url);
const fs = real("fs");
const os = real("os");
const path = real("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-place-"));
afterEach(() => { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); });

/** The real fs, but on a drive without hard links, and with a hook that runs right before each rename. */
function noLinks(beforeRename: (to: string) => void = () => {}) {
  const calls: string[] = [];
  const wrapped = Object.create(fs);
  wrapped.linkSync = () => { const e: any = new Error("not supported"); e.code = "EPERM"; throw e; };
  wrapped.renameSync = (a: string, b: string) => { calls.push(`rename ${path.basename(a)} -> ${path.basename(b)}`); beforeRename(b); return fs.renameSync(a, b); };
  return { fs: wrapped, calls };
}

describe("moving a finished file into place", () => {
  it("with hard links: lands at the name and leaves no private file", () => {
    fs.writeFileSync(path.join(dir, "a.partial"), "ours");
    expect(moveIntoPlace(fs, path.join(dir, "a.partial"), path.join(dir, "a.mov"))).toEqual({ ok: true });
    expect(fs.readdirSync(dir)).toEqual(["a.mov"]);
  });
  it("with hard links: a taken name is left alone", () => {
    fs.writeFileSync(path.join(dir, "a.partial"), "ours");
    fs.writeFileSync(path.join(dir, "a.mov"), "theirs");
    const r = moveIntoPlace(fs, path.join(dir, "a.partial"), path.join(dir, "a.mov"));
    expect(r).toMatchObject({ ok: false, taken: true });
    expect(fs.readFileSync(path.join(dir, "a.mov"), "utf8")).toBe("theirs");
    expect(fs.readFileSync(path.join(dir, "a.partial"), "utf8")).toBe("ours");
  });
  it("without hard links: lands at a free name by reserving it first", () => {
    const { fs: nl, calls } = noLinks();
    fs.writeFileSync(path.join(dir, "b.partial"), "ours");
    expect(moveIntoPlace(nl, path.join(dir, "b.partial"), path.join(dir, "b.mov"))).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(dir, "b.mov"), "utf8")).toBe("ours");
    expect(fs.readdirSync(dir)).toEqual(["b.mov"]);
    expect(calls).toEqual(["rename b.partial -> b.mov"]);
  });
  it("without hard links: a file that appeared after any look at the name is not replaced", () => {
    const { fs: nl, calls } = noLinks();
    fs.writeFileSync(path.join(dir, "c.partial"), "ours");
    fs.writeFileSync(path.join(dir, "c.mov"), "theirs"); // made by another writer; existsSync would have said no a moment ago
    const r = moveIntoPlace(nl, path.join(dir, "c.partial"), path.join(dir, "c.mov"));
    expect(r).toMatchObject({ ok: false, taken: true });
    expect(calls).toEqual([]);
    expect(fs.readFileSync(path.join(dir, "c.mov"), "utf8")).toBe("theirs");
    expect(fs.readFileSync(path.join(dir, "c.partial"), "utf8")).toBe("ours");
  });
  it("without hard links: a failed rename removes only its own placeholder", () => {
    const { fs: nl } = noLinks();
    nl.renameSync = () => { throw new Error("disk went away"); };
    fs.writeFileSync(path.join(dir, "d.partial"), "ours");
    const r = moveIntoPlace(nl, path.join(dir, "d.partial"), path.join(dir, "d.mov"));
    expect(r).toMatchObject({ ok: false, taken: false });
    expect(fs.readdirSync(dir)).toEqual(["d.partial"]);
  });
});

describe("writing a small file atomically", () => {
  it("replaces the old file and leaves no temp file", () => {
    fs.writeFileSync(path.join(dir, "r.json"), "old");
    writeFileAtomic(fs, path.join(dir, "r.json"), "new");
    expect(fs.readFileSync(path.join(dir, "r.json"), "utf8")).toBe("new");
    expect(fs.readdirSync(dir)).toEqual(["r.json"]);
  });
  it("keeps the old file and removes the temp file when the write fails partway", () => {
    fs.writeFileSync(path.join(dir, "r.json"), "old");
    const bad = Object.create(fs);
    bad.writeSync = (fd: number, text: string) => { fs.writeSync(fd, text.slice(0, 2)); throw new Error("disk full"); };
    expect(() => writeFileAtomic(bad, path.join(dir, "r.json"), "new and longer")).toThrow("disk full");
    expect(fs.readFileSync(path.join(dir, "r.json"), "utf8")).toBe("old");
    expect(fs.readdirSync(dir)).toEqual(["r.json"]);
  });
  it("keeps the old file when the rename fails, and when the flush fails", () => {
    fs.writeFileSync(path.join(dir, "r.json"), "old");
    for (const which of ["renameSync", "fsyncSync"]) {
      const bad = Object.create(fs);
      bad[which] = () => { throw new Error("no " + which); };
      expect(() => writeFileAtomic(bad, path.join(dir, "r.json"), "new")).toThrow("no " + which);
      expect(fs.readFileSync(path.join(dir, "r.json"), "utf8")).toBe("old");
      expect(fs.readdirSync(dir)).toEqual(["r.json"]);
    }
  });
});

describe("the panels write the relink record atomically", () => {
  const read = (f: string) => fs.readFileSync(path.resolve(__dirname, "../main", f), "utf8");
  it("ConformPanel and PutBackPanel both use writeFileAtomic for the record, not writeFileSync", () => {
    for (const f of ["ConformPanel.tsx", "PutBackPanel.tsx"]) {
      const src = read(f);
      expect(src).toMatch(/writeRecord: \(\w+, \w+\) => writeFileAtomic\(fs, \w+, \w+\)/);
      expect(src).not.toMatch(/writeRecord:[^\n]*writeFileSync/);
    }
  });
});

describe("writeFileAtomic with short writes", () => {
  it("writes every byte when writeSync takes only part of each call", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-atomic-"));
    try {
      const target = path.join(d, "r.json");
      fs.writeFileSync(target, "old");
      const short = Object.assign(Object.create(fs), { writeSync: (fd: number, b: string | Buffer, off: number, len: number) => {
        const buf = typeof b === "string" ? Buffer.from(b) : b;
        return fs.writeSync(fd, buf, typeof b === "string" ? 0 : off, Math.min(typeof b === "string" ? buf.length : len, 3));
      } });
      writeFileAtomic(short, target, "0123456789 and some more text, with é");
      expect(fs.readFileSync(target, "utf8")).toBe("0123456789 and some more text, with é");
      expect(fs.readdirSync(d)).toEqual(["r.json"]);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  it("keeps the old file and removes the temp file when a write makes no progress", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-atomic-"));
    try {
      const target = path.join(d, "r.json");
      fs.writeFileSync(target, "old");
      const stuck = Object.assign(Object.create(fs), { writeSync: () => 0 });
      expect(() => writeFileAtomic(stuck, target, "new text")).toThrow();
      expect(fs.readFileSync(target, "utf8")).toBe("old");
      expect(fs.readdirSync(d)).toEqual(["r.json"]);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
});
