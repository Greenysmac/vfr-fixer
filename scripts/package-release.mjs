#!/usr/bin/env node
// Makes the two release packages from one build:
//   release/<shown>/VFR-Fixer-<shown>-mac.zxp   (bin/mac only)
//   release/<shown>/VFR-Fixer-<shown>-win.zxp   (bin/win only)
//   release/<shown>/ffmpeg-corresponding-source-<ffmpeg version>.tar
//   release/<shown>/SHA256SUMS.txt
// <shown> is the version people see: package.json's 0.70.0 is 0.70 (releaseNames in release-checks.mjs).
//
// Steps: npm run build, bundle the FFmpeg builds from scripts/ffmpeg-build into dist/cep, copy
// dist/cep once per platform with the other platform's bin folder removed, and sign each copy with
// ZXPSignCmd (the one vite-cep-plugin ships) using a self-signed certificate made now and the zxp
// settings in cep.config.ts. Each .zxp is then verified and its contents checked.
//
// It runs on a Mac only. vfr-addmeta (npm run build:addmeta) must already be Developer ID signed, hardened
// and notarized, and both Mac FFmpeg builds notarized (build.sh sign-mac): each Mac binary must pass
// codesign's notarized requirement, before packaging and again inside the finished package.
//
// Each FFmpeg build's version.txt must name the version pinned in sources.lock, and the
// corresponding-source tar must be that version's, with a build recipe identical to scripts/ffmpeg-build.
// Each build must be the GPL v3 build with --enable-libx264 and --enable-libx265 (and libx264, libx265 and prores_ks in
// its encoders.txt when there is one), never --enable-nonfree: in this panel HEVC falls back to libx265 wherever the
// hardware is not an option, and x264 is included but not used by the panel today (REQUIRED_FFMPEG in release-checks.mjs).
//
// THIRD-PARTY-NOTICES.txt (licence name and full licence text of React, ReactDOM, Scheduler, mediainfo.js and everything else in the
// production dependency tree) is made from node_modules at package time and staged next to LICENSE. A package that lacks it, or lacks
// any package that ships, stops the release.
//
// The development .debug file in dist/cep (remote debugging, port 8860) is never staged, and a
// .debug file anywhere in a staged tree or a finished package stops the release.
//
// Nothing is committed, pushed or published. Mac binaries are copied, never edited, so their
// code signatures stay valid; the Mac package is unpacked and checked with codesign.
//
// Usage: npm run release:package
// Environment: FFMPEG_BUILD_ROOT (same meaning as scripts/ffmpeg-build/build.sh).

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { NOTICES_FILE, productionPackages, noticesText, stagedPackages, noticesProblems, pruneUnusedModules } from "./third-party-notices.mjs";
import { macOnlyProblem, notarizedProblem, addmetaSourceProblem, sourceTarProblems, versionProblems, buildInfoProblems, configurationProblems, encodersProblems, REGENERATE_SOURCES, replaceFolder, stagedBinProblems, repoEncoderMode, licenceFileFor, releaseNames, manifestVersionProblems, bundledPathProblems, signingIdentity } from "./release-checks.mjs";
import { shownVersion } from "../src/shared/version.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The panel's encoder switch, which decides what the bundled FFmpeg must be.
const encoderMode = repoEncoderMode(repo);
const pkg = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
const names = releaseNames(pkg.version);
// The version people see (0.70): the release folder, the package names and the manifest use it.
const version = names.shown;
const SOURCE_URL = "https://github.com/Greenysmac/vfr-fixer/releases";
const isWin = process.platform === "win32";

function fail(message) {
  console.error(`\nrelease:package stopped: ${message}`);
  process.exit(1);
}

function step(message) {
  console.log(`\n== ${message}`);
}

function run(file, args, options = {}) {
  return execFileSync(file, args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });
}

