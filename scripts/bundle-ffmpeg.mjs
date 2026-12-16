#!/usr/bin/env node
// Copies a redistributable FFmpeg binary, its licence text and a notice into the built panel. This panel accepts only
// the GPL v3 build with x264 and x265 (REQUIRED_FFMPEG in release-checks.mjs: libx265 makes HEVC where the hardware
// is not an option; x264 is included but the panel doesn't use it today). Never a nonfree build.
// VFR_ENCODER_MODE_FOR_TESTS=hardware runs the LGPL rules (no x264 or x265) for the tests only.
// The logic below is a plain-JS copy of src/shared/ffmpeg-notice.ts, which is the tested source
// of truth. src/shared/ffmpeg-notice.test.ts checks that this script's notice matches noticeText.
//
// Usage: node scripts/bundle-ffmpeg.mjs <mac|win> <ffmpeg binary> --version-file <file>
//          --source-url <url> --builder-url <url> [--out dist/cep] [--arch <arm64|x64>]
//        node scripts/bundle-ffmpeg.mjs <mac|win> --own-build <build root out folder> --source-url <url>
//          [--arch <arm64|x64>] [--out dist/cep]
//
// --own-build is the "out" folder of scripts/ffmpeg-build (it holds SOURCES.txt and one folder per
// target). The binary and version file are read from <own-build>/<mac-arm64|mac-x64|win-x64>/, the
// notice is the own-build wording with the SOURCES.txt list for that target, and SOURCES.txt is
// copied beside the binary, and so is build-info.txt (which recipe built the binary). Mac needs --arch. --builder-url is not used.
//
// With --own-build the licence and copyright files of every component linked into the target
// (the rows of SOURCES.txt that list the target) are also copied, from the unpacked source archives
// in <own-build>/../sources (or --sources-dir), into a licences/ folder beside the binary, and the
// notice lists them. A component with no entry in LICENCE_SPECS, a missing archive, a SHA-256 that
// differs from SOURCES.txt, or a missing licence file stops the bundle with nothing half-written.
//
// --arch is for mac only. With it the files go into bin/mac/<arch>/ (one thin, notarized
// binary per architecture). Without it they go into bin/mac/ or bin/win/ as before.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { noticesFor, recordedMingwVersion, repoEncoderMode, configurationLineProblems, licenceFileFor } from "./release-checks.mjs";

const MAX_LINE = 99;

function parseVersionOutput(text) {
  const lines = String(text).split(/\r?\n/);
  const first = lines[0] ?? "";
  const m = /^ffmpeg version (\S+)(?:\s+Copyright\b.*)?$/.exec(first.trim());
  if (!m) return null;
  const version = m[1];
  const r = /^[nN]?(\d+(?:\.\d+){1,2})/.exec(version);
  if (!r) return null;
  let configuration = "";
  for (const line of lines) {
    const idx = line.indexOf("configuration: ");
    if (idx === 0 || (idx > 0 && line.slice(0, idx).trim() === "")) {
      configuration = line.slice(idx + "configuration: ".length).trim();
      break;
    }
  }
  return { version, release: r[1], configuration };
}

function licenceOf(configuration) {
  const has = (flag) => new RegExp(`(^|\\s)${flag}(\\s|$)`).test(configuration);
  if (has("--enable-nonfree")) return "nonfree";
  const gpl = has("--enable-gpl");
  const v3 = has("--enable-version3");
  if (gpl && v3) return "GPL v3";
  if (gpl) return "GPL v2 or later";
  if (v3) return "LGPL v3";
  return "LGPL v2.1 or later";
}

// Each licence name licenceOf gives, with its own text.
const LICENCE_FILES = {
  "GPL v3": "COPYING.GPLv3",
  "GPL v2 or later": "COPYING.GPLv2",
  "LGPL v3": "COPYING.LGPLv3",
  "LGPL v2.1 or later": "COPYING.LGPLv2.1",
};

function licenceFileOf(licence) {
  const file = LICENCE_FILES[licence];
  if (!file) throw new Error(`no licence text is known for "${licence}"`);
  return file;
}

function wrap(text, indent = "") {
  const out = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + word).length > MAX_LINE) {
      out.push(line);
      line = indent + word;
    } else {
      line = line ? line + " " + word : indent + word;
    }
  }
  if (line) out.push(line);
  return out;
}

