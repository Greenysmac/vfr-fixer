// Checks package-release.mjs runs before it builds anything, kept apart so they can be tested
// without building or signing (src/shared/release-checks.test.ts).

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { shownVersion } from "../src/shared/version.mjs";

export const TARGETS = ["mac-arm64", "mac-x64", "win-x64"];

/**
 * The FFmpeg this panel bundles: "software", the GPL v3 build with x264 and x265. HEVC falls back to libx265 wherever
 * the hardware is not an option and Smaller, slower always uses it (encoderFor in src/shared/conform/encode.ts). x264 is
 * built in and shipped with its notice but the panel doesn't use it today (kept in case H.264 comes back).
 * "hardware" (LGPL, neither) is kept for the checks' own tests and for a build that drops the fallback.
 */
export const REQUIRED_FFMPEG = "software";

/** The FFmpeg the repo at `repoRoot` needs: always REQUIRED_FFMPEG for this panel. */
export function repoEncoderMode(repoRoot) {
  void repoRoot;
  return REQUIRED_FFMPEG;
}
export const REGENERATE_SOURCES = "scripts/ffmpeg-build/build.sh sources";

/** The Mac package needs codesign and a notarization check, so the release is made on a Mac only. */
export function macOnlyProblem(platform) {
  return platform === "darwin" ? null : `the Mac package can only be made on a Mac (this is ${platform}): its binaries must be checked for notarization with codesign`;
}

/** The rows of sources.lock: key, version and archive filename. */
export function lockRows(lockText) {
  const rows = [];
  for (const line of String(lockText).split(/\r?\n/)) {
    if (/^\s*#/.test(line) || line.trim() === "") continue;
    const cols = line.trim().split(/\s+/);
    if (cols.length >= 4) rows.push({ key: cols[0], version: cols[1], sha256: cols[2], filename: cols[3] });
  }
  return rows;
}

/** Each FFmpeg build's version.txt must name exactly the pinned version on its first line. */
export function versionProblems(own, pinned) {
  const problems = [];
  for (const t of TARGETS) {
    const file = path.join(own, t, "version.txt");
    if (!fs.existsSync(file)) {
      problems.push(`${file} is missing; build FFmpeg ${pinned} for ${t} first (scripts/ffmpeg-build/README.md)`);
      continue;
    }
    const first = fs.readFileSync(file, "utf8").split(/\r?\n/)[0] || "";
    const m = /^ffmpeg version (\S+)/.exec(first.trim());
    const got = m ? m[1] : "unknown";
    if (got !== pinned) problems.push(`the ${t} FFmpeg build is version ${got}, but sources.lock pins ${pinned}; rebuild it with scripts/ffmpeg-build/build.sh ${t}`);
  }
  return problems;
}

/** Every file under a folder, as relative paths with forward slashes, without .DS_Store (build.sh leaves those out). */
function filesUnder(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...filesUnder(full, base));
    else if (e.name !== ".DS_Store") out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}


const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/**
 * The files that decide what an FFmpeg binary is: everything in scripts/ffmpeg-build except README.md files and
 * notices/ (licence texts, pinned by SHA-256 in bundle-ffmpeg.mjs). Same rule as recipe_files in build.sh.
 */
export function recipeFiles(recipeDir) {
  return filesUnder(recipeDir).filter((f) => !f.endsWith(".md") && f.indexOf("notices/") !== 0);
}

/** build-info.txt: a "target: <t>" line, a "binary: <sha256>" line (the binary as released) and one "<sha256>  <path>" line per recipe file; # lines are comments. */
export function parseBuildInfo(text) {
  const out = { target: null, binary: null, files: new Map() };
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*#/.test(line) || line.trim() === "") continue;
    const t = /^target:\s*(\S+)\s*$/.exec(line);
    if (t) {
      out.target = t[1];
      continue;
    }
    const b = /^binary:\s*([0-9a-f]{64})\s*$/.exec(line);
    if (b) {
      out.binary = b[1];
      continue;
    }
    const f = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (f) out.files.set(f[2], f[1]);
  }
  return out;
}

