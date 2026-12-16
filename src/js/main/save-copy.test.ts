import { describe, it, expect } from "vitest";
import { saveCopyAs, SaveAsBridge, AFTER_SAVE_AS_TIMEOUT_MS } from "./save-copy";

const ORIGINAL = "/p/Show.prproj";
const COPY = "/p/Show_linked to CFR media.prproj";
const bridge = (over: Partial<SaveAsBridge>): SaveAsBridge => ({
  saveProjectAs: async (_id, p) => ({ ok: true, path: p, name: "Show_linked to CFR media.prproj" }),
  getOpenProjects: async () => [],
  ...over,
});

describe("Save As for the duplicate conform reports the project Premiere is on", () => {
  it("a Save As that worked moves the panel to the copy", async () => {
    const moved: string[] = [];
    const r = await saveCopyAs(bridge({}), ORIGINAL, COPY, (p) => moved.push(p));
    expect(r.projectId).toBe(COPY);
    expect(moved).toEqual([COPY]);
  });
  it("a failed Save As that still left Premiere on another project reports that project before the error", async () => {
    const moved: string[] = [];
    await expect(saveCopyAs(bridge({ saveProjectAs: async () => ({ ok: false, path: COPY, name: "x" }) }), ORIGINAL, COPY, (p) => moved.push(p)))
      .rejects.toThrow("It now has Show_linked to CFR media.prproj open. Nothing was relinked.");
    expect(moved).toEqual([COPY]);
  });
  it("a failed answer with no path still follows Premiere to the copy when the open projects show it saved", async () => {
    const moved: string[] = [];
    const r = await saveCopyAs(bridge({
      saveProjectAs: async () => ({ ok: false, path: "", name: "" }),
      getOpenProjects: async () => [{ id: COPY, name: "Show_linked to CFR media.prproj", path: COPY }, { id: "/q/Other.prproj", name: "Other.prproj", path: "/q/Other.prproj" }],
    }), ORIGINAL, COPY, (p) => moved.push(p));
    expect(r.projectId).toBe(COPY);
    expect(moved).toEqual([COPY]);
  });
  it("a failed answer with no path and the original still open keeps the message", async () => {
    const moved: string[] = [];
    await expect(saveCopyAs(bridge({
      saveProjectAs: async () => ({ ok: false, path: "", name: "" }),
      getOpenProjects: async () => [{ id: ORIGINAL, name: "Show.prproj", path: ORIGINAL }],
    }), ORIGINAL, COPY, (p) => moved.push(p))).rejects.toThrow("Premiere couldn't save the copy of the project as Show_linked to CFR media.prproj, so nothing was relinked");
    expect(moved).toEqual([]);
  });
  it("a failed Save As that left Premiere where it was says the project is as it was", async () => {
    const moved: string[] = [];
    await expect(saveCopyAs(bridge({ saveProjectAs: async () => ({ ok: false, path: ORIGINAL, name: "Show" }) }), ORIGINAL, COPY, (p) => moved.push(p)))
      .rejects.toThrow("the project is as it was");
    expect(moved).toEqual([]);
  });
  it("a failed Save As that left Premiere on an unrelated project does not follow it, and says which is open", async () => {
    const moved: string[] = [];
    await expect(saveCopyAs(bridge({ saveProjectAs: async () => ({ ok: false, path: "/q/Other.prproj", name: "Other.prproj" }) }), ORIGINAL, COPY, (p) => moved.push(p)))
      .rejects.toThrow("It has Other.prproj open");
    expect(moved).toEqual([]);
  });
  it("a Save As that says it worked but is on another project does not follow it either", async () => {
    const moved: string[] = [];
    await expect(saveCopyAs(bridge({ saveProjectAs: async () => ({ ok: true, path: "/q/Other.prproj", name: "Other.prproj" }) }), ORIGINAL, COPY, (p) => moved.push(p)))
      .rejects.toThrow("stayed on the old project");
    expect(moved).toEqual([]);
  });
  it("after a timeout, asks which project is open and carries on in the copy when Premiere moved to it", async () => {
    const moved: string[] = [];
    const r = await saveCopyAs(bridge({
      saveProjectAs: async () => { throw new Error("ExtendScript call timed out after 600000ms"); },
      getOpenProjects: async () => [{ id: COPY, name: "Show_linked to CFR media.prproj", path: COPY }],
    }), ORIGINAL, COPY, (p) => moved.push(p));
    expect(r.projectId).toBe(COPY);
    expect(moved).toEqual([COPY]);
  });
  it("after a timeout with the original still open, stops and moves nowhere", async () => {
    const moved: string[] = [];
    await expect(saveCopyAs(bridge({
      saveProjectAs: async () => { throw new Error("timed out"); },
      getOpenProjects: async () => [{ id: ORIGINAL, name: "Show.prproj", path: ORIGINAL }],
    }), ORIGINAL, COPY, (p) => moved.push(p))).rejects.toThrow("the project is as it was");
    expect(moved).toEqual([]);
  });
  it("after a timeout with no project list, says to check which project is open", async () => {
    await expect(saveCopyAs(bridge({
      saveProjectAs: async () => { throw new Error("timed out"); },
      getOpenProjects: async () => { throw new Error("no answer"); },
    }), ORIGINAL, COPY, () => {})).rejects.toThrow("Check which project Premiere has open before you run it again.");
  });
});

describe("the look at the open projects after a Save As that gave no answer", () => {
  it("waits up to 30 minutes, because it queues behind the Save As", async () => {
    const asked: Array<number | undefined> = [];
    const moved: string[] = [];
    const r = await saveCopyAs(bridge({
      saveProjectAs: async () => { throw new Error("timed out"); },
      getOpenProjects: async (t) => { asked.push(t); return [{ id: COPY, name: "Show_linked to CFR media.prproj", path: COPY }]; },
    }), ORIGINAL, COPY, (p) => moved.push(p));
    expect(asked).toEqual([30 * 60 * 1000]);
    expect(AFTER_SAVE_AS_TIMEOUT_MS).toBe(1800000);
    expect(r.projectId).toBe(COPY);
    expect(moved).toEqual([COPY]);
  });
});