function noticeText(i) {
  const licenceFile = licenceFileOf(i.licence);
  const lines = [
    "FFMPEG NOTICE",
    "",
    ...wrap(`This panel includes an unmodified FFmpeg build (version ${i.version}), run as a separate program.`),
    "",
    ...wrap(
      `FFmpeg is licensed under the ${i.licence}. Its full text is in the file ${licenceFile} beside this notice.`
    ),
    "",
    "The exact corresponding source for this build is available at:",
    `  ${i.sourceUrl}`,
    "",
    "The build came from:",
    `  ${i.builderUrl}`,
    "",
    "FFmpeg's own upstream source for this release is at:",
    `  https://ffmpeg.org/releases/ffmpeg-${i.release}.tar.xz`,
    "",
    ...wrap(`Configuration: ${i.configuration}`, ""),
  ];
  return lines.join("\n") + "\n";
}

/** Reads the component blocks of SOURCES.txt: a "name version" line, then indented key: value lines. */
function parseSources(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    if (/^\S/.test(raw)) {
      cur = null;
      const m = /^(\S+) (\S+)$/.exec(raw.trim());
      if (m && !raw.includes(":")) {
        cur = { name: m[1], version: m[2], licence: "", sha256: "", url: "", archive: "", targets: [] };
        out.push(cur);
      }
      continue;
    }
    const kv = /^\s+([a-z0-9 ]+):\s*(.*)$/.exec(raw);
    if (!cur || !kv) continue;
    const value = kv[2].trim();
    if (kv[1] === "url") cur.url = value;
    else if (kv[1] === "archive") cur.archive = value;
    else if (kv[1] === "sha256") cur.sha256 = value;
    else if (kv[1] === "licence") cur.licence = value;
    else if (kv[1] === "used in") cur.targets = value.split(",").map((x) => x.trim()).filter(Boolean);
  }
  return out;
}

