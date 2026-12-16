import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { pickerStart, withProbeFolder } from "./useMachine";

const req = createRequire(import.meta.url);

describe("pickerStart", () => {
  it("opens at This computer on Windows", () => {
    expect(pickerStart("win")).toBe("::{20D04FE0-3AEA-1069-A2D8-08002B30309D}");
  });

  it("opens at /Volumes on the Mac", () => {
    expect(pickerStart("mac")).toBe("/Volumes");
  });
});

describe("withProbeFolder", () => {
  it("gives each call its own folder, named for the process, and removes it afterwards", async () => {
    const fs = req("fs");
    const seen: string[] = [];
    await Promise.all([0, 1].map(() => withProbeFolder(req, async (dir) => {
      seen.push(dir);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(dir + "/probe.mov", "x");
    })));
    expect(seen[0]).not.toBe(seen[1]);
    for (const d of seen) {
      expect(d).toContain(`vfr-scanner-probe-${process.pid}-`);
      expect(fs.existsSync(d)).toBe(false);
    }
  });
  it("removes the folder when the probe fails, and passes the error on", async () => {
    const fs = req("fs");
    let dir = "";
    await expect(withProbeFolder(req, async (d) => { dir = d; fs.mkdirSync(d, { recursive: true }); throw new Error("no ffmpeg"); })).rejects.toThrow("no ffmpeg");
    expect(fs.existsSync(dir)).toBe(false);
  });
});
