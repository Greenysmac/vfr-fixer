import { describe, it, expect, afterEach } from "vitest";
import { sendToMediaEncoder } from "./ppro";

const g = globalThis as any;

function stubEncoder() {
  const calls: string[] = [];
  g.app = { encoder: { launchEncoder: () => calls.push("launch"), encodeFile: (s: string) => { calls.push("encode " + s); return "1"; }, startBatch: () => calls.push("start") } };
  return calls;
}

afterEach(() => { delete g.app; });

describe("sendToMediaEncoder", () => {
  it("with no jobs does not open Media Encoder", () => {
    const calls = stubEncoder();
    expect(JSON.parse(sendToMediaEncoder("[]"))).toEqual({ queued: [], errors: [] });
    expect(calls).toEqual([]);
  });
  it("with jobs opens it, queues them and starts the batch", () => {
    const calls = stubEncoder();
    const r = JSON.parse(sendToMediaEncoder(JSON.stringify([{ source: "/m/a.mp4", output: "/c/a.mov", preset: "/p.epr" }])));
    expect(r.queued).toEqual(["/m/a.mp4"]);
    expect(calls).toEqual(["launch", "encode /m/a.mp4", "start"]);
  });
});