function ownBuildNoticeText(i) {
  const licenceFile = licenceFileOf(i.licence);
  const isWin = i.target.startsWith("win");
  const encoders = isWin ? " (and on Windows the NVIDIA, AMD and Intel encoder headers)" : "";
  // The software-encoder build links x264 and x265 (rows of SOURCES.txt for the target); the hardware build links
  // neither. The notice names the ones the build has.
  const x26 = ["x264", "x265"].filter((n) => i.components.some((c) => c.targets.includes(i.target) && c.name === n));
  const lines = [
    "FFMPEG NOTICE",
    "",
    ...wrap(
      x26.length
        ? `This panel includes FFmpeg ${i.version}, built for the panel from unmodified FFmpeg source with ${x26.join(" and ")}${encoders}. It runs as a separate program.`
        : `This panel includes FFmpeg ${i.version}, built for the panel from unmodified FFmpeg source with the dav1d AV1 decoder${encoders}, without x264 or x265. It runs as a separate program.`
    ),
    "",
    ...wrap(`It is under the ${i.licence}. The full text is in the file ${licenceFile} beside this notice.`),
    "",
    ...wrap(
      `The complete corresponding source, meaning every source archive used plus the build script, is the file ffmpeg-corresponding-source-${i.version}.tar published with each release at:`
    ),
    `  ${i.sourceUrl}`,
    "",
    `Components used by this build (${i.target}):`,
  ];
  for (const c of i.components.filter((x) => x.targets.includes(i.target))) {
    lines.push("", `${c.name} ${c.version}`, `  license: ${c.licence}`, `  SHA-256: ${c.sha256}`, `  original URL: ${c.url}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * Which files carry each component's own licence or copyright notice, by sources.lock key.
 * "files" are paths inside the source archive (below its top folder). "headers" is a folder of
 * header-only sources whose notices sit in the comment at the top of every header.
 * The text the build is under (from licenses/: COPYING.LGPLv2.1 in hardware mode, COPYING.GPLv3 in software mode) is
 * also shipped separately beside the binary. In hardware mode FFmpeg's GPL and LGPL v3 files don't apply and are not
 * shipped; in software mode they are, with x264's and x265's own.
 */
const SOFTWARE_FFMPEG_FILES = ["LICENSE.md", "COPYING.LGPLv2.1", "COPYING.LGPLv3", "COPYING.GPLv2"];
const LICENCE_SPECS = {
  ffmpeg: { files: ["LICENSE.md", "COPYING.LGPLv2.1"] },
  x264: { files: ["COPYING", "AUTHORS"] },
  x265: { files: ["COPYING"] },
  dav1d: { files: ["COPYING"] },
  libvpl: { files: ["LICENSE"] },
  "nv-codec-headers": { headers: "include" },
  "amf-headers": { headers: "AMF" },
};

/**
 * Licence texts for code linked into a binary that has no source archive in sources.lock. The files
 * are committed in scripts/ffmpeg-build/notices/ and pinned by SHA-256 (see the README there).
 */
const NOTICE_ONLY = [
  {
    name: "mingw-w64",
    version: "14.0.0",
    file: "mingw-w64-COPYING",
    sha256: "99a69660981156c21336fdb5661f89341b013c94e4bf9e1c7467b4745718397f",
    targets: ["win-x64"],
  },
  {
    name: "winpthreads",
    version: "14.0.0",
    file: "winpthreads-COPYING",
    sha256: "63263614cdd29f2f93cba85e992f041b31f9fc7b4033692f31269489a8a1b177",
    targets: ["win-x64"],
  },
];

function collectNoticeOnly(target, repoRoot, toolchainText) {
  const result = [];
  const picked = noticesFor(NOTICE_ONLY, target, toolchainText);
  if (picked.error) fail(picked.error);
  for (const n of picked.entries) {
    const file = path.join(repoRoot, "scripts", "ffmpeg-build", "notices", n.file);
    if (!fs.existsSync(file)) fail(`notice file not found: ${file}`);
    const data = fs.readFileSync(file);
    if (crypto.createHash("sha256").update(data).digest("hex") !== n.sha256) fail(`${file} does not match its pinned SHA-256`);
    result.push({ name: n.name, version: n.version, files: [{ name: "COPYING", data }] });
  }
  return result;
}

function tarList(archive) {
  const out = execFileSync("tar", ["-tf", archive], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return out.split(/\r?\n/).map((x) => x.replace(/^\.\//, "")).filter(Boolean);
}

function tarRead(archive, entry) {
  return execFileSync("tar", ["-xOf", archive, entry], { maxBuffer: 64 * 1024 * 1024 });
}

/** The comment block at the top of a header, with line ends and trailing spaces normalised; null if none. */
function leadingComment(text) {
  const t = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const m = /^\s*(?:(?:[ \t]*\/\/[^\n]*\n)+|\/\*[\s\S]*?\*\/)/.exec(t);
  if (!m) return null;
  return m[0].split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").trim();
}

/**
 * Reads the licence material for every component of the target. Returns
 * [{ name, version, files: [{ name, data }] }] and calls fail() on any problem, before anything is written.
 */
function collectLicences(components, target, sourcesDir) {
  const result = [];
  for (const c of components.filter((x) => x.targets.includes(target))) {
    const spec = LICENCE_SPECS[c.name];
    if (!spec) fail(`${c.name} is linked into ${target} but scripts/bundle-ffmpeg.mjs has no licence files listed for it (LICENCE_SPECS)`);
    if (!c.archive) fail(`SOURCES.txt gives no archive file name for ${c.name}`);
    const archive = path.join(sourcesDir, c.archive);
    if (!fs.existsSync(archive)) fail(`source archive for ${c.name} not found: ${archive} (run scripts/ffmpeg-build/build.sh download)`);
    const got = crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
    if (got !== c.sha256) fail(`${archive} does not match the SHA-256 in SOURCES.txt for ${c.name}`);
    const entries = tarList(archive);
    const top = entries[0].replace(/\/$/, "").split("/")[0];
    const files = [];
    if (spec.files) {
      for (const f of spec.files) {
        if (!entries.includes(`${top}/${f}`)) fail(`${c.name}: licence file ${f} is not in ${c.archive}`);
        files.push({ name: f.replace(/\//g, "-"), data: tarRead(archive, `${top}/${f}`) });
      }
    } else {
      const prefix = `${top}/${spec.headers}/`;
      const headers = entries.filter((e) => e.startsWith(prefix) && /\.(h|hpp)$/.test(e)).sort();
      if (headers.length === 0) fail(`${c.name}: no header files under ${spec.headers}/ in ${c.archive}`);
      const groups = new Map();
      for (const h of headers) {
        const block = leadingComment(tarRead(archive, h).toString("utf8"));
        if (!block || !/permission is hereby granted/i.test(block)) {
          fail(`${c.name}: ${h.slice(top.length + 1)} has no copyright and permission notice at the top`);
        }
        if (!groups.has(block)) groups.set(block, []);
        groups.get(block).push(h.slice(top.length + 1));
      }
      const parts = [
        `Copyright and permission notices from the header files of ${c.name} ${c.version},`,
        `copied unchanged from ${c.archive} (license: ${c.licence}).`,
        "",
      ];
      for (const [block, names] of groups) {
        parts.push("=".repeat(79), `Applies to: ${names.join(", ")}`, "=".repeat(79), "", block, "");
      }
      files.push({ name: "NOTICES.txt", data: Buffer.from(parts.join("\n")) });
    }
    result.push({ name: c.name, version: c.version, files });
  }
  return result;
}

function licenceSection(licences, target, mingwVersion) {
  const lines = [
    "",
    ...wrap(
      "Each component above has its own copyright and permission notice. The notices are copied unchanged from the source archives into the licences folder beside this notice:"
    ),
  ];
  for (const l of licences) {
    for (const f of l.files) lines.push(`  licences/${l.name}-${f.name}`);
  }
  if (target.startsWith("win")) {
    lines.push(
      "",
      ...wrap(
        `The Windows ffmpeg.exe also statically links the mingw-w64 runtime and winpthreads (version ${mingwVersion}, from the mingw-w64 toolchain that builds it). Their license texts are licences/mingw-w64-COPYING and licences/winpthreads-COPYING. The mingw-w64 source is at https://github.com/mingw-w64/mingw-w64 (tag v${mingwVersion}).`
      )
    );
  }
  return lines.join("\n") + "\n";
}