/**
 * Each target's build-info.txt (written by build.sh next to the binary) must show the binary was built from the
 * recipe in the repo now and the one in the corresponding-source tar: same files, same SHA-256 of each, which
 * includes sources.lock. An older binary left in out/ after a pin or script change fails here.
 */
export function buildInfoProblems(own, pinned, recipeDir) {
  const problems = [];
  const name = `ffmpeg-corresponding-source-${pinned}`;
  const tar = path.join(own, `${name}.tar`);
  const tarOk = fs.existsSync(tar);
  const prefix = `${name}/scripts/ffmpeg-build/`;
  const repoFiles = recipeFiles(recipeDir);
  for (const t of TARGETS) {
    const again = `rebuild it with scripts/ffmpeg-build/build.sh ${t}`;
    const file = path.join(own, t, "build-info.txt");
    if (!fs.existsSync(file)) {
      problems.push(`${file} is missing, so the ${t} FFmpeg binary can't be tied to the recipe; ${again}`);
      continue;
    }
    const info = parseBuildInfo(fs.readFileSync(file, "utf8"));
    if (info.target !== t) problems.push(`${file} says it is for ${info.target || "no target"}, not ${t}; ${again}`);
    // The binary itself must be the one build-info.txt vouches for (written after the smoke test, and after signing on the Mac).
    const bin = path.join(own, t, t === "win-x64" ? "ffmpeg.exe" : "ffmpeg");
    if (!info.binary) problems.push(`the ${t} FFmpeg build-info.txt has no hash of the binary; ${again}`);
    else if (!fs.existsSync(bin)) problems.push(`${bin} is missing; ${again}`);
    else if (sha256(fs.readFileSync(bin)) !== info.binary) problems.push(`the ${t} FFmpeg binary isn't the one its build-info.txt was written for (a build that failed, or a binary signed or changed since); ${t.startsWith("mac") ? `run scripts/ffmpeg-build/build.sh sign-mac ${t} if it was only signed, otherwise ` : ""}${again}`);
    for (const f of repoFiles) {
      const want = sha256(fs.readFileSync(path.join(recipeDir, f)));
      const got = info.files.get(f);
      if (!got) problems.push(`the ${t} FFmpeg build-info.txt has no ${f}, which the repo's recipe has; ${again}`);
      else if (got !== want) problems.push(`the ${t} FFmpeg binary was built from a different scripts/ffmpeg-build/${f} than the repo has now; ${again}`);
      else if (tarOk) {
        let inTar = null;
        try {
          inTar = sha256(execFileSync("tar", ["-xOf", tar, prefix + f], { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
        } catch {
          inTar = null;
        }
        if (inTar !== got) problems.push(`the ${t} FFmpeg binary was built from a scripts/ffmpeg-build/${f} that isn't the one in ${name}.tar; ${again}`);
      }
    }
    info.files.forEach((_h, f) => {
      if (repoFiles.indexOf(f) < 0) problems.push(`the ${t} FFmpeg build-info.txt lists ${f}, which the repo's recipe no longer has; ${again}`);
    });
  }
  return problems;
}

/**
 * The --enable-* flags build.sh passes to FFmpeg's configure for a target, read from the build_ffmpeg function:
 * the shared list, then the Mac or the Windows branch. --enable-cross-compile is left out (only Intel Mac and
 * Windows get it). Returns null when build.sh doesn't have the expected shape.
 */
export function configureFlags(buildShText, target) {
  const start = buildShText.indexOf("build_ffmpeg() {");
  const end = buildShText.indexOf("printf '%s\\n' \"${args[@]}\"", start);
  if (start < 0 || end < 0) return null;
  const body = buildShText.slice(start, end).split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
  const mac = body.indexOf('if [ "$KIND" = "mac" ]');
  const other = mac < 0 ? -1 : body.indexOf("\n  else", mac);
  if (mac < 0 || other < 0) return null;
  const part = target === "win-x64" ? body.slice(0, mac) + body.slice(other) : body.slice(0, other);
  const flags = new Set(part.match(/--enable-[a-z0-9][a-z0-9-]*/g) || []);
  flags.delete("--enable-cross-compile");
  return Array.from(flags);
}

/** Configure flags a bundled FFmpeg must not have in hardware mode: they make it GPL, LGPL v3 or nonfree, or put x264 or x265 in it. */
export const FORBIDDEN_FLAGS = ["--enable-gpl", "--enable-version3", "--enable-nonfree", "--enable-libx264", "--enable-libx265"];
/** Encoders a bundled FFmpeg must not have in hardware mode. The panel uses the hardware encoders and prores_ks instead. */
export const FORBIDDEN_ENCODERS = ["libx264", "libx264rgb", "libx265"];
/** The licence the bundled FFmpeg must be under in hardware mode, as licenceOf in bundle-ffmpeg.mjs and src/shared/ffmpeg-notice.ts names it. */
export const EXPECTED_LICENCE = "LGPL v2.1 or later";
/** Software mode: the configure flags the bundled FFmpeg must have (libx265 makes HEVC in software; libx264 is included, unused today), and the one it must not. */
export const SOFTWARE_REQUIRED_FLAGS = ["--enable-gpl", "--enable-version3", "--enable-libx264", "--enable-libx265"];
export const SOFTWARE_FORBIDDEN_FLAGS = ["--enable-nonfree"];
/** Software mode: the encoders the bundled FFmpeg must have. */
export const SOFTWARE_REQUIRED_ENCODERS = ["libx264", "libx265", "prores_ks"];
/** Software mode: the licence the bundled FFmpeg is under (configured with --enable-gpl --enable-version3). */
export const SOFTWARE_LICENCE = "GPL v3";
/** The licence text beside each bundled binary, per mode. */
export function licenceFileFor(mode) {
  return mode === "software" ? "COPYING.GPLv3" : "COPYING.LGPLv2.1";
}

/** The licence a configuration line gives FFmpeg (same rule as licenceOf in src/shared/ffmpeg-notice.ts). */
export function licenceOfConfiguration(configuration) {
  const has = (flag) => new RegExp(`(^|\\s)${flag}(\\s|$)`).test(configuration);
  if (has("--enable-nonfree")) return "nonfree";
  const gpl = has("--enable-gpl");
  const v3 = has("--enable-version3");
  if (gpl && v3) return "GPL v3";
  if (gpl) return "GPL v2 or later";
  if (v3) return "LGPL v3";
  return "LGPL v2.1 or later";
}

/**
 * What is wrong with one configuration line (from `ffmpeg -version`). Hardware mode: a forbidden flag, or a licence other
 * than LGPL v2.1 or later. Software mode: a missing libx264, libx265, GPL or version3 flag, nonfree, or a licence other than GPL v3.
 */
export function configurationLineProblems(configuration, target, mode = "hardware") {
  const have = new Set(String(configuration).replace(/^\s*configuration:/, "").trim().split(/\s+/));
  const problems = [];
  if (mode === "software") {
    const missing = SOFTWARE_REQUIRED_FLAGS.filter((f) => !have.has(f));
    if (missing.length) problems.push(`the ${target} FFmpeg binary is configured without ${missing.join(", ")}; the software-encoder panel needs the GPL build with libx264 and libx265; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
    const bad = SOFTWARE_FORBIDDEN_FLAGS.filter((f) => have.has(f));
    if (bad.length) problems.push(`the ${target} FFmpeg binary is configured with ${bad.join(", ")} and cannot be redistributed; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
    const lic = licenceOfConfiguration(String(configuration));
    if (lic !== SOFTWARE_LICENCE && !bad.length) problems.push(`the ${target} FFmpeg binary is under the ${lic}, not the ${SOFTWARE_LICENCE}; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
    return problems;
  }
  const bad = FORBIDDEN_FLAGS.filter((f) => have.has(f));
  if (bad.length) problems.push(`the ${target} FFmpeg binary is configured with ${bad.join(", ")}; the bundled FFmpeg must be LGPL with no x264 or x265; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
  const licence = licenceOfConfiguration(String(configuration));
  if (licence !== EXPECTED_LICENCE) problems.push(`the ${target} FFmpeg binary is under the ${licence}, not the ${EXPECTED_LICENCE}; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
  return problems;
}

/**
 * Each version.txt (the output of `ffmpeg -version`) must show every --enable-* flag build.sh uses for that target, none
 * of FORBIDDEN_FLAGS, and so the LGPL v2.1 or later licence. build.sh itself must not turn on a forbidden flag either.
 */
export function configurationProblems(own, buildShText, mode = "hardware") {
  const problems = [];
  const must = mode === "software" ? ["--enable-libx264", "--enable-libx265", "--enable-libdav1d"] : ["--enable-libdav1d"];
  for (const t of TARGETS) {
    const file = path.join(own, t, "version.txt");
    if (!fs.existsSync(file)) continue; // versionProblems reports it
    const flags = configureFlags(buildShText, t);
    if (!flags || must.some((m) => flags.indexOf(m) < 0)) {
      problems.push(`can't read the ${t} configure flags (${must.map((m) => m.replace("--enable-", "")).join(", ")}) from scripts/ffmpeg-build/build.sh`);
      continue;
    }
    const banned = flags.filter((f) => (mode === "software" ? SOFTWARE_FORBIDDEN_FLAGS : FORBIDDEN_FLAGS).indexOf(f) >= 0);
    if (banned.length) problems.push(mode === "software"
      ? `scripts/ffmpeg-build/build.sh configures the ${t} FFmpeg with ${banned.join(", ")}, which cannot be redistributed`
      : `scripts/ffmpeg-build/build.sh configures the ${t} FFmpeg with ${banned.join(", ")}; the bundled FFmpeg must be LGPL with no x264 or x265`);
    const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((l) => /^\s*configuration:/.test(l));
    if (line === undefined) {
      problems.push(`${file} has no configuration line, so the ${t} FFmpeg licence can't be checked; rebuild it with scripts/ffmpeg-build/build.sh ${t}`);
      continue;
    }
    const have = new Set(line.replace(/^\s*configuration:/, "").trim().split(/\s+/));
    const missing = flags.filter((f) => !have.has(f));
    if (missing.length) problems.push(`the ${t} FFmpeg binary is built without ${missing.join(", ")}, which build.sh turns on; rebuild it with scripts/ffmpeg-build/build.sh ${t}`);
    problems.push(...configurationLineProblems(line, t, mode));
  }
  return problems;
}

/**
 * The encoder names in an encoder list: the output of `ffmpeg -encoders` (lines like " V....D prores_ks  Apple ProRes",
 * below the "------" line) or one name per line as build.sh writes it for a binary it can't run. # lines are comments.
 */
export function encoderNames(text) {
  const lines = String(text).split(/\r?\n/);
  const dash = lines.findIndex((l) => /^\s*-{3,}\s*$/.test(l));
  const names = [];
  for (const raw of dash >= 0 ? lines.slice(dash + 1) : lines) {
    const l = raw.trim();
    if (l === "" || l.startsWith("#")) continue;
    const m = /^[VASDFXB.]{6}\s+(\S+)/.exec(l);
    if (m) names.push(m[1]);
    else if (/^[a-z0-9_]+$/.test(l)) names.push(l);
  }
  return names;
}

/**
 * What is wrong with one encoder list. Hardware mode: a forbidden encoder (libx264, libx265), or no prores_ks. Software
 * mode: a missing libx264, libx265 or prores_ks. Either way, nothing readable.
 */
export function encoderListProblems(text, target, mode = "hardware") {
  const names = encoderNames(text);
  if (names.length === 0) return [`the ${target} FFmpeg encoder list is empty or unreadable; rebuild it with scripts/ffmpeg-build/build.sh ${target}`];
  const problems = [];
  if (mode === "software") {
    const missing = SOFTWARE_REQUIRED_ENCODERS.filter((e) => names.indexOf(e) < 0);
    if (missing.length) problems.push(`the ${target} FFmpeg binary has no ${missing.join(", ")} encoder${missing.length > 1 ? "s" : ""}, which the software-encoder panel needs; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
    return problems;
  }
  const bad = FORBIDDEN_ENCODERS.filter((e) => names.indexOf(e) >= 0);
  if (bad.length) problems.push(`the ${target} FFmpeg binary has the ${bad.join(" and ")} encoder${bad.length > 1 ? "s" : ""}; the bundled FFmpeg must have no x264 or x265; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
  if (names.indexOf("prores_ks") < 0) problems.push(`the ${target} FFmpeg binary has no prores_ks encoder, which the panel needs; rebuild it with scripts/ffmpeg-build/build.sh ${target}`);
  return problems;
}

/**
 * Each target's encoders.txt must pass encoderListProblems. In hardware mode it must exist (the LGPL build.sh writes it
 * beside version.txt). The GPL recipe of software mode doesn't write one: its smoke test encodes with libx264 and
 * libx265 and configurationProblems requires both flags, so a missing encoders.txt is not a problem there.
 */
export function encodersProblems(own, mode = "hardware") {
  const problems = [];
  for (const t of TARGETS) {
    const file = path.join(own, t, "encoders.txt");
    if (!fs.existsSync(file)) {
      if (mode === "software") continue;
      problems.push(`${file} is missing, so the ${t} FFmpeg encoders can't be checked for libx264 and libx265; rebuild it with scripts/ffmpeg-build/build.sh ${t}`);
      continue;
    }
    problems.push(...encoderListProblems(fs.readFileSync(file, "utf8"), t, mode));
  }
  return problems;
}

/**
 * The corresponding-source tar must be the one for the pinned version, hold every pinned source archive,
 * and carry a copy of the build recipe (scripts/ffmpeg-build) identical to the repo's, byte for byte.
 */
export function sourceTarProblems(own, pinned, recipeDir, lockText) {
  const name = `ffmpeg-corresponding-source-${pinned}`;
  const tar = path.join(own, `${name}.tar`);
  const again = `run ${REGENERATE_SOURCES} to make it again`;
  if (!fs.existsSync(tar)) return [`${name}.tar is missing from ${own} (FFmpeg ${pinned} is the version pinned in sources.lock); ${again}`];
  const entries = execFileSync("tar", ["-tf", tar], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean);
  const problems = [];
  const outside = entries.filter((e) => e !== `${name}/` && e.indexOf(`${name}/`) !== 0);
  if (outside.length) problems.push(`${name}.tar holds files outside ${name}/ (${outside[0]}), so it isn't the source for FFmpeg ${pinned}; ${again}`);
  for (const row of lockRows(lockText)) {
    const member = `${name}/build/ffmpeg/sources/${row.filename}`;
    if (entries.indexOf(member) < 0) {
      problems.push(`${name}.tar has no ${row.filename} (the ${row.key} source pinned in sources.lock); ${again}`);
      continue;
    }
    // The name alone proves nothing: the bytes inside the tar must be the ones sources.lock pins.
    const got = sha256(execFileSync("tar", ["-xOf", tar, member], { maxBuffer: 1024 * 1024 * 1024 }));
    if (got !== String(row.sha256).toLowerCase()) problems.push(`${row.filename} inside ${name}.tar has SHA-256 ${got}, but sources.lock pins ${row.sha256}; ${again}`);
  }
  const prefix = `${name}/scripts/ffmpeg-build/`;
  const inTar = entries.filter((e) => e.indexOf(prefix) === 0 && !e.endsWith("/")).map((e) => e.substring(prefix.length)).filter((e) => path.posix.basename(e) !== ".DS_Store").sort();
  const inRepo = filesUnder(recipeDir);
  for (const f of inRepo) {
    if (inTar.indexOf(f) < 0) {
      problems.push(`${name}.tar has no scripts/ffmpeg-build/${f}, which the repo has; ${again}`);
      continue;
    }
    const tarBytes = execFileSync("tar", ["-xOf", tar, prefix + f], { maxBuffer: 64 * 1024 * 1024 });
    if (!tarBytes.equals(fs.readFileSync(path.join(recipeDir, f)))) problems.push(`${name}.tar's scripts/ffmpeg-build/${f} differs from the repo's; ${again}`);
  }
  for (const f of inTar) if (inRepo.indexOf(f) < 0) problems.push(`${name}.tar has scripts/ffmpeg-build/${f}, which the repo no longer has; ${again}`);
  return problems;
}

/**
 * A Mac binary must pass codesign's notarized requirement. `codesign --verify --strict` alone accepts the
 * ad-hoc signature build.sh puts on FFmpeg before sign-mac runs.
 */
export function notarizedProblem(file, run = spawnSync) {
  if (!fs.existsSync(file)) return `${file} is missing`;
  const r = run("codesign", ["--verify", "--strict", "--test-requirement==notarized", file], { encoding: "utf8" });
  if (r.status === 0) return null;
  const said = `${r.stderr || ""}${r.stdout || ""}`.trim().split(/\r?\n/).pop() || `codesign exited ${r.status}`;
  return `${file} isn't notarized (${said})`;
}

/**
 * vfr-addmeta must be built from the native/addmeta.swift in the repo. The build puts that file's SHA-256 in the
 * binary and `vfr-addmeta --source-hash` prints it. A helper built from an older source, or before the option existed,
 * prints something else (or only its usage line) and is refused.
 */
export function addmetaSourceProblem(binary, sourceFile, run = spawnSync) {
  const hint = "run npm run build:addmeta";
  if (!fs.existsSync(sourceFile)) return `${sourceFile} is missing`;
  const want = crypto.createHash("sha256").update(fs.readFileSync(sourceFile)).digest("hex");
  const r = run(binary, ["--source-hash"], { encoding: "utf8" });
  if (r.error || r.status !== 0) return `${binary} doesn't report which source it was built from, so it is older than native/addmeta.swift; ${hint}`;
  const got = String(r.stdout || "").trim();
  if (got !== want) return `${binary} was built from a different native/addmeta.swift (it says ${got || "nothing"}, the file in the repo is ${want}); ${hint}`;
  return null;
}

/** Puts `staged` where `final` is. The old folder is moved aside first and put back if the move fails. */
export function replaceFolder(staged, final) {
  const old = `${final}.old-${process.pid}`;
  const hadOld = fs.existsSync(final);
  if (hadOld) fs.renameSync(final, old);
  try {
    fs.renameSync(staged, final);
  } catch (e) {
    if (hadOld) fs.renameSync(old, final);
    throw e;
  }
  if (hadOld) fs.rmSync(old, { recursive: true, force: true });
}

/** The mingw-w64 version a build recorded in toolchain.txt ("mingw-w64: 14.0.0"), or null when there is none. */
export function recordedMingwVersion(toolchainText) {
  const m = /^mingw-w64:\s*(\d+\.\d+\.\d+)\s*$/m.exec(String(toolchainText || ""));
  return m ? m[1] : null;
}

/**
 * The notice-only licence entries to bundle for a target. For the Windows build the version recorded at build time
 * must be one the committed notice files are for; otherwise the notice would name a toolchain that didn't build the
 * binary. Returns { entries } or { error }.
 */
export function noticesFor(notices, target, toolchainText) {
  const mine = notices.filter((n) => n.targets.includes(target));
  if (mine.length === 0) return { entries: [] };
  const recorded = recordedMingwVersion(toolchainText);
  if (!recorded) return { error: `toolchain.txt has no "mingw-w64: <version>" line; rebuild with scripts/ffmpeg-build/build.sh ${target}` };
  const matching = mine.filter((n) => n.version === recorded);
  if (matching.length !== mine.length) {
    return { error: `the ${target} build was made with mingw-w64 ${recorded}, but scripts/ffmpeg-build/notices holds the notice files for ${[...new Set(mine.map((n) => n.version))].join(", ")} only; add the ${recorded} notice files (see notices/README.md) before bundling` };
  }
  return { entries: matching };
}

/** The files FFmpeg's folder for one target holds: the binary, the licence (per mode), the notice, and what an own build adds. */
function targetFiles(prefix, binary, mode) {
  return [`${prefix}/${binary}`, `${prefix}/${licenceFileFor(mode)}`, `${prefix}/FFMPEG-NOTICE.txt`, `${prefix}/SOURCES.txt`, `${prefix}/build-info.txt`];
}

/**
 * Everything under a staged panel's bin/ that is allowed, per platform: the binary, the licence text (COPYING.LGPLv2.1 in
 * hardware mode, COPYING.GPLv3 in software mode), FFMPEG-NOTICE.txt,
 * SOURCES.txt, build-info.txt and licences/* of each target (arm64 and x64 on the Mac, one on Windows), vfr-addmeta on
 * the Mac, and bin/README.md. Returns { files, licenceDirs }: licences/ holds files and nothing deeper.
 */
export function allowedBinFiles(platform, mode = "hardware") {
  const files = ["bin/README.md"];
  const licenceDirs = [];
  if (platform === "mac") {
    files.push("bin/mac/vfr-addmeta");
    for (const arch of ["arm64", "x64"]) {
      files.push(...targetFiles(`bin/mac/${arch}`, "ffmpeg", mode));
      licenceDirs.push(`bin/mac/${arch}/licences/`);
    }
  } else {
    files.push(...targetFiles("bin/win", "ffmpeg.exe", mode));
    licenceDirs.push("bin/win/licences/");
  }
  return { files, licenceDirs };
}

/** Every file and symlink under a folder, as relative paths with forward slashes. Nothing is left out, .DS_Store included. */
function everyFileUnder(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...everyFileUnder(full, base));
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

/**
 * The staged bin/ folder (after the other platform's folder is removed) may hold only what allowedBinFiles lists.
 * Anything else, such as a leftover from an earlier bundle or a stray .DS_Store, would be signed into the package.
 */
export function stagedBinProblems(stage, platform, mode = "hardware") {
  const bin = path.join(stage, "bin");
  if (!fs.existsSync(bin)) return [];
  const { files, licenceDirs } = allowedBinFiles(platform, mode);
  const problems = [];
  for (const f of everyFileUnder(stage).filter((x) => x.startsWith("bin/"))) {
    if (files.includes(f)) continue;
    const inLicences = licenceDirs.find((d) => f.startsWith(d) && f.indexOf("/", d.length) < 0);
    if (inLicences && mode !== "software" && /^(x264|x265)-/.test(f.substring(inLicences.length))) {
      problems.push(`the ${platform} package would hold ${f}, the licence of an x264 or x265 build the panel no longer ships (delete it from dist/cep/bin and bundle again)`);
      continue;
    }
    if (inLicences) continue;
    problems.push(`the ${platform} package would hold ${f}, which is not on the list of files that belong in bin/ (a leftover from an earlier bundle? delete it from dist/cep/bin and bundle again)`);
  }
  return problems;
}

/**
 * The release's folder and package names, from package.json's version in the form people see (0.70.0 gives
 * release/0.70 and VFR-Fixer-0.70-mac.zxp), so the files, the tag (v0.70) and the panel all say the same version.
 */
export function releaseNames(pkgVersion) {
  const shown = shownVersion(pkgVersion);
  return { shown, folder: shown, tag: `v${shown}`, zxp: (platform) => `VFR-Fixer-${shown}-${platform}.zxp` };
}

/**
 * What is wrong with a package's CSXS/manifest.xml against package.json's version: the bundle version and every
 * extension's version must be the shown form, and none may be older than package.json's version as numbers.
 */
export function manifestVersionProblems(manifestXml, pkgVersion) {
  const shown = shownVersion(pkgVersion);
  const problems = [];
  const bundle = /ExtensionBundleVersion="([^"]*)"/.exec(manifestXml);
  if (!bundle) problems.push("CSXS/manifest.xml has no ExtensionBundleVersion");
  else if (bundle[1] !== shown) problems.push(`CSXS/manifest.xml's ExtensionBundleVersion is ${bundle[1]}, not ${shown}`);
  const exts = [...manifestXml.matchAll(/<Extension\s+Id="([^"]*)"\s+Version="([^"]*)"/g)];
  if (exts.length === 0) problems.push("CSXS/manifest.xml names no extension with a version");
  for (const [, id, v] of exts) if (v !== shown) problems.push(`CSXS/manifest.xml gives ${id} version ${v}, not ${shown}`);
  return problems;
}

/**
 * Where an absolute build path shows up in a packed bin/ folder: the build root (as given and resolved), or anything under
 * /Volumes/ or /Users/, in any file (binaries and text alike, read as bytes). Each problem names the file and what it holds.
 * Only bin/ is looked at: third-party files elsewhere carry their own authors' paths, and the panel has sample paths.
 */
export function bundledPathProblems(stage, buildRoot = null) {
  const binDir = path.join(stage, "bin");
  if (!fs.existsSync(binDir)) return [];
  const needles = ["/Volumes/", "/Users/"];
  if (buildRoot) {
    needles.push(buildRoot);
    try { const real = fs.realpathSync(buildRoot); if (real !== buildRoot) needles.push(real); } catch { /* not on this machine */ }
  }
  const problems = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile()) continue;
      const bytes = fs.readFileSync(full);
      const found = needles.filter((n) => bytes.includes(Buffer.from(n, "utf8")));
      if (found.length) problems.push(`${path.relative(stage, full).split(path.sep).join("/")} holds a build path (${found.join(", ")}); it must not ship. Rebuild FFmpeg with scripts/ffmpeg-build/build.sh, which keeps build paths out`);
    }
  };
  walk(binDir);
  return problems;
}

/** The identity line format the signing settings take. */
export const SIGN_IDENTITY_EXAMPLE = "Developer ID Application: Your Name (TEAMID)";

/**
 * The Developer ID identity used to sign and to check signatures: VFR_SIGN_IDENTITY, or when it isn't set the first line of
 * scripts/signing.local (untracked) that isn't blank or a # comment. The team ID is the ten characters in the closing
 * parentheses. Returns { identity, team } or { problem } in plain words.
 */
export function signingIdentity(repo, env = process.env) {
  let identity = (env.VFR_SIGN_IDENTITY || "").trim();
  const file = path.join(repo, "scripts", "signing.local");
  if (!identity && fs.existsSync(file)) {
    identity = (fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("#")) || "");
  }
  if (!identity) return { problem: `there is no signing identity; set VFR_SIGN_IDENTITY to "${SIGN_IDENTITY_EXAMPLE}", or put that line in scripts/signing.local` };
  const m = /\(([A-Z0-9]{10})\)$/.exec(identity);
  if (!m) return { problem: `the signing identity "${identity}" doesn't end in a team ID in parentheses, as in "${SIGN_IDENTITY_EXAMPLE}"` };
  return { identity, team: m[1] };
}
