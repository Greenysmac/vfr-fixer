import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { hostVersion } from "./ppro";

describe("A: the host says which version it was built as", () => {
  it("hostVersion is package.json's version, compiled in at build time", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(JSON.parse(hostVersion())).toEqual({ version: pkg.version });
  });
});