function fail(message) {
  console.error(`bundle-ffmpeg: ${message}`);
  process.exit(1);
}

const argv = process.argv.slice(2);
const positional = [];
const opts = {};
for (let k = 0; k < argv.length; k++) {
  if (argv[k].startsWith("--")) {
    opts[argv[k].slice(2)] = argv[++k];
  } else {
    positional.push(argv[k]);
  }
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testMode = process.env.VFR_ENCODER_MODE_FOR_TESTS;
const encoderMode = testMode === "software" || testMode === "hardware" ? testMode : repoEncoderMode(repoRoot);
if (encoderMode === "software") LICENCE_SPECS.ffmpeg = { files: SOFTWARE_FFMPEG_FILES };

const [platform] = positional;
if (platform !== "mac" && platform !== "win") fail("first argument must be mac or win");
if (opts.arch !== undefined) {
  if (platform !== "mac") fail("--arch is only valid with mac");
  if (opts.arch !== "arm64" && opts.arch !== "x64") fail("--arch must be arm64 or x64");
}

// With --own-build the binary and version file come from <own-build>/<target>/ unless given.
let ownTarget = null;
let mingwVersion = null;
let ownDir = null;
if (opts["own-build"] !== undefined) {
  if (platform === "mac" && !opts.arch) fail("--own-build with mac needs --arch arm64 or --arch x64");
  ownTarget = platform === "win" ? "win-x64" : `mac-${opts.arch}`;
  ownDir = path.join(opts["own-build"].replace(/^~(?=\/|$)/, os.homedir()), ownTarget);
}
const binary = positional[1] ?? (ownDir ? path.join(ownDir, platform === "win" ? "ffmpeg.exe" : "ffmpeg") : undefined);
const versionFile = opts["version-file"] ?? (ownDir ? path.join(ownDir, "version.txt") : undefined);
if (!binary || !fs.existsSync(binary)) fail(`ffmpeg binary not found: ${binary ?? "(none given)"}`);
if (!versionFile || !fs.existsSync(versionFile)) fail("--version-file is missing or not found");
if (!opts["source-url"]) fail("--source-url is required");
let sourcesFile = null;
let buildInfoFile = null;
let licences = [];
let ownComponents = [];
if (ownDir) {
  sourcesFile = path.join(path.dirname(ownDir), "SOURCES.txt");
  if (!fs.existsSync(sourcesFile)) fail(`SOURCES.txt not found: ${sourcesFile}`);
  ownComponents = parseSources(fs.readFileSync(sourcesFile, "utf8"));
  buildInfoFile = path.join(ownDir, "build-info.txt");
  if (!fs.existsSync(buildInfoFile)) fail(`build-info.txt not found: ${buildInfoFile} (rebuild with scripts/ffmpeg-build/build.sh ${ownTarget})`);
  if (!ownComponents.some((c) => c.targets.includes(ownTarget))) fail(`SOURCES.txt lists no components for ${ownTarget}`);
  // Read every licence file first, so a missing one stops the bundle before anything is written.
  const sourcesDir = opts["sources-dir"] ?? path.join(path.dirname(path.dirname(ownDir)), "sources");
  licences = collectLicences(ownComponents, ownTarget, sourcesDir);
  // The Windows notice names the mingw-w64 version the build recorded in toolchain.txt, not a fixed one.
  let toolchainText = null;
  if (ownTarget.startsWith("win")) {
    const toolchainFile = path.join(ownDir, "toolchain.txt");
    if (!fs.existsSync(toolchainFile)) fail(`toolchain.txt not found: ${toolchainFile} (rebuild with scripts/ffmpeg-build/build.sh ${ownTarget})`);
    toolchainText = fs.readFileSync(toolchainFile, "utf8");
    mingwVersion = recordedMingwVersion(toolchainText);
  }
  licences.push(...collectNoticeOnly(ownTarget, path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), toolchainText));
}

