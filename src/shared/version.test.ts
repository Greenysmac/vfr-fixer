/** The version people see (0.70) from package.json's 0.70.0, and versions compared as whole-number parts, never as decimals. */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { shownVersion, versionParts, compareVersions, sameVersion } from "./version.mjs";
import { PANEL_VERSION, SHOWN_VERSION } from "./panel-version";
import { releaseNames, manifestVersionProblems } from "../../scripts/release-checks.mjs";
import { checkHost } from "../js/lib/host-check";
import cepConfig from "../../cep.config";
import { manifestTemplate } from "vite-cep-plugin/lib/templates/manifest-template.js";

const root = path.resolve(__dirname, "../..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
// The Version type of the CSXS ExtensionManifest 7.0 schema: one to three numeric parts, then an optional special part.
const CSXS_VERSION = /^\d{1,9}(\.\d{1,9}(\.\d{1,9}(\.(\w|_|-)+)?)?)?$/;

describe("the shown version", () => {
  it("drops a trailing .0 of a three-part version", () => {
    expect(shownVersion("0.70.0")).toBe("0.70");
    expect(shownVersion("0.7.0")).toBe("0.7");
    expect(shownVersion("1.0.0")).toBe("1.0");
  });
  it("keeps any other version as it is", () => {
    expect(shownVersion("0.70.1")).toBe("0.70.1");
    expect(shownVersion("0.70")).toBe("0.70");
    expect(shownVersion("0.6.10")).toBe("0.6.10");
  });
  it("package.json is 0.70.0 (npm needs three parts) and the panel shows 0.70", () => {
    expect(pkg.version).toBe("0.70.0");
    expect(PANEL_VERSION).toBe("0.70.0");
    expect(SHOWN_VERSION).toBe("0.70");
  });
});

describe("versions compare part by part as whole numbers", () => {
  it("0.70.0 is newer than 0.7.0 and 0.6.0, though 0.7 and 0.70 are the same decimal", () => {
    expect(compareVersions("0.70.0", "0.7.0")).toBeGreaterThan(0);
    expect(compareVersions("0.70.0", "0.6.0")).toBeGreaterThan(0);
    expect(compareVersions("0.70", "0.7.0")).toBeGreaterThan(0);
    expect(compareVersions("0.7.0", "0.70.0")).toBeLessThan(0);
    expect(compareVersions("0.6.0", "0.5.8")).toBeGreaterThan(0);
    expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
  });
  it("0.70 and 0.70.0 are the same version, 0.7 and 0.70 are not", () => {
    expect(compareVersions("0.70", "0.70.0")).toBe(0);
    expect(sameVersion("0.70", "0.70.0")).toBe(true);
    expect(sameVersion("0.7.0", "0.70.0")).toBe(false);
    expect(sameVersion("0.7", "0.70")).toBe(false);
    expect(sameVersion(null, "0.70.0")).toBe(false);
  });
  it("parts and non-versions", () => {
    expect(versionParts("0.70")).toEqual([0, 70, 0]);
    expect(versionParts("v0.70")).toBeNull();
    expect(() => compareVersions("x", "0.70")).toThrow(/not a version/);
  });
});

describe("the page and the host agree on the version either way it is written", () => {
  const host = (answers: Array<string | null>) => {
    let n = 0;
    return { version: async () => answers[Math.min(n++, answers.length - 1)], reload: async () => {} };
  };
  it("a 0.70.0 host matches a 0.70 page, and the other way", async () => {
    expect(await checkHost("0.70", host(["0.70.0"]))).toBe("same");
    expect(await checkHost("0.70.0", host(["0.70"]))).toBe("same");
  });
  it("a 0.7.0 host is not the 0.70.0 page", async () => {
    expect(await checkHost("0.70.0", host(["0.7.0", "0.7.0"]))).toBe("different");
  });
});

describe("the CEP manifest and the release files use the shown version", () => {
  it("cep.config.ts gives the manifest 0.70, which the CSXS schema allows", () => {
    expect(cepConfig.version).toBe("0.70");
    expect(cepConfig.version).toMatch(CSXS_VERSION);
  });
  it("the manifest the build writes passes the release check", () => {
    const xml: string = manifestTemplate({ ...cepConfig, panels: cepConfig.panels.map((p) => ({ ...p, id: `${cepConfig.id}.${p.name}` })) } as any);
    expect(xml).toContain('ExtensionBundleVersion="0.70"');
    expect(manifestVersionProblems(xml, pkg.version)).toEqual([]);
  });
  it("the release check names a manifest with another version", () => {
    const xml = '<ExtensionManifest ExtensionBundleVersion="0.70.0"><ExtensionList><Extension Id="a.main" Version="0.7.0" /></ExtensionList></ExtensionManifest>';
    expect(manifestVersionProblems(xml, "0.70.0")).toEqual([
      "CSXS/manifest.xml's ExtensionBundleVersion is 0.70.0, not 0.70",
      "CSXS/manifest.xml gives a.main version 0.7.0, not 0.70",
    ]);
    expect(manifestVersionProblems("<ExtensionManifest/>", "0.70.0")).toHaveLength(2);
  });
  it("the folder, the packages and the tag", () => {
    const n = releaseNames("0.70.0");
    expect(n.folder).toBe("0.70");
    expect(n.tag).toBe("v0.70");
    expect(n.zxp("mac")).toBe("VFR-Fixer-0.70-mac.zxp");
    expect(n.zxp("win")).toBe("VFR-Fixer-0.70-win.zxp");
  });
  it("package-release.mjs names its files with releaseNames and checks the manifest", () => {
    const text = fs.readFileSync(path.join(root, "scripts", "package-release.mjs"), "utf8");
    expect(text).toContain("releaseNames(pkg.version)");
    expect(text).toContain("names.zxp(platform)");
    expect(text).toContain("manifestVersionProblems(");
    expect(text).not.toMatch(/VFR-Fixer-\$\{/);
  });
});
