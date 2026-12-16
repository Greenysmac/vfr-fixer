/**
 * runConform with a stand-in FFmpeg: a failed or stopped encode removes only the file it wrote,
 * never a file another writer put at the output path during the run.
 */
import { describe, it, expect, afterEach } from "vitest";
import { createRequire } from "module";
import { EventEmitter } from "events";
import { runConform, probeSource } from "./ffmpeg";
import { rateByLabel } from "../../shared/conform/rates";

const real = createRequire(import.meta.url);
const fs = real("fs");
const os = real("os");
const path = real("path");

/** A Node require whose child_process.spawn runs `script` instead of FFmpeg. */
function fakeReq(script: (outFile: string, child: any) => void, fsOverride?: any) {
  return (m: string) => {
    if (m === "fs" && fsOverride) return fsOverride;
    if (m !== "child_process") return real(m);
    return {
      spawn: (_bin: string, args: string[]) => {
        const child: any = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => setTimeout(() => child.emit("close", 255), 0);
        setTimeout(() => script(args[args.length - 1], child), 0);
        return child;
      },
    };
  };
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-cleanup-"));
afterEach(() => { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); });
const job = (output: string) => ({ source: "/in/a.mp4", output, rate: { ...rateByLabel("30")!, from: "average" as const }, container: "mov" as const, codec: "prores" as const, format: "10bit422" as const });

describe("a failed encode cleans up only its own file", () => {
  it("leaves a file another writer made at the output path during a failed run", async () => {
    const out = path.join(dir, "a CFR 30.mov");
    const h = runConform(fakeReq((written, child) => {
      fs.writeFileSync(written, "partial");
      fs.writeFileSync(out, "media encoder's file");
      child.stderr.emit("data", "Conversion failed!\n");
      child.emit("close", 1);
    }), "ffmpeg", job(out), () => {});
    const r = await h.done;
    expect(r.ok).toBe(false);
    expect(fs.readFileSync(out, "utf8")).toBe("media encoder's file");
    expect(fs.readdirSync(dir)).toEqual(["a CFR 30.mov"]);
  });
  it("leaves it on Stop too", async () => {
    const out = path.join(dir, "b CFR 30.mov");
    const h = runConform(fakeReq((written) => {
      fs.writeFileSync(written, "partial");
      fs.writeFileSync(out, "someone else's");
      h.cancel();
    }), "ffmpeg", job(out), () => {});
    expect((await h.done).error).toBe("Stopped.");
    expect(fs.readFileSync(out, "utf8")).toBe("someone else's");
    expect(fs.readdirSync(dir)).toEqual(["b CFR 30.mov"]);
  });
  it("a finished encode never replaces a file that appeared meanwhile, and keeps its own under the private name", async () => {
    const out = path.join(dir, "c CFR 30.mov");
    let written = "";
    const r = await runConform(fakeReq((w, child) => {
      written = w;
      fs.writeFileSync(w, "ours");
      fs.writeFileSync(out, "theirs");
      child.emit("close", 0);
    }), "ffmpeg", job(out), () => {}).done;
    expect(r.ok).toBe(false);
    expect(r.error).toContain(written);
    expect(fs.readFileSync(out, "utf8")).toBe("theirs");
    expect(fs.readFileSync(written, "utf8")).toBe("ours");
  });
  it("a finished encode lands at the output path and leaves no private file", async () => {
    const out = path.join(dir, "d CFR 30.mov");
    let written = "";
    const r = await runConform(fakeReq((w, child) => { written = w; fs.writeFileSync(w, "ours"); child.emit("close", 0); }), "ffmpeg", job(out), () => {}).done;
    expect(r).toEqual({ ok: true, error: null });
    expect(written).not.toBe(out);
    expect(written.endsWith(".mov")).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(["d CFR 30.mov"]);
  });
  it("refuses without starting FFmpeg when the output is already there", async () => {
    const out = path.join(dir, "e CFR 30.mov");
    fs.writeFileSync(out, "old");
    let started = false;
    const r = await runConform(fakeReq(() => { started = true; }), "ffmpeg", job(out), () => {}).done;
    expect(r.ok).toBe(false);
    expect(started).toBe(false);
    expect(fs.readFileSync(out, "utf8")).toBe("old");
  });
});

describe("a drive without hard links", () => {
  /** The real fs on a drive with no hard links, whose existsSync doesn't see the other writer's file yet. */
  const exfat = (hidden: string) => {
    const f = Object.create(fs);
    f.linkSync = () => { const e: any = new Error("not supported"); e.code = "EPERM"; throw e; };
    const exists = fs.existsSync;
    f.existsSync = (p: string) => (p === hidden ? false : exists(p));
    return f;
  };
  it("never replaces a file another writer created after the last look at the name", async () => {
    const out = path.join(dir, "f CFR 30.mov");
    let written = "";
    const r = await runConform(fakeReq((w, child) => {
      written = w;
      fs.writeFileSync(w, "ours");
      fs.writeFileSync(out, "theirs");
      child.emit("close", 0);
    }, exfat(out)), "ffmpeg", job(out), () => {}).done;
    expect(r.ok).toBe(false);
    expect(r.error).toContain(written);
    expect(fs.readFileSync(out, "utf8")).toBe("theirs");
    expect(fs.readFileSync(written, "utf8")).toBe("ours");
  });
  it("still lands a finished encode at a free name", async () => {
    const out = path.join(dir, "g CFR 30.mov");
    const r = await runConform(fakeReq((w, child) => { fs.writeFileSync(w, "ours"); child.emit("close", 0); }, exfat("")), "ffmpeg", job(out), () => {}).done;
    expect(r).toEqual({ ok: true, error: null });
    expect(fs.readFileSync(out, "utf8")).toBe("ours");
    expect(fs.readdirSync(dir)).toEqual(["g CFR 30.mov"]);
  });
});

describe("probing a source", () => {
  const probeWith = (script: (child: any) => void) => probeSource(fakeReq((_o, child) => script(child)), "ffmpeg", "/in/a.mov");
  it("reads a file FFmpeg describes, even though ffmpeg -i exits with code 1", async () => {
    const r = await probeWith((c) => { c.stderr.emit("data", "  Stream #0:0: Video: prores, yuva444p12le, 320x240\n  Stream #0:1: Audio: pcm_s16le, 48000 Hz\n"); c.emit("close", 1); });
    expect(r).toEqual({ alpha: true, audioCodecs: ["pcm_s16le"], dropped: [], streamRate: null });
  });
  it("marks a probe failed when FFmpeg can't open the file (exit 1, no streams)", async () => {
    const r = await probeWith((c) => { c.stderr.emit("data", "/in/a.mov: Invalid data found when processing input\n"); c.emit("close", 1); });
    expect(r.failed).toBe(true);
    expect(r.alpha).toBe(false);
  });
  it("marks a probe failed when FFmpeg doesn't start", async () => {
    expect((await probeWith((c) => c.emit("error", new Error("spawn ENOENT")))).failed).toBe(true);
  });
  it("marks a probe failed when it was killed", async () => {
    expect((await probeWith((c) => c.emit("close", null))).failed).toBe(true);
  });
});
