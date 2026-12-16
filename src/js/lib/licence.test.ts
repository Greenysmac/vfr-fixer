import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// The build copies src/LICENSE into dist/cep (copyAssets can't reach the repo root).
// This keeps that copy identical to the root LICENSE and to licenses/COPYING.GPLv3.
describe("licence files", () => {
  const root = readFileSync("LICENSE", "utf8");
  it("src/LICENSE matches the root LICENSE", () => {
    expect(readFileSync("src/LICENSE", "utf8")).toBe(root);
  });
  it("root LICENSE is the GPL v3 text", () => {
    expect(root).toBe(readFileSync("licenses/COPYING.GPLv3", "utf8"));
    expect(root).toContain("GNU GENERAL PUBLIC LICENSE");
    expect(root).toContain("Version 3, 29 June 2007");
  });
  it("package.json says GPL-3.0-only", () => {
    expect(JSON.parse(readFileSync("package.json", "utf8")).license).toBe("GPL-3.0-only");
  });
});
