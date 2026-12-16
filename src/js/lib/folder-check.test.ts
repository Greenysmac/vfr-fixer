import { describe, it, expect } from "vitest";
import { folderProblem } from "./folder-check";

// A fake file system: the folders and files it holds, and which folders refuse writes.
function fakeReq(opts: { denyMkdir?: boolean; denyWrite?: boolean; fullDisk?: boolean } = {}) {
  const files = new Set<string>();
  const dirs = new Set<string>();
  const err = (code: string) => Object.assign(new Error(code), { code });
  const fs = {
    mkdirSync: (d: string) => { if (opts.denyMkdir) throw err("EACCES"); dirs.add(d); },
    writeFileSync: (f: string) => { if (opts.denyWrite) throw err("EPERM"); if (opts.fullDisk) throw err("ENOSPC"); files.add(f); },
    unlinkSync: (f: string) => { files.delete(f); },
  };
  const req = (m: string) => (m === "fs" ? fs : m === "path" ? { join: (...p: string[]) => p.join("/") } : { pid: 1 });
  return { req, files, dirs };
}

describe("can the new media go in this folder", () => {
  it("makes the folder, writes a test file and removes it", () => {
    const f = fakeReq();
    expect(folderProblem(f.req, "/Volumes/Card/CFR")).toBeNull();
    expect(f.dirs.has("/Volumes/Card/CFR")).toBe(true);
    expect(f.files.size).toBe(0);
  });
  it("says so in plain words when the folder can't be made", () => {
    expect(folderProblem(fakeReq({ denyMkdir: true }).req, "/VFR Scanner CFR")).toBe("no permission to write there");
  });
  it("says so when it can be made but not written to, or the disk is full", () => {
    expect(folderProblem(fakeReq({ denyWrite: true }).req, "/Users/CFR conform")).toBe("no permission to write there");
    expect(folderProblem(fakeReq({ fullDisk: true }).req, "/x")).toBe("the disk is full");
  });
});