const parsed = parseVersionOutput(fs.readFileSync(versionFile, "utf8"));
if (!parsed) fail("the version file does not start with 'ffmpeg version ...'");
const licence = licenceOf(parsed.configuration);
if (licence === "nonfree") fail("this build is nonfree (--enable-nonfree) and cannot be redistributed");
if (encoderMode === "software") {
  // libx265 makes HEVC in software and libx264 is kept in, so the build must be the GPL v3 one with both.
  const problems = configurationLineProblems(parsed.configuration, ownTarget || platform, "software");
  if (problems.length) fail(problems.join("; "));
} else {
  // The hardware build ships FFmpeg as LGPL only: no GPL or LGPL v3 build, and no x264 or x265 in it.
  if (licence !== "LGPL v2.1 or later") fail(`this build is ${licence}; the panel bundles only an LGPL v2.1 or later FFmpeg (configured without --enable-gpl and --enable-version3)`);
  for (const flag of ["--enable-libx264", "--enable-libx265"]) {
    if (new RegExp(`(^|\\s)${flag}(\\s|$)`).test(parsed.configuration)) fail(`this build is configured with ${flag}; the panel bundles FFmpeg without x264 and x265`);
  }
}

const licenceFile = licenceFileOf(licence);
if (licenceFile !== licenceFileFor(encoderMode)) fail(`this build is ${licence}, but the ${encoderMode} panel ships ${licenceFileFor(encoderMode)}`);
const licenceSrc = path.join(repoRoot, "licenses", licenceFile);
if (!fs.existsSync(licenceSrc)) fail(`licence text not found: licenses/${licenceFile}`);

const outDir = path.join(opts.out ?? "dist/cep", "bin", platform, ...(opts.arch ? [opts.arch] : []));
// Everything is checked by now. A bundle is exactly what this run writes: files left by an earlier run (an old
// notice, a licence of a component no longer built in) are cleared first. bin/mac with no --arch also holds the
// other architecture's folder and vfr-addmeta, so only a target folder of its own (bin/win, bin/mac/<arch>) is cleared.
if (platform === "win" || opts.arch) fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const binaryDest = path.join(outDir, platform === "win" ? "ffmpeg.exe" : "ffmpeg");
fs.copyFileSync(binary, binaryDest);
if (platform === "mac") fs.chmodSync(binaryDest, 0o755);

const licenceDest = path.join(outDir, licenceFile);
fs.copyFileSync(licenceSrc, licenceDest);

const noticeDest = path.join(outDir, "FFMPEG-NOTICE.txt");
const extra = [];
if (sourcesFile) {
  fs.writeFileSync(
    noticeDest,
    ownBuildNoticeText({ version: parsed.version, target: ownTarget, licence, sourceUrl: opts["source-url"], components: ownComponents }) +
      licenceSection(licences, ownTarget, mingwVersion)
  );
  const licencesDir = path.join(outDir, "licences");
  fs.rmSync(licencesDir, { recursive: true, force: true });
  fs.mkdirSync(licencesDir, { recursive: true });
  for (const l of licences) {
    for (const f of l.files) {
      const dest = path.join(licencesDir, `${l.name}-${f.name}`);
      fs.writeFileSync(dest, f.data);
      extra.push(dest);
    }
  }
  const sourcesDest = path.join(outDir, "SOURCES.txt");
  fs.copyFileSync(sourcesFile, sourcesDest);
  extra.push(sourcesDest);
  const infoDest = path.join(outDir, "build-info.txt");
  fs.copyFileSync(buildInfoFile, infoDest);
  extra.push(infoDest);
} else {
  fs.writeFileSync(
    noticeDest,
    noticeText({
      platform,
      version: parsed.version,
      release: parsed.release,
      configuration: parsed.configuration,
      licence,
      sourceUrl: opts["source-url"],
      builderUrl: opts["builder-url"] ?? "",
    })
  );
}

console.log(`FFmpeg ${parsed.version} (${licence})`);
for (const f of [binaryDest, licenceDest, noticeDest, ...extra]) console.log(`wrote ${f}`);
