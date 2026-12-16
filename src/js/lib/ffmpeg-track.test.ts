import { describe, it, expect } from "vitest";
import { EventEmitter } from "events";
import { probeSource, addMetadataTracks } from "./ffmpeg";

// A child process that runs until it is killed, then closes with no exit code (as a killed process does).
function hangingSpawn() {
  const spawned: any[] = [];
  const cp = {
    spawn: () => {
      const child: any = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.killed = false;
      child.kill = () => { child.killed = true; setTimeout(() => child.emit("close", null), 0); };
      spawned.push(child);
      return child;
    },
  };
  return { req: (m: string) => (m === "child_process" ? cp : {}), spawned };
}

describe("Stop can reach the helper processes", () => {
  it("hands each probe's child process to the caller, and a kill ends the probe as failed", async () => {
    const { req, spawned } = hangingSpawn();
    const seen: any[] = [];
    const p = probeSource(req, "ffmpeg", "/m/a.mp4", (c) => seen.push(c));
    expect(seen).toHaveLength(1);
    seen[0].kill();
    expect(await p).toEqual({ alpha: false, audioCodecs: null, failed: true });
    expect(spawned[0].killed).toBe(true);
  });
  it("does the same for the metadata helper, which ends with a line instead of ok", async () => {
    const { req } = hangingSpawn();
    const seen: any[] = [];
    const p = addMetadataTracks(req, "/bin/vfr-addmeta", "/e.mov", "/s.mov", "/f.mov", (c) => seen.push(c));
    expect(seen).toHaveLength(1);
    seen[0].kill();
    expect(await p).toBe("the metadata step failed");
  });
});
