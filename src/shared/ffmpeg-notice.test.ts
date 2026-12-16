import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { licenceFileOf, licenceOf, noticeText, ownBuildNoticeText, parseSources, parseVersionOutput } from "./ffmpeg-notice";

const FIRST = "ffmpeg version 8.1.1-essentials_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers";
const CONFIG = "--enable-static --disable-shared --disable-autodetect --disable-w32threads --enable-libdav1d";
const SAMPLE = `${FIRST}\nbuilt with gcc 15.2.0\nconfiguration: ${CONFIG}\nlibavutil      60.  8.100\n`;

const SCRIPT = path.resolve(__dirname, "../../scripts/bundle-ffmpeg.mjs");

/** Runs the bundle script in hardware mode (the LGPL rules) unless `mode` says otherwise; null runs it as the release does (REQUIRED_FFMPEG). */
function run(args: string[], mode: "software" | "hardware" | null = "hardware") {
  const env = { ...process.env };
  delete env.VFR_ENCODER_MODE_FOR_TESTS;
  if (mode) env.VFR_ENCODER_MODE_FOR_TESTS = mode;
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env });
}

describe("parseVersionOutput", () => {
  it("reads version, release and configuration", () => {
    expect(parseVersionOutput(SAMPLE)).toEqual({
      version: "8.1.1-essentials_build-www.gyan.dev",
      release: "8.1.1",
      configuration: CONFIG,
    });
  });
  it("returns the x.y release for a two-part version", () => {
    expect(parseVersionOutput("ffmpeg version 7.1 Copyright (c) 2000-2025\n")?.release).toBe("7.1");
  });
  it("returns null when the first line does not match", () => {
    expect(parseVersionOutput("hello\nconfiguration: --enable-gpl")).toBeNull();
    expect(parseVersionOutput("")).toBeNull();
  });
});

describe("licenceOf", () => {
  it("classifies configurations", () => {
    expect(licenceOf("--enable-gpl --enable-nonfree")).toBe("nonfree");
    expect(licenceOf("--enable-gpl --enable-version3")).toBe("GPL v3");
    expect(licenceOf("--enable-gpl")).toBe("GPL v2 or later");
    expect(licenceOf("--enable-version3")).toBe("LGPL v3");
    expect(licenceOf("--disable-doc")).toBe("LGPL v2.1 or later");
  });
});

const input = {
  platform: "win" as const,
  version: "8.1.1-essentials_build-www.gyan.dev",
  release: "8.1.1",
  configuration: CONFIG,
  licence: "LGPL v2.1 or later",
  sourceUrl: "https://example.com/source.zip",
  builderUrl: "https://www.gyan.dev/ffmpeg/builds/",
};

describe("noticeText", () => {
  it("names the source, upstream tarball and licence file", () => {
    const t = noticeText(input);
    expect(t).toContain("https://example.com/source.zip");
    expect(t).toContain("https://ffmpeg.org/releases/ffmpeg-8.1.1.tar.xz");
    expect(t).toContain("COPYING.LGPLv2.1");
    expect(t).toContain(CONFIG.split(" ")[0]);
  });
  it("gives each licence its own text, and refuses a name it doesn't know", () => {
    expect(licenceFileOf("GPL v3")).toBe("COPYING.GPLv3");
    expect(licenceFileOf("GPL v2 or later")).toBe("COPYING.GPLv2");
    expect(licenceFileOf("LGPL v3")).toBe("COPYING.LGPLv3");
    expect(licenceFileOf("LGPL v2.1 or later")).toBe("COPYING.LGPLv2.1");
    expect(() => licenceFileOf("nonfree")).toThrow();
    expect(noticeText({ ...input, licence: "GPL v2 or later" })).toContain("COPYING.GPLv2");
    expect(noticeText({ ...input, licence: "GPL v2 or later" })).not.toContain("COPYING.GPLv3");
  });
  it("points LGPL builds at COPYING.LGPLv2.1", () => {
    expect(noticeText({ ...input, licence: "LGPL v2.1 or later" })).toContain("COPYING.LGPLv2.1");
  });
  it("keeps lines under 100 characters", () => {
    const long = noticeText({ ...input, configuration: Array(60).fill("--enable-libfoo").join(" ") });
    for (const line of long.split("\n")) expect(line.length).toBeLessThan(100);
  });
});

