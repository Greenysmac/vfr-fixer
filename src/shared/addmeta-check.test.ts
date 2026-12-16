import { describe, it, expect } from "vitest";
import { missingAddmetaLine, ADDMETA_PATH } from "./addmeta-check";

describe("the build's check for the Mac helper", () => {
  it("warns on a Mac when vfr-addmeta isn't there, naming npm run build:addmeta", () => {
    const line = missingAddmetaLine("darwin", () => false);
    expect(line).toContain(ADDMETA_PATH);
    expect(line).toContain("npm run build:addmeta");
    expect(line).not.toContain("\n");
  });
  it("says nothing when it is there, or off a Mac", () => {
    expect(missingAddmetaLine("darwin", (f) => f === ADDMETA_PATH)).toBeNull();
    expect(missingAddmetaLine("win32", () => false)).toBeNull();
  });
});