function runShown(file, args, options = {}) {
  execFileSync(file, args, { cwd: repo, stdio: "inherit", ...options });
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function mb(file) {
  return `${(fs.statSync(file).size / 1048576).toFixed(1)} MB`;
}

/** Same rule as scripts/ffmpeg-build/build.sh: env, else ~/.cache when the repo path has a space, else build/ffmpeg. */
function buildRoot() {
  let root;
  if (process.env.FFMPEG_BUILD_ROOT) root = path.resolve(process.env.FFMPEG_BUILD_ROOT);
  else if (/\s/.test(repo)) root = path.join(os.homedir(), ".cache", "vfr-scanner-ffmpeg");
  else root = path.join(repo, "build", "ffmpeg");
  return root;
}

/** The FFmpeg version pinned in scripts/ffmpeg-build/sources.lock (the row whose key is ffmpeg). */
function ffmpegVersion() {
  const lock = path.join(repo, "scripts", "ffmpeg-build", "sources.lock");
  if (!fs.existsSync(lock)) fail(`${lock} is missing, so the bundled FFmpeg version is unknown`);
  for (const line of fs.readFileSync(lock, "utf8").split(/\r?\n/)) {
    if (/^\s*#/.test(line) || line.trim() === "") continue;
    const cols = line.trim().split(/\s+/);
    if (cols[0] === "ffmpeg" && cols[1]) return cols[1];
  }
  return fail(`no ffmpeg row in ${lock}, so the bundled FFmpeg version is unknown`);
}

/** The default export of cep.config.ts, evaluated, so the zxp settings have one home. */
function loadCepConfig() {
  let source = fs.readFileSync(path.join(repo, "cep.config.ts"), "utf8");
  source = source.replace(/^import .*$/gm, "").replace(/^export default config;?$/m, "");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2020 } }).outputText;
  const config = new Function("version", "shownVersion", `${js}\nreturn config;`)(pkg.version, shownVersion);
  if (config.version !== version) fail(`cep.config.ts gives the manifest version ${config.version}, not ${version}`);
  const z = config.zxp;
  for (const key of ["country", "province", "org", "password"]) {
    if (!z || typeof z[key] !== "string" || z[key] === "") fail(`cep.config.ts has no zxp.${key}`);
  }
  if (!config.id) fail("cep.config.ts has no id");
  return config;
}

const signer = (() => {
  const dir = path.join(repo, "node_modules", "vite-cep-plugin", "lib", "bin");
  const name = isWin ? "ZXPSignCmd.exe" : "ZXPSignCmd";
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) fail(`${file} is missing; run npm install`);
  if (!isWin) fs.chmodSync(file, fs.statSync(file).mode | 0o111);
  return { dir, file };
})();

function zxpCmd(args) {
  return execFileSync(signer.file, args, { cwd: signer.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function listZip(file) {
  if (isWin) return run("tar", ["-tf", file]).split(/\r?\n/).filter(Boolean);
  return run("unzip", ["-Z1", file]).split("\n").filter(Boolean);
}

/** Every .debug file under a folder, as paths relative to it. Does not follow symlinks. */
function findDebugFiles(dir, base = dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.name === ".debug") found.push(path.relative(base, full));
    else if (entry.isDirectory()) found.push(...findDebugFiles(full, base));
  }
  return found;
}

/** The Mac package needs vfr-addmeta signed by our Developer ID (VFR_SIGN_IDENTITY or scripts/signing.local) with the hardened runtime and notarized. */
function checkAddmeta(file) {
  const hint = "run npm run build:addmeta";
  const signing = signingIdentity(repo);
  if (signing.problem) fail(`vfr-addmeta's signature can't be checked: ${signing.problem}`);
  const ADDMETA_IDENTITY = signing.identity;
  if (!fs.existsSync(file)) fail(`${file} is missing; ${hint}`);
  // codesign and spctl write their report to stderr, so read both streams.
  const both = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: repo, encoding: "utf8" });
    return `${r.stdout ?? ""}${r.stderr ?? ""}`;
  };
  const info = both("codesign", ["-dvv", file]);
  if (!info.includes(`Authority=${ADDMETA_IDENTITY}`)) fail(`${file} is not signed by "${ADDMETA_IDENTITY}"; ${hint}`);
  if (!/flags=0x[0-9a-f]+\([^)]*\bruntime\b/.test(info)) fail(`${file} has no hardened runtime flag; ${hint}`);
  const assessment = both("spctl", ["-a", "-vvv", "-t", "install", file]);
  if (!assessment.includes("source=Notarized Developer ID")) fail(`${file} is not accepted by spctl as Notarized Developer ID; ${hint}`);
  // Signed and notarized isn't enough: it must be built from the native/addmeta.swift in this repo.
  const stale = addmetaSourceProblem(file, path.join(repo, "native", "addmeta.swift"));
  if (stale) fail(stale);
}