describe("scripts/bundle-ffmpeg.mjs", () => {
  function setup(versionText: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-ffmpeg-"));
    const bin = path.join(dir, "fake-ffmpeg");
    const ver = path.join(dir, "version.txt");
    fs.writeFileSync(bin, "fake binary");
    fs.writeFileSync(ver, versionText);
    return { dir, bin, ver, out: path.join(dir, "out") };
  }

  it("writes the binary, licence and notice, matching noticeText", () => {
    const { dir, bin, ver, out } = setup(SAMPLE);
    try {
      const r = run(["win", bin, "--version-file", ver, "--source-url", input.sourceUrl,
        "--builder-url", input.builderUrl, "--out", out]);
      expect(r.status).toBe(0);
      const d = path.join(out, "bin", "win");
      expect(fs.readFileSync(path.join(d, "ffmpeg.exe"), "utf8")).toBe("fake binary");
      expect(fs.readFileSync(path.join(d, "COPYING.LGPLv2.1"), "utf8")).toBe(fs.readFileSync(path.resolve(__dirname, "../../licenses/COPYING.LGPLv2.1"), "utf8"));
      expect(fs.existsSync(path.join(d, "COPYING.GPLv3"))).toBe(false);
      expect(fs.readFileSync(path.join(d, "FFMPEG-NOTICE.txt"), "utf8")).toBe(noticeText(input));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("clears the target folder first, so a file from an earlier bundle can't ride along", () => {
    const { dir, bin, ver, out } = setup(SAMPLE);
    try {
      const d = path.join(out, "bin", "win");
      fs.mkdirSync(path.join(d, "licences"), { recursive: true });
      fs.writeFileSync(path.join(d, "old-notice.txt"), "stale");
      fs.writeFileSync(path.join(d, "licences", "gone-COPYING"), "stale");
      const r = run(["win", bin, "--version-file", ver, "--source-url", "u", "--builder-url", "b", "--out", out]);
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(d, "old-notice.txt"))).toBe(false);
      expect(fs.existsSync(path.join(d, "licences"))).toBe(false);
      expect(fs.existsSync(path.join(d, "ffmpeg.exe"))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("clears only its own architecture's folder on the Mac, not the other one or the metadata helper", () => {
    const { dir, bin, ver, out } = setup(SAMPLE);
    try {
      const mac = path.join(out, "bin", "mac");
      fs.mkdirSync(path.join(mac, "arm64"), { recursive: true });
      fs.mkdirSync(path.join(mac, "x64"), { recursive: true });
      fs.writeFileSync(path.join(mac, "arm64", "stale.txt"), "stale");
      fs.writeFileSync(path.join(mac, "x64", "ffmpeg"), "x64 build");
      fs.writeFileSync(path.join(mac, "vfr-addmeta"), "helper");
      const r = run(["mac", bin, "--arch", "arm64", "--version-file", ver, "--source-url", "u", "--builder-url", "b", "--out", out]);
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(mac, "arm64", "stale.txt"))).toBe(false);
      expect(fs.existsSync(path.join(mac, "arm64", "ffmpeg"))).toBe(true);
      expect(fs.readFileSync(path.join(mac, "x64", "ffmpeg"), "utf8")).toBe("x64 build");
      expect(fs.readFileSync(path.join(mac, "vfr-addmeta"), "utf8")).toBe("helper");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves the folder alone when the bundle is refused", () => {
    const { dir, bin, ver, out } = setup(SAMPLE.replace("--enable-static", "--enable-static --enable-nonfree"));
    try {
      const d = path.join(out, "bin", "win");
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "ffmpeg.exe"), "earlier good bundle");
      expect(run(["win", bin, "--version-file", ver, "--source-url", "u", "--builder-url", "b", "--out", out]).status).toBe(1);
      expect(fs.readFileSync(path.join(d, "ffmpeg.exe"), "utf8")).toBe("earlier good bundle");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("makes the mac binary executable", () => {
    const { dir, bin, ver, out } = setup(SAMPLE);
    try {
      const r = run(["mac", bin, "--version-file", ver, "--source-url", "u", "--builder-url", "b", "--out", out]);
      expect(r.status).toBe(0);
      const mode = fs.statSync(path.join(out, "bin", "mac", "ffmpeg")).mode & 0o777;
      expect(mode).toBe(0o755);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 1 for a nonfree build", () => {
    const { dir, bin, ver, out } = setup(SAMPLE.replace("--enable-static", "--enable-static --enable-nonfree"));
    try {
      const r = run(["win", bin, "--version-file", ver, "--source-url", "u", "--builder-url", "b", "--out", out]);
      expect(r.status).toBe(1);
      expect(fs.existsSync(out)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a GPL or LGPL v3 build: the panel bundles only an LGPL v2.1 or later FFmpeg", () => {
    for (const flags of ["--enable-gpl --enable-version3", "--enable-gpl", "--enable-version3"]) {
      const { dir, bin, ver, out } = setup(SAMPLE.replace("--enable-static", `${flags} --enable-static`));
      try {
        const r = run(["win", bin, "--version-file", ver, "--source-url", "u", "--builder-url", "b", "--out", out]);
        expect(r.status, flags).toBe(1);
        expect(r.stderr).toContain("the panel bundles only an LGPL v2.1 or later FFmpeg");
        expect(fs.existsSync(out)).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("refuses a build configured with libx264 or libx265", () => {
    for (const flag of ["--enable-libx264", "--enable-libx265"]) {
      const { dir, bin, ver, out } = setup(SAMPLE.replace("--enable-static", `${flag} --enable-static`));
      try {
        const r = run(["mac", bin, "--version-file", ver, "--source-url", "u", "--builder-url", "b", "--out", out]);
        expect(r.status, flag).toBe(1);
        expect(r.stderr).toContain(`configured with ${flag}`);
        expect(fs.existsSync(out)).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("exits 1 without --source-url or with an unparseable version file", () => {
    const a = setup(SAMPLE);
    const b = setup("not ffmpeg output");
    try {
      expect(run(["win", a.bin, "--version-file", a.ver, "--out", a.out]).status).toBe(1);
      expect(run(["win", b.bin, "--version-file", b.ver, "--source-url", "u", "--out", b.out]).status).toBe(1);
    } finally {
      fs.rmSync(a.dir, { recursive: true, force: true });
      fs.rmSync(b.dir, { recursive: true, force: true });
    }
  });
});

/** Tiny fake source archives for the three components of SOURCES, with the licence files LICENCE_SPECS expects. */
const AMF_HEADER = `/*\n// Copyright (c) 2024 Example\n//\n// Permission is hereby granted, free of charge, to any person obtaining a copy\n*/\n#pragma once\n`;
const FAKE_ARCHIVES: Record<string, { top: string; files: Record<string, string> }> = {
  "ffmpeg-9.1.tar.xz": {
    top: "ffmpeg-9.1",
    files: { "LICENSE.md": "ffmpeg licence", "COPYING.LGPLv2.1": "lgpl21", "COPYING.LGPLv3": "lgpl3", "COPYING.GPLv2": "gpl2" },
  },
  "dav1d-1.5.5.tar.xz": { top: "dav1d-1.5.5", files: { COPYING: "dav1d copying" } },
  "AMF-headers-v1.5.3.tar.gz": { top: "AMF", files: { "AMF/core/Result.h": AMF_HEADER } },
};

/** Writes the fake archives into dir and returns SOURCES with each sha256 filled in from the real file. */
function writeFakeSources(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  let text = SOURCES_TEMPLATE;
  for (const [name, spec] of Object.entries(FAKE_ARCHIVES)) {
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-stage-"));
    try {
      const top = path.join(stage, spec.top);
      for (const [rel, body] of Object.entries(spec.files)) {
        const f = path.join(top, rel);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, body);
      }
      const flag = name.endsWith(".xz") ? "-cJf" : "-czf";
      const r = spawnSync("tar", [flag, path.join(dir, name), "-C", stage, spec.top]);
      if (r.status !== 0) throw new Error(`tar failed: ${r.stderr}`);
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
    const sha = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, name))).digest("hex");
    // Each block lists archive, url, sha256 in that order; replace the sha256 line of this archive's block.
    const at = text.indexOf(`archive:  ${name}\n`);
    text = text.slice(0, at) + text.slice(at).replace(/sha256:   \w+/, `sha256:   ${sha}`);
  }
  return text;
}

const SOURCES_TEMPLATE = `Corresponding source for the VFR Fixer FFmpeg 9.1 builds

The ffmpeg binaries are configured without --enable-gpl, --enable-version3 or --enable-nonfree
and link no GPL library (no libx264, no libx265), so FFmpeg in them is under the GNU Lesser
General Public License version 2.1 or later. The text is in licenses/COPYING.LGPLv2.1.

ffmpeg 9.1
  archive:  ffmpeg-9.1.tar.xz
  url:      https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz
  sha256:   aaaa
  licence:  LGPL-2.1-or-later,GPL-2.0-or-later
  used in:  mac-arm64,mac-x64,win-x64

dav1d 1.5.5
  archive:  dav1d-1.5.5.tar.xz
  url:      https://example.com/dav1d-1.5.5.tar.xz
  sha256:   bbbb
  licence:  BSD-2-Clause
  used in:  mac-arm64,mac-x64,win-x64

amf-headers v1.5.3
  archive:  AMF-headers-v1.5.3.tar.gz
  url:      https://example.com/amf.tar.gz
  sha256:   cccc
  licence:  MIT
  used in:  win-x64

Toolchain: the Mac builds use Apple's clang and SDK.
`;
const SOURCES = SOURCES_TEMPLATE; // placeholder hashes: for parsing and notice tests only
const OWN_VERSION = `ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers\nbuilt with clang\nconfiguration: --enable-static --disable-autodetect --enable-libdav1d\n`;

describe("parseSources", () => {
  it("reads name, version, licence, SHA-256, URL and targets", () => {
    const c = parseSources(SOURCES);
    expect(c.map((x) => `${x.name} ${x.version}`)).toEqual(["ffmpeg 9.1", "dav1d 1.5.5", "amf-headers v1.5.3"]);
    expect(c[1]).toEqual({
      name: "dav1d", version: "1.5.5", licence: "BSD-2-Clause", sha256: "bbbb",
      url: "https://example.com/dav1d-1.5.5.tar.xz", targets: ["mac-arm64", "mac-x64", "win-x64"],
    });
  });
});

describe("ownBuildNoticeText", () => {
  const components = parseSources(SOURCES);
  const base = { version: "9.1", licence: "LGPL v2.1 or later", sourceUrl: "https://example.com/releases", components };
  it("says what the build is, the licence, and where the source is", () => {
    const raw = ownBuildNoticeText({ ...base, target: "mac-arm64" });
    const t = raw.replace(/\s+/g, " ");
    expect(t).toContain("This panel includes FFmpeg 9.1, built for the panel from unmodified FFmpeg source with the dav1d AV1 decoder, without x264 or x265.");
    expect(t).toContain("It is under the LGPL v2.1 or later. The full text is in the file COPYING.LGPLv2.1 beside this notice.");
    expect(t).not.toContain("GPLv3");
    expect(t).toContain("ffmpeg-corresponding-source-9.1.tar");
    expect(t).toContain("https://example.com/releases");
    expect(t).not.toContain("\u2014");
  });
  it("lists only the components for the target, with SHA-256 and URL", () => {
    const mac = ownBuildNoticeText({ ...base, target: "mac-x64" });
    expect(mac).toContain("dav1d 1.5.5");
    expect(mac).toContain("SHA-256: bbbb");
    expect(mac).toContain("original URL: https://example.com/dav1d-1.5.5.tar.xz");
    expect(mac).not.toContain("amf-headers");
    expect(mac).not.toContain("NVIDIA");
    const win = ownBuildNoticeText({ ...base, target: "win-x64" });
    expect(win).toContain("amf-headers v1.5.3");
    expect(win.replace(/\s+/g, " ")).toContain("the NVIDIA, AMD and Intel encoder headers");
  });
});

/** The text bundle-ffmpeg.mjs appends to the notice after ownBuildNoticeText. */
function expectedLicenceSection(files: string[]): string {
  const lines = [
    "",
    "Each component above has its own copyright and permission notice. The notices are copied unchanged",
    "from the source archives into the licences folder beside this notice:",
    ...files.map((f) => `  licences/${f}`),
  ];
  return lines.join("\n") + "\n";
}

describe("scripts/bundle-ffmpeg.mjs --own-build", () => {
  function setupOwn(version = OWN_VERSION) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-own-"));
    const root = path.join(dir, "out");
    for (const t of ["mac-arm64", "win-x64"]) {
      fs.mkdirSync(path.join(root, t), { recursive: true });
      fs.writeFileSync(path.join(root, t, t === "win-x64" ? "ffmpeg.exe" : "ffmpeg"), `bin ${t}`);
      fs.writeFileSync(path.join(root, t, "version.txt"), version);
      if (t === "win-x64") fs.writeFileSync(path.join(root, t, "toolchain.txt"), "target: win-x64\ngcc:    x\nmingw-w64: 14.0.0\nwinpthreads: 14.0.0\n");
      fs.writeFileSync(path.join(root, t, "build-info.txt"), `target: ${t}\n${"a".repeat(64)}  build.sh\n`);
    }
    const sources = writeFakeSources(path.join(dir, "sources"));
    fs.writeFileSync(path.join(root, "SOURCES.txt"), sources);
    return { dir, root, out: path.join(dir, "panel"), sources };
  }

  it("bundles a mac build with the own-build notice and SOURCES.txt", () => {
    const { dir, root, out, sources } = setupOwn();
    try {
      const r = run(["mac", "--own-build", root, "--arch", "arm64", "--source-url", "https://example.com/releases", "--out", out]);
      expect(r.status).toBe(0);
      const d = path.join(out, "bin", "mac", "arm64");
      expect(fs.readFileSync(path.join(d, "ffmpeg"), "utf8")).toBe("bin mac-arm64");
      expect(fs.readFileSync(path.join(d, "SOURCES.txt"), "utf8")).toBe(sources);
      expect(fs.existsSync(path.join(d, "COPYING.LGPLv2.1"))).toBe(true);
      expect(fs.existsSync(path.join(d, "COPYING.GPLv3"))).toBe(false);
      expect(fs.readFileSync(path.join(d, "FFMPEG-NOTICE.txt"), "utf8")).toBe(
        ownBuildNoticeText({ version: "9.1", target: "mac-arm64", licence: "LGPL v2.1 or later", sourceUrl: "https://example.com/releases", components: parseSources(sources) }) +
          expectedLicenceSection(["ffmpeg-LICENSE.md", "ffmpeg-COPYING.LGPLv2.1", "dav1d-COPYING"])
      );
      for (const f of ["ffmpeg-LICENSE.md", "ffmpeg-COPYING.LGPLv2.1", "dav1d-COPYING"]) {
        expect(fs.existsSync(path.join(d, "licences", f))).toBe(true);
      }
      // FFmpeg's GPL and LGPL v3 texts don't apply to this configuration and are not shipped.
      for (const f of ["ffmpeg-COPYING.GPLv2", "ffmpeg-COPYING.LGPLv3"]) expect(fs.existsSync(path.join(d, "licences", f))).toBe(false);
      expect(fs.existsSync(path.join(d, "licences", "mingw-w64-COPYING"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("copies build-info.txt beside the binary, and refuses a build without one", () => {
    const { dir, root, out } = setupOwn();
    try {
      expect(run(["mac", "--own-build", root, "--arch", "arm64", "--source-url", "u", "--out", out]).status).toBe(0);
      expect(fs.readFileSync(path.join(out, "bin", "mac", "arm64", "build-info.txt"), "utf8")).toBe(fs.readFileSync(path.join(root, "mac-arm64", "build-info.txt"), "utf8"));
      fs.rmSync(path.join(root, "win-x64", "build-info.txt"));
      const bad = path.join(dir, "panel2");
      const r = run(["win", "--own-build", root, "--source-url", "u", "--out", bad]);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("build.sh win-x64");
      expect(fs.existsSync(bad)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("bundles the win build with the Windows component list", () => {
    const { dir, root, out, sources } = setupOwn();
    try {
      const r = run(["win", "--own-build", root, "--source-url", "u", "--out", out]);
      expect(r.status).toBe(0);
      const d = path.join(out, "bin", "win");
      expect(fs.readFileSync(path.join(d, "ffmpeg.exe"), "utf8")).toBe("bin win-x64");
      expect(fs.readFileSync(path.join(d, "FFMPEG-NOTICE.txt"), "utf8")).toContain("amf-headers v1.5.3");
      const lic = path.join(d, "licences");
      expect(fs.readFileSync(path.join(lic, "dav1d-COPYING"), "utf8")).toBe("dav1d copying");
      expect(fs.readFileSync(path.join(lic, "amf-headers-NOTICES.txt"), "utf8")).toContain("Applies to: AMF/core/Result.h");
      for (const f of ["mingw-w64-COPYING", "winpthreads-COPYING"]) {
        expect(fs.readFileSync(path.join(lic, f), "utf8")).toBe(
          fs.readFileSync(path.resolve(__dirname, "../../scripts/ffmpeg-build/notices", f), "utf8")
        );
      }
      const notice = fs.readFileSync(path.join(d, "FFMPEG-NOTICE.txt"), "utf8");
      expect(notice).toContain("licences/mingw-w64-COPYING");
      expect(notice).toContain("licences/winpthreads-COPYING");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names the mingw-w64 version the build recorded, and refuses one that has no notice files", () => {
    const { dir, root, out } = setupOwn();
    try {
      fs.writeFileSync(path.join(root, "win-x64", "toolchain.txt"), "mingw-w64: 15.0.1\n");
      const r = run(["win", "--own-build", root, "--source-url", "u", "--out", out]);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("mingw-w64 15.0.1");
      expect(r.stderr).toContain("notices");
      expect(fs.existsSync(out)).toBe(false);
      fs.writeFileSync(path.join(root, "win-x64", "toolchain.txt"), "gcc: x\n");
      expect(run(["win", "--own-build", root, "--source-url", "u", "--out", out]).stderr).toContain("no \"mingw-w64: <version>\" line");
      fs.rmSync(path.join(root, "win-x64", "toolchain.txt"));
      expect(run(["win", "--own-build", root, "--source-url", "u", "--out", out]).stderr).toContain("toolchain.txt not found");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 1 when a source archive is missing, has a wrong SHA-256 or lacks a licence file, and writes nothing", () => {
    const a = setupOwn();
    const b = setupOwn();
    const c = setupOwn();
    fs.rmSync(path.join(a.dir, "sources", "dav1d-1.5.5.tar.xz"));
    fs.writeFileSync(path.join(b.dir, "sources", "dav1d-1.5.5.tar.xz"), "changed");
    fs.writeFileSync(path.join(c.root, "SOURCES.txt"), c.sources.replace(/(dav1d-1\.5\.5\.tar\.xz\n[^\n]*\n  sha256:   )\w+/, "$1" + "0".repeat(64)));
    try {
      const ra = run(["mac", "--own-build", a.root, "--arch", "arm64", "--source-url", "u", "--out", a.out]);
      expect(ra.status).toBe(1);
      expect(ra.stderr).toContain("source archive for dav1d not found");
      expect(fs.existsSync(a.out)).toBe(false);
      expect(run(["mac", "--own-build", b.root, "--arch", "arm64", "--source-url", "u", "--out", b.out]).status).toBe(1);
      expect(fs.existsSync(b.out)).toBe(false);
      expect(run(["win", "--own-build", c.root, "--source-url", "u", "--out", c.out]).status).toBe(1);
      expect(fs.existsSync(c.out)).toBe(false);
    } finally {
      for (const x of [a, b, c]) fs.rmSync(x.dir, { recursive: true, force: true });
    }
  });

  it("exits 1 for mac without --arch, a nonfree build, or a missing SOURCES.txt", () => {
    const a = setupOwn();
    const b = setupOwn(OWN_VERSION.replace("--enable-static", "--enable-static --enable-nonfree"));
    const c = setupOwn();
    fs.rmSync(path.join(c.root, "SOURCES.txt"));
    try {
      expect(run(["mac", "--own-build", a.root, "--source-url", "u", "--out", a.out]).status).toBe(1);
      expect(run(["mac", "--own-build", b.root, "--arch", "arm64", "--source-url", "u", "--out", b.out]).status).toBe(1);
      expect(fs.existsSync(b.out)).toBe(false);
      expect(run(["mac", "--own-build", c.root, "--arch", "arm64", "--source-url", "u", "--out", c.out]).status).toBe(1);
    } finally {
      for (const x of [a, b, c]) fs.rmSync(x.dir, { recursive: true, force: true });
    }
  });
});

/** The panel.s own FFmpeg: GPL v3 with x264 and x265 (REQUIRED_FFMPEG "software"). */
describe("scripts/bundle-ffmpeg.mjs in software mode", () => {
  const X26_ARCHIVES: Record<string, { top: string; files: Record<string, string> }> = {
    "x264-b35605ac.tar.gz": { top: "x264-b35605ac", files: { COPYING: "x264 copying", AUTHORS: "x264 authors" } },
    "x265_4.2.tar.gz": { top: "x265_4.2", files: { COPYING: "x265 copying" } },
  };
  const GPL_VERSION = OWN_VERSION.replace("--enable-static", "--enable-gpl --enable-version3 --enable-static --enable-libx264 --enable-libx265");
  function setupGpl(version = GPL_VERSION) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-gpl-"));
    const root = path.join(dir, "out");
    fs.mkdirSync(path.join(root, "mac-arm64"), { recursive: true });
    fs.writeFileSync(path.join(root, "mac-arm64", "ffmpeg"), "bin mac-arm64");
    fs.writeFileSync(path.join(root, "mac-arm64", "version.txt"), version);
    fs.writeFileSync(path.join(root, "mac-arm64", "build-info.txt"), `target: mac-arm64\n${"a".repeat(64)}  build.sh\n`);
    let sources = writeFakeSources(path.join(dir, "sources"));
    for (const [name, spec] of Object.entries(X26_ARCHIVES)) {
      const stage = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-stage-"));
      try {
        for (const [rel, body] of Object.entries(spec.files)) {
          fs.mkdirSync(path.join(stage, spec.top), { recursive: true });
          fs.writeFileSync(path.join(stage, spec.top, rel), body);
        }
        spawnSync("tar", ["-czf", path.join(dir, "sources", name), "-C", stage, spec.top]);
      } finally {
        fs.rmSync(stage, { recursive: true, force: true });
      }
      const sha = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, "sources", name))).digest("hex");
      const key = name.startsWith("x264") ? "x264 stable-b35605ac" : "x265 4.2";
      sources += `\n${key}\n  archive:  ${name}\n  url:      https://example.com/${name}\n  sha256:   ${sha}\n  licence:  GPL-2.0-or-later\n  used in:  mac-arm64,mac-x64,win-x64\n`;
    }
    fs.writeFileSync(path.join(root, "SOURCES.txt"), sources);
    return { dir, root, out: path.join(dir, "panel"), sources };
  }

  it("bundles the GPL build with x264 and x265: COPYING.GPLv3, their licences and the x264 and x265 notice", () => {
    const { dir, root, out, sources } = setupGpl();
    try {
      const r = run(["mac", "--own-build", root, "--arch", "arm64", "--source-url", "https://example.com/releases", "--out", out], "software");
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      const d = path.join(out, "bin", "mac", "arm64");
      expect(fs.readFileSync(path.join(d, "COPYING.GPLv3"), "utf8")).toBe(fs.readFileSync(path.resolve(__dirname, "../../licenses/COPYING.GPLv3"), "utf8"));
      expect(fs.existsSync(path.join(d, "COPYING.LGPLv2.1"))).toBe(false);
      const files = ["ffmpeg-LICENSE.md", "ffmpeg-COPYING.LGPLv2.1", "ffmpeg-COPYING.LGPLv3", "ffmpeg-COPYING.GPLv2", "dav1d-COPYING", "x264-COPYING", "x264-AUTHORS", "x265-COPYING"];
      for (const f of files) expect(fs.existsSync(path.join(d, "licences", f)), f).toBe(true);
      const notice = fs.readFileSync(path.join(d, "FFMPEG-NOTICE.txt"), "utf8");
      expect(notice).toBe(
        ownBuildNoticeText({ version: "9.1", target: "mac-arm64", licence: "GPL v3", sourceUrl: "https://example.com/releases", components: parseSources(sources) }) +
          expectedLicenceSection(files)
      );
      expect(notice.replace(/\s+/g, " ")).toContain("from unmodified FFmpeg source with x264 and x265. It runs as a separate program.");
      expect(notice).toContain("It is under the GPL v3. The full text is in the file COPYING.GPLv3 beside this notice.");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses an LGPL build, or one missing libx264 or libx265, and writes nothing", () => {
    for (const version of [OWN_VERSION, GPL_VERSION.replace(" --enable-libx264", ""), GPL_VERSION.replace(" --enable-libx265", ""), GPL_VERSION.replace("--enable-static", "--enable-static --enable-nonfree")]) {
      const { dir, root, out } = setupGpl(version);
      try {
        const r = run(["mac", "--own-build", root, "--arch", "arm64", "--source-url", "u", "--out", out], "software");
        expect(r.status, version).toBe(1);
        expect(fs.existsSync(out)).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("the panel requires the GPL build, so the script refuses the LGPL build on its own", () => {
    const { dir, root, out } = setupGpl(OWN_VERSION);
    try {
      const r = run(["mac", "--own-build", root, "--arch", "arm64", "--source-url", "u", "--out", out], null);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("configured without --enable-gpl, --enable-version3, --enable-libx264, --enable-libx265");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
