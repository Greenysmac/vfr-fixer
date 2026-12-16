import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
// @ts-expect-error plain .mjs script
import { productionPackages, noticesText, noticesProblems, stagedPackages, pruneUnusedModules, NOTICES_FILE } from "../../scripts/third-party-notices.mjs";

const repo = path.resolve(__dirname, "../..");
let tmp = "";
const pkg = (root: string, name: string, version: string, deps: Record<string, string> = {}, licence: string | null = `${name} licence text`) => {
  const dir = path.join(root, "node_modules", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version, license: "MIT", dependencies: deps }));
  if (licence !== null) fs.writeFileSync(path.join(dir, "LICENSE"), licence);
};
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-notices-")); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe("THIRD-PARTY-NOTICES.txt", () => {
  it("lists the production tree with each licence's full text, and leaves dev tools out", () => {
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ dependencies: { a: "1" }, devDependencies: { tool: "1" } }));
    pkg(tmp, "a", "1.0.0", { b: "1" });
    pkg(tmp, "b", "2.0.0");
    pkg(tmp, "tool", "9.0.0");
    const pkgs = productionPackages(tmp);
    expect(pkgs.map((p: any) => `${p.name} ${p.version}`)).toEqual(["a 1.0.0", "b 2.0.0"]);
    const text = noticesText(pkgs);
    expect(text).toContain("a 1.0.0\nLicense: MIT\n\na licence text");
    expect(text).toContain("b licence text");
    expect(text).not.toContain("tool");
    expect(noticesProblems(text, pkgs)).toEqual([]);
  });
  it("stops when a package has no licence file or isn't installed", () => {
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ dependencies: { a: "1", gone: "1" } }));
    pkg(tmp, "a", "1.0.0", {}, null);
    expect(() => productionPackages(tmp)).toThrow(/a 1\.0\.0 has no licence file[\s\S]*gone is not installed/);
  });
  it("the release check fails when the file is missing, lacks a package, or has cut a licence short", () => {
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ dependencies: { a: "1", b: "1" } }));
    pkg(tmp, "a", "1.0.0");
    pkg(tmp, "b", "2.0.0");
    const pkgs = productionPackages(tmp);
    const text = noticesText(pkgs);
    expect(noticesProblems(null, pkgs)[0]).toContain("missing");
    expect(noticesProblems(text.replace(/={72}\nb 2\.0\.0[\s\S]*$/, ""), pkgs)).toEqual(["THIRD-PARTY-NOTICES.txt has no entry for b 2.0.0"]);
    expect(noticesProblems(text.replace("b licence text", "b"), pkgs)[0]).toContain("lacks the full licence text of b 2.0.0");
  });
  it("the release check fails when the package holds a module that isn't listed", () => {
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ dependencies: { a: "1" } }));
    pkg(tmp, "a", "1.0.0");
    const pkgs = productionPackages(tmp);
    const stage = path.join(tmp, "stage");
    pkg(stage, "a", "1.0.0");
    pkg(stage, "extra", "3.0.0");
    expect(stagedPackages(stage).sort()).toEqual(["a 1.0.0", "extra 3.0.0"]);
    expect(noticesProblems(noticesText(pkgs), pkgs, stagedPackages(stage))).toEqual(["extra 3.0.0 is in the package but not in THIRD-PARTY-NOTICES.txt"]);
  });
  it("the build leaves out a hoisted dev-tool copy that the production tree never resolves to, and keeps the nested one it loads", () => {
    // The project's layout: the panel's dependency wants a newer helper, nested under it; a dev tool's older copy is hoisted to the top.
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ dependencies: { a: "1" }, devDependencies: { tool: "1" } }));
    pkg(tmp, "a", "1.0.0", { helper: "9", shared: "1" });
    pkg(path.join(tmp, "node_modules", "a"), "helper", "9.0.0", { leaf: "1" });
    pkg(tmp, "leaf", "1.0.0");
    pkg(tmp, "shared", "1.0.0");
    pkg(tmp, "helper", "8.0.0");
    pkg(tmp, "tool", "1.0.0", { helper: "8" });
    // What vite-cep-plugin copies: the panel's module with its nested folder, and every dependency name from the top.
    const stage = path.join(tmp, "stage");
    fs.cpSync(path.join(tmp, "node_modules", "a"), path.join(stage, "node_modules", "a"), { recursive: true });
    for (const n of ["helper", "leaf", "shared"]) fs.cpSync(path.join(tmp, "node_modules", n), path.join(stage, "node_modules", n), { recursive: true });
    const pkgs = productionPackages(tmp);
    expect(noticesProblems(noticesText(pkgs), pkgs, stagedPackages(stage))).toEqual(["helper 8.0.0 is in the package but not in THIRD-PARTY-NOTICES.txt"]);

    expect(pruneUnusedModules(stage, tmp)).toEqual(["helper 8.0.0 (node_modules/helper)"]);
    expect(stagedPackages(stage).sort()).toEqual(["a 1.0.0", "helper 9.0.0", "leaf 1.0.0", "shared 1.0.0"]);
    expect(noticesProblems(noticesText(pkgs), pkgs, stagedPackages(stage))).toEqual([]);
    expect(pruneUnusedModules(stage, tmp)).toEqual([]);
  });
  it("the build and the release staging both take out the copied modules the panel never loads", () => {
    expect(fs.readFileSync(path.join(repo, "vite.config.ts"), "utf8")).toMatch(/closeBundle\(\) \{\s*const removed: string\[\] = pruneUnusedModules\(outDir, __dirname\)/);
    expect(fs.readFileSync(path.join(repo, "vite.config.ts"), "utf8")).toContain("plugins: [react(), cep(config), pruneCopiedModules]");
    const release = fs.readFileSync(path.join(repo, "scripts", "package-release.mjs"), "utf8");
    expect(release.indexOf("pruneUnusedModules(stage, repo)")).toBeGreaterThan(release.indexOf("fs.cpSync(path.join(repo, \"dist\", \"cep\"), stage"));
    expect(release.indexOf("pruneUnusedModules(stage, repo)")).toBeLessThan(release.indexOf("const staleNotices = noticesProblems("));
  });
  it("for this project covers React, ReactDOM, Scheduler, mediainfo.js and what it pulls in, with the MIT text", () => {
    const pkgs = productionPackages(repo);
    const names = pkgs.map((p: any) => p.name);
    for (const n of ["react", "react-dom", "scheduler", "mediainfo.js", "yargs", "loose-envify"]) expect(names).toContain(n);
    const text = noticesText(pkgs);
    expect(text).toContain("Permission is hereby granted, free of charge");
    expect(noticesProblems(text, pkgs)).toEqual([]);
    expect(NOTICES_FILE).toBe("THIRD-PARTY-NOTICES.txt");
  });
  it("package-release.mjs stages the file at the package root and checks it in the finished package", () => {
    const src = fs.readFileSync(path.join(repo, "scripts", "package-release.mjs"), "utf8");
    expect(src).toContain("fs.writeFileSync(path.join(stage, NOTICES_FILE)");
    expect(src).toContain("entries.includes(NOTICES_FILE)");
    expect(src).toContain("noticesProblems(shippedNotices");
  });
});