function main() {
  const notMac = macOnlyProblem(process.platform);
  if (notMac) fail(notMac);
  const config = loadCepConfig();
  const z = config.zxp;
  const root = buildRoot();
  const own = path.join(root, "out");
  if (/\s/.test(root)) fail(`the FFmpeg build root has a space in its path: ${root}`);
  const ffVersion = ffmpegVersion();
  // Exactly the bundled version: the build output can also hold tars of older versions.
  const sourceTar = `ffmpeg-corresponding-source-${ffVersion}.tar`;
  for (const t of ["mac-arm64/ffmpeg", "mac-x64/ffmpeg", "win-x64/ffmpeg.exe"]) {
    if (!fs.existsSync(path.join(own, t))) fail(`${path.join(own, t)} is missing; build FFmpeg first (scripts/ffmpeg-build/README.md)`);
  }
  if (!fs.existsSync(path.join(own, sourceTar))) fail(`${sourceTar} is missing from ${own} (FFmpeg ${ffVersion} is the version pinned in sources.lock); run ${REGENERATE_SOURCES}`);
  const pinProblems = [
    ...versionProblems(own, ffVersion),
    ...sourceTarProblems(own, ffVersion, path.join(repo, "scripts", "ffmpeg-build"), fs.readFileSync(path.join(repo, "scripts", "ffmpeg-build", "sources.lock"), "utf8")),
    // The binaries must come from the pinned sources and the current recipe, have every codec build.sh turns on, and
    // be what the encoder mode needs: LGPL with no x264 or x265 (hardware), or GPL with both (software).
    ...buildInfoProblems(own, ffVersion, path.join(repo, "scripts", "ffmpeg-build")),
    ...configurationProblems(own, fs.readFileSync(path.join(repo, "scripts", "ffmpeg-build", "build.sh"), "utf8"), encoderMode),
    ...encodersProblems(own, encoderMode),
  ];
  if (pinProblems.length) fail(pinProblems.join("\n  "));

  // Everything is made in a staging folder next to the final one (same disk, so the swap is a rename).
  // release/<version> is replaced only after every step and check has passed, so a failed run leaves the last release alone.
  const finalDir = path.join(repo, "release", names.folder);
  const outDir = path.join(repo, "release", `.staging-${names.folder}-${process.pid}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  // fail() ends the process without running `finally`, so the staging folder is removed on every exit. After a good swap it is gone already.
  process.on("exit", () => fs.rmSync(outDir, { recursive: true, force: true }));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-release-"));

  try {
    step("Check vfr-addmeta (Developer ID, hardened runtime, notarized, built from native/addmeta.swift)");
    checkAddmeta(path.join(repo, "src", "bin", "mac", "vfr-addmeta"));
    step("Check the Mac binaries are notarized");
    for (const f of [path.join(own, "mac-arm64", "ffmpeg"), path.join(own, "mac-x64", "ffmpeg"), path.join(repo, "src", "bin", "mac", "vfr-addmeta")]) {
      const problem = notarizedProblem(f);
      if (problem) fail(`${problem}; run scripts/ffmpeg-build/build.sh sign-mac (FFmpeg) or npm run build:addmeta (vfr-addmeta)`);
    }

    step("Build the panel");
    runShown("npm", ["run", "build"]);

    step("Bundle FFmpeg from our own build");
    for (const args of [
      ["mac", "--arch", "arm64"],
      ["mac", "--arch", "x64"],
      ["win"],
    ]) {
      runShown("node", ["scripts/bundle-ffmpeg.mjs", args[0], "--own-build", own, ...args.slice(1), "--out", "dist/cep", "--source-url", SOURCE_URL]);
    }

    step("Make THIRD-PARTY-NOTICES.txt from the production dependencies");
    let notices;
    let noticePackages;
    try {
      noticePackages = productionPackages(repo);
      notices = noticesText(noticePackages);
    } catch (e) {
      fail(e.message);
    }
    console.log(`  ${noticePackages.length} packages: ${noticePackages.map((p) => p.name).join(", ")}`);

    step("Make the self-signed certificate");
    const cert = path.join(work, `${config.id}-cert.p12`);
    zxpCmd(["-selfSignedCert", z.country, z.province, z.org, config.id, z.password, cert]);

    const tsas = (Array.isArray(z.tsa) ? z.tsa : z.tsa ? [z.tsa] : []).filter(Boolean);
    const sign = (stage, zxp) => {
      const base = ["-sign", stage, zxp, cert, z.password];
      for (const tsa of tsas) {
        try {
          zxpCmd([...base, "-tsa", tsa]);
          return `timestamp ${tsa}`;
        } catch (e) {
          console.warn(`  timestamp server ${tsa} failed: ${String(e.message).split("\n")[0]}`);
          fs.rmSync(zxp, { force: true });
        }
      }
      if (!z.allowSkipTSA) fail("no timestamp server worked and allowSkipTSA is off");
      console.warn("  signing without a timestamp: this package will stop verifying when the certificate expires");
      zxpCmd(base);
      return "no timestamp";
    };

    const results = [];
    for (const platform of ["mac", "win"]) {
      const other = platform === "mac" ? "win" : "mac";
      step(`Stage and sign the ${platform} package`);
      const stage = path.join(work, `stage-${platform}`);
      // vite-cep-plugin writes a .debug file into every build (it turns on remote debugging on
      // port 8860). It is for development only and must never be in a signed package.
      fs.cpSync(path.join(repo, "dist", "cep"), stage, {
        recursive: true,
        verbatimSymlinks: true,
        filter: (src) => path.basename(src) !== ".debug",
      });
      fs.rmSync(path.join(stage, "bin", other), { recursive: true, force: true });
      // The build already does this; doing it again here keeps a dist/cep from an older build from shipping dev-tool copies.
      const unused = pruneUnusedModules(stage, repo);
      if (unused.length > 0) console.log(`  left out ${unused.length} copied modules the panel never loads: ${unused.join(", ")}`);
      fs.writeFileSync(path.join(stage, NOTICES_FILE), notices);
      const staleNotices = noticesProblems(fs.readFileSync(path.join(stage, NOTICES_FILE), "utf8"), noticePackages, stagedPackages(stage));
      if (staleNotices.length > 0) fail(`the ${platform} staging folder: ${staleNotices.join("; ")}`);
      const strayBin = stagedBinProblems(stage, platform, encoderMode);
      if (strayBin.length > 0) fail(strayBin.join("\n"));
      const buildPaths = bundledPathProblems(stage, root);
      if (buildPaths.length > 0) fail(`the ${platform} staging folder: ${buildPaths.join("; ")}`);
      const strayDebug = findDebugFiles(stage);
      if (strayDebug.length > 0) fail(`the ${platform} staging folder holds a .debug file (it would turn on CEP remote debugging): ${strayDebug.join(", ")}`);
      const zxp = path.join(outDir, names.zxp(platform));
      const stamp = sign(stage, zxp);

      const verify = zxpCmd(["-verify", zxp, "-certinfo"]);
      const entries = listZip(zxp);
      const has = (prefix) => entries.some((e) => e.startsWith(prefix));
      const checks = [];
      const need = (label, ok) => {
        checks.push(`${ok ? "ok  " : "FAIL"} ${label}`);
        if (!ok) fail(`${path.basename(zxp)}: ${label}`);
      };
      need("verifies with ZXPSignCmd", verify.includes("Signature verified successfully"));
      need(`has bin/${platform}/`, has(`bin/${platform}/`));
      need(`has no bin/${other}/`, !has(`bin/${other}/`));
      need("has no .debug file (CEP remote debugging)", !entries.some((e) => path.posix.basename(e.replace(/\/+$/, "")) === ".debug"));
      const lic = licenceFileFor(encoderMode);
      const x26 = (dir) => (encoderMode === "software" ? [`${dir}/licences/x264-COPYING`, `${dir}/licences/x265-COPYING`] : []);
      if (platform === "mac") {
        for (const f of ["bin/mac/arm64/ffmpeg", "bin/mac/arm64/FFMPEG-NOTICE.txt", `bin/mac/arm64/${lic}`, "bin/mac/arm64/SOURCES.txt", "bin/mac/arm64/licences/dav1d-COPYING", "bin/mac/arm64/licences/ffmpeg-COPYING.LGPLv2.1", ...x26("bin/mac/arm64"), "bin/mac/x64/ffmpeg", "bin/mac/x64/FFMPEG-NOTICE.txt", `bin/mac/x64/${lic}`, "bin/mac/x64/SOURCES.txt", "bin/mac/x64/licences/dav1d-COPYING", "bin/mac/x64/licences/ffmpeg-COPYING.LGPLv2.1", ...x26("bin/mac/x64"), "bin/mac/vfr-addmeta"]) {
          need(`has ${f}`, entries.includes(f));
        }
      } else {
        for (const f of ["bin/win/ffmpeg.exe", "bin/win/FFMPEG-NOTICE.txt", `bin/win/${lic}`, "bin/win/SOURCES.txt", "bin/win/licences/dav1d-COPYING", "bin/win/licences/libvpl-LICENSE", "bin/win/licences/nv-codec-headers-NOTICES.txt", "bin/win/licences/amf-headers-NOTICES.txt", ...x26("bin/win")]) need(`has ${f}`, entries.includes(f));
      }
      if (encoderMode === "hardware") need("has no x264, x265 or GPL text in bin/ (the bundled FFmpeg is LGPL)", !entries.some((e) => e.startsWith("bin/") && /(^|\/)(x264|x265)-|COPYING\.GPLv3$/.test(e)));
      else need("has no LGPL-only licence text beside a binary (the bundled FFmpeg is GPL v3)", !entries.some((e) => /^bin\/(mac\/(arm64|x64)|win)\/COPYING\.LGPLv2\.1$/.test(e)));
      need("has CSXS/manifest.xml and LICENSE",entries.includes("CSXS/manifest.xml") && entries.includes("LICENSE"));
      need(`has ${NOTICES_FILE} at the package root`, entries.includes(NOTICES_FILE));

      // The package must hold the same bytes as our build, and on the Mac the signatures must still verify.
      const unpack = path.join(work, `unpacked-${platform}`);
      fs.mkdirSync(unpack, { recursive: true });
      if (isWin) run("tar", ["-xf", zxp, "-C", unpack]);
      else run("unzip", ["-q", zxp, "-d", unpack]);
      const manifestProblems = manifestVersionProblems(fs.readFileSync(path.join(unpack, "CSXS", "manifest.xml"), "utf8"), pkg.version);
      need(`CSXS/manifest.xml says version ${version}${manifestProblems.length ? ` (${manifestProblems.join("; ")})` : ""}`, manifestProblems.length === 0);
      const shippedNotices = fs.existsSync(path.join(unpack, NOTICES_FILE)) ? fs.readFileSync(path.join(unpack, NOTICES_FILE), "utf8") : null;
      const noticeProblems = noticesProblems(shippedNotices, noticePackages, stagedPackages(unpack));
      need(`${NOTICES_FILE} holds the licence text of every bundled package${noticeProblems.length ? ` (${noticeProblems.join("; ")})` : ""}`, noticeProblems.length === 0);
      const bins =
        platform === "mac"
          ? [["bin/mac/arm64/ffmpeg", "mac-arm64/ffmpeg"], ["bin/mac/x64/ffmpeg", "mac-x64/ffmpeg"]]
          : [["bin/win/ffmpeg.exe", "win-x64/ffmpeg.exe"]];
      for (const [inZip, built] of bins) {
        need(`${inZip} is byte-identical to the FFmpeg build`, sha256(path.join(unpack, inZip)) === sha256(path.join(own, built)));
        if (platform === "mac") {
          const bin = path.join(unpack, inZip);
          const mode = fs.statSync(bin).mode;
          need(`${inZip} is executable after unzip`, (mode & 0o111) !== 0);
          need(`${inZip} passes the notarized requirement`, notarizedProblem(bin) === null);
        }
      }
      if (platform === "mac") {
        const addmeta = path.join(unpack, "bin/mac/vfr-addmeta");
        need("bin/mac/vfr-addmeta is byte-identical to the build", sha256(addmeta) === sha256(path.join(repo, "dist/cep/bin/mac/vfr-addmeta")));
        need("bin/mac/vfr-addmeta is executable after unzip", (fs.statSync(addmeta).mode & 0o111) !== 0);
        need("bin/mac/vfr-addmeta passes the notarized requirement", notarizedProblem(addmeta) === null);
      }
      results.push({ zxp, stamp, checks, entries: entries.length });
    }

    step("Copy the corresponding source and write SHA256SUMS.txt");
    const tarOut = path.join(outDir, sourceTar);
    fs.copyFileSync(path.join(own, sourceTar), tarOut);
    const files = fs.readdirSync(outDir).filter((n) => n !== "SHA256SUMS.txt").sort();
    fs.writeFileSync(path.join(outDir, "SHA256SUMS.txt"), files.map((n) => `${sha256(path.join(outDir, n))}  ${n}`).join("\n") + "\n");

    step(`Release ${version}`);
    for (const r of results) {
      console.log(`${path.basename(r.zxp)}  ${mb(r.zxp)}  (${r.entries} entries, ${r.stamp})`);
      for (const c of r.checks) console.log(`  ${c}`);
    }
    console.log(`${sourceTar}  ${mb(tarOut)}`);
    console.log(`SHA256SUMS.txt\n${fs.readFileSync(path.join(outDir, "SHA256SUMS.txt"), "utf8")}`);
    step(`Replace release/${version}`);
    replaceFolder(outDir, finalDir);
    console.log(`Output: ${finalDir}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main();
