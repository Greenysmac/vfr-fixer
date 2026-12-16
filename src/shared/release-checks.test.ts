/** The release checks package-release.mjs runs before it builds or signs anything. */
import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { addmetaSourceProblem, macOnlyProblem, versionProblems, sourceTarProblems, notarizedProblem, buildInfoProblems, configurationProblems, configurationLineProblems, configureFlags, encoderListProblems, encoderNames, encodersProblems, recipeFiles, replaceFolder, stagedBinProblems, TARGETS, REQUIRED_FFMPEG, repoEncoderMode, licenceFileFor, allowedBinFiles, bundledPathProblems, signingIdentity } from "../../scripts/release-checks.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-release-checks-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const hashOf = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
// Each archive in the test tars holds its own file name as content.
const LOCK = `# comment\nffmpeg 9.1 ${hashOf("ffmpeg-9.1.tar.xz")} ffmpeg-9.1.tar.xz https://x GPL mac,win\ndav1d 1.5.5 ${hashOf("dav1d-1.5.5.tar.xz")} dav1d-1.5.5.tar.xz https://y GPL mac,win\n`;

/** An out/ folder: version.txt per target, and a corresponding-source tar built from `recipe` the way build.sh does. */
function buildOut(name: string, o: { versions?: Record<string, string>; tarVersion?: string; recipe: Record<string, string>; archives?: string[]; contents?: Record<string, string> }) {
  const own = path.join(tmp, name, "out");
  for (const t of TARGETS) {
    fs.mkdirSync(path.join(own, t), { recursive: true });
    fs.writeFileSync(path.join(own, t, "version.txt"), `ffmpeg version ${(o.versions && o.versions[t]) || "9.1"} Copyright (c) 2000-2026 the FFmpeg developers\n`);
  }
  const v = o.tarVersion || "9.1";
  const top = `ffmpeg-corresponding-source-${v}`;
  const stage = path.join(tmp, name, "stage", top);
  fs.mkdirSync(path.join(stage, "build", "ffmpeg", "sources"), { recursive: true });
  for (const a of o.archives || ["ffmpeg-9.1.tar.xz", "dav1d-1.5.5.tar.xz"]) fs.writeFileSync(path.join(stage, "build", "ffmpeg", "sources", a), (o.contents && o.contents[a]) || a);
  for (const [f, text] of Object.entries(o.recipe)) {
    fs.mkdirSync(path.dirname(path.join(stage, "scripts", "ffmpeg-build", f)), { recursive: true });
    fs.writeFileSync(path.join(stage, "scripts", "ffmpeg-build", f), text);
  }
  execFileSync("tar", ["-cf", path.join(own, `ffmpeg-corresponding-source-${v}.tar`), "-C", path.dirname(stage), top], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return own;
}
function recipeDir(name: string, files: Record<string, string>) {
  const dir = path.join(tmp, name, "recipe");
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}
const RECIPE = { "build.sh": "#!/bin/sh\n", "sources.lock": LOCK, "README.md": "how\n", "notices/README.md": "notices\n" };

describe("the release is made on a Mac only", () => {
  it("refuses anywhere else", () => {
    expect(macOnlyProblem("darwin")).toBeNull();
    expect(macOnlyProblem("win32")).toMatch(/only be made on a Mac/);
    expect(macOnlyProblem("linux")).toMatch(/only be made on a Mac/);
  });
});

describe("bundled FFmpeg builds match the pinned version", () => {
  it("passes when every version.txt names 9.1", () => {
    expect(versionProblems(buildOut("v-ok", { recipe: RECIPE }), "9.1")).toEqual([]);
  });
  it("names a target still on an older build", () => {
    const own = buildOut("v-old", { recipe: RECIPE, versions: { "win-x64": "9.0" } });
    expect(versionProblems(own, "9.1")).toEqual(["the win-x64 FFmpeg build is version 9.0, but sources.lock pins 9.1; rebuild it with scripts/ffmpeg-build/build.sh win-x64"]);
  });
  it("does not take 9.1.1 for 9.1", () => {
    expect(versionProblems(buildOut("v-patch", { recipe: RECIPE, versions: { "mac-arm64": "9.1.1" } }), "9.1")).toHaveLength(1);
  });
});

describe("the corresponding-source tar", () => {
  it("passes when it is for the pinned version and its recipe matches the repo byte for byte", () => {
    expect(sourceTarProblems(buildOut("t-ok", { recipe: RECIPE }), "9.1", recipeDir("t-ok", RECIPE), LOCK)).toEqual([]);
  });
  it("refuses a tar for another version", () => {
    const own = buildOut("t-ver", { recipe: RECIPE, tarVersion: "9.0" });
    expect(sourceTarProblems(own, "9.1", recipeDir("t-ver", RECIPE), LOCK)[0]).toMatch(/ffmpeg-corresponding-source-9.1.tar is missing/);
  });
  it("refuses a recipe that changed since the tar was made, and names the command to make it again", () => {
    const own = buildOut("t-stale", { recipe: RECIPE });
    const dir = recipeDir("t-stale", { ...RECIPE, "sources.lock": LOCK + "# new pin note\n", "notices/extra-COPYING": "new" });
    expect(sourceTarProblems(own, "9.1", dir, LOCK)).toEqual([
      "ffmpeg-corresponding-source-9.1.tar has no scripts/ffmpeg-build/notices/extra-COPYING, which the repo has; run scripts/ffmpeg-build/build.sh sources to make it again",
      "ffmpeg-corresponding-source-9.1.tar's scripts/ffmpeg-build/sources.lock differs from the repo's; run scripts/ffmpeg-build/build.sh sources to make it again",
    ]);
  });
  it("refuses a tar with a recipe file the repo dropped", () => {
    const { "notices/README.md": _gone, ...rest } = RECIPE;
    const own = buildOut("t-extra", { recipe: RECIPE });
    expect(sourceTarProblems(own, "9.1", recipeDir("t-extra", rest), LOCK)).toEqual([
      "ffmpeg-corresponding-source-9.1.tar has scripts/ffmpeg-build/notices/README.md, which the repo no longer has; run scripts/ffmpeg-build/build.sh sources to make it again",
    ]);
  });
  it("refuses an archive whose bytes are not the ones sources.lock pins", () => {
    const own = buildOut("t-hash", { recipe: RECIPE, contents: { "dav1d-1.5.5.tar.xz": "swapped" } });
    const problems = sourceTarProblems(own, "9.1", recipeDir("t-hash", RECIPE), LOCK);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^dav1d-1\.5\.5\.tar\.xz inside ffmpeg-corresponding-source-9\.1\.tar has SHA-256 [0-9a-f]{64}, but sources\.lock pins /);
  });
  it("refuses a tar without a pinned source archive", () => {
    const own = buildOut("t-arch", { recipe: RECIPE, archives: ["ffmpeg-9.1.tar.xz"] });
    expect(sourceTarProblems(own, "9.1", recipeDir("t-arch", RECIPE), LOCK)).toEqual([
      "ffmpeg-corresponding-source-9.1.tar has no dav1d-1.5.5.tar.xz (the dav1d source pinned in sources.lock); run scripts/ffmpeg-build/build.sh sources to make it again",
    ]);
  });
});

describe("Mac binaries must be notarized", () => {
  it("asks codesign for the notarized requirement", () => {
    const calls: string[][] = [];
    const file = path.join(tmp, "bin-fake");
    fs.writeFileSync(file, "x");
    expect(notarizedProblem(file, (cmd, args) => { calls.push([cmd, ...args]); return { status: 0 }; })).toBeNull();
    expect(calls).toEqual([["codesign", "--verify", "--strict", "--test-requirement==notarized", file]]);
    expect(notarizedProblem(file, () => ({ status: 3, stderr: "test-requirement: code failed to satisfy specified code requirement(s)\n" })))
      .toBe(`${file} isn't notarized (test-requirement: code failed to satisfy specified code requirement(s))`);
  });
  it.skipIf(process.platform !== "darwin")("refuses an ad-hoc signed binary that codesign --verify --strict accepts", () => {
    const file = path.join(tmp, "adhoc");
    fs.copyFileSync("/bin/echo", file);
    execFileSync("codesign", ["--force", "--sign", "-", file], { stdio: "ignore" });
    execFileSync("codesign", ["--verify", "--strict", file]); // the old check: passes
    expect(notarizedProblem(file)).toMatch(/isn't notarized/);
  });
});

const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
/** What build.sh writes to out/<target>/build-info.txt for a recipe. */
const binaryText = (t: string) => `ffmpeg binary for ${t}`;
const binaryName = (t: string) => (t === "win-x64" ? "ffmpeg.exe" : "ffmpeg");
const infoFor = (t: string, recipe: Record<string, string>, binary: string = binaryText(t)) =>
  `# Written by build.sh ${t}\ntarget: ${t}\nbinary: ${sha(binary)}\n` + Object.keys(recipe).filter((f) => !f.endsWith(".md") && f.indexOf("notices/") !== 0).sort().map((f) => `${sha(recipe[f])}  ${f}`).join("\n") + "\n";
function withInfo(name: string, builtFrom: Record<string, string>, tarRecipe: Record<string, string> = RECIPE) {
  const own = buildOut(name, { recipe: tarRecipe });
  for (const t of TARGETS) {
    fs.writeFileSync(path.join(own, t, binaryName(t)), binaryText(t));
    fs.writeFileSync(path.join(own, t, "build-info.txt"), infoFor(t, builtFrom));
  }
  return own;
}

describe("the binaries match the pinned sources and the current recipe", () => {
  it("the recipe is every file except README files and notices", () => {
    expect(recipeFiles(recipeDir("b-files", RECIPE))).toEqual(["build.sh", "sources.lock"]);
  });
  it("passes when every build-info.txt matches the repo and the tar", () => {
    expect(buildInfoProblems(withInfo("b-ok", RECIPE), "9.1", recipeDir("b-ok", RECIPE))).toEqual([]);
  });
  it("refuses a binary built before sources.lock changed, naming build.sh <target> for each", () => {
    const newer = { ...RECIPE, "sources.lock": LOCK + "dav1d 1.5.6 ghi dav1d-1.5.6.tar.xz https://y GPL mac,win\n" };
    const own = withInfo("b-lock", RECIPE, newer); // tar and repo are new, binaries are old
    const problems = buildInfoProblems(own, "9.1", recipeDir("b-lock", newer));
    expect(problems).toHaveLength(TARGETS.length);
    for (const t of TARGETS) {
      expect(problems).toContain(`the ${t} FFmpeg binary was built from a different scripts/ffmpeg-build/sources.lock than the repo has now; rebuild it with scripts/ffmpeg-build/build.sh ${t}`);
    }
  });
  it("refuses a binary built from a different build.sh than the one in the source tar", () => {
    const newer = { ...RECIPE, "build.sh": "#!/bin/sh\necho new\n" };
    // The binaries match the repo, but the tar still holds the old build.sh.
    const own = withInfo("b-tar", newer, RECIPE);
    const problems = buildInfoProblems(own, "9.1", recipeDir("b-tar", newer));
    expect(problems[0]).toBe("the mac-arm64 FFmpeg binary was built from a scripts/ffmpeg-build/build.sh that isn't the one in ffmpeg-corresponding-source-9.1.tar; rebuild it with scripts/ffmpeg-build/build.sh mac-arm64");
  });
  it("refuses a binary that isn't the one build-info.txt was written for (a failed build left a new one beside old files)", () => {
    const own = withInfo("b-bin", RECIPE);
    fs.writeFileSync(path.join(own, "mac-arm64", "ffmpeg"), "a newer binary from a build that failed its smoke test");
    const problems = buildInfoProblems(own, "9.1", recipeDir("b-bin", RECIPE));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/mac-arm64 FFmpeg binary isn't the one its build-info.txt was written for.*sign-mac mac-arm64/);
  });
  it("refuses a build-info.txt with no binary hash, and a binary that is missing", () => {
    const own = withInfo("b-nohash", RECIPE);
    fs.writeFileSync(path.join(own, "win-x64", "build-info.txt"), infoFor("win-x64", RECIPE).replace(/^binary:.*\n/m, ""));
    fs.rmSync(path.join(own, "mac-x64", "ffmpeg"));
    const problems = buildInfoProblems(own, "9.1", recipeDir("b-nohash", RECIPE));
    expect(problems.some((p) => /win-x64 FFmpeg build-info.txt has no hash of the binary/.test(p))).toBe(true);
    expect(problems.some((p) => /mac-x64\/ffmpeg is missing/.test(p))).toBe(true);
  });
  it("accepts a signed binary once build-info.txt records the signed file's hash", () => {
    const own = withInfo("b-signed", RECIPE);
    fs.writeFileSync(path.join(own, "mac-arm64", "ffmpeg"), "signed bytes");
    fs.writeFileSync(path.join(own, "mac-arm64", "build-info.txt"), infoFor("mac-arm64", RECIPE, "signed bytes"));
    expect(buildInfoProblems(own, "9.1", recipeDir("b-signed", RECIPE))).toEqual([]);
  });
  it("refuses a target with no build-info.txt, or one for another target, or with a file the repo dropped", () => {
    const own = withInfo("b-miss", RECIPE);
    fs.rmSync(path.join(own, "win-x64", "build-info.txt"));
    fs.writeFileSync(path.join(own, "mac-x64", "build-info.txt"), infoFor("mac-arm64", RECIPE));
    fs.writeFileSync(path.join(own, "mac-arm64", "build-info.txt"), infoFor("mac-arm64", { ...RECIPE, "patches/a.patch": "p" }));
    const problems = buildInfoProblems(own, "9.1", recipeDir("b-miss", RECIPE));
    expect(problems.some((p) => /win-x64\/build-info.txt is missing.*build.sh win-x64$/.test(p))).toBe(true);
    expect(problems.some((p) => /mac-x64\/build-info.txt says it is for mac-arm64, not mac-x64; rebuild it with scripts\/ffmpeg-build\/build.sh mac-x64/.test(p))).toBe(true);
    expect(problems.some((p) => p.indexOf("lists patches/a.patch") >= 0 && p.indexOf("build.sh mac-arm64") >= 0)).toBe(true);
  });
});

describe("the FFmpeg configuration has every component build.sh uses (hardware mode)", () => {
  // The build.sh here is the GPL recipe of software mode; the hardware build's recipe is the same without the GPL flags.
  const GPL_BUILD_SH = fs.readFileSync(path.resolve(__dirname, "../../scripts/ffmpeg-build/build.sh"), "utf8");
  const BUILD_SH = GPL_BUILD_SH.replace("--enable-gpl --enable-version3 ", "").replace("--enable-libx264 --enable-libx265 ", "");
  const CONFIG: Record<string, string> = {
    "mac-arm64": "--enable-static --disable-shared --disable-autodetect --enable-libdav1d --enable-videotoolbox --enable-audiotoolbox",
    "mac-x64": "--enable-static --disable-shared --disable-autodetect --enable-libdav1d --enable-videotoolbox --enable-audiotoolbox --enable-cross-compile",
    "win-x64": "--enable-static --disable-shared --disable-autodetect --enable-libdav1d --enable-ffnvcodec --enable-nvenc --enable-amf --enable-libvpl --enable-d3d11va --enable-mediafoundation --enable-cross-compile",
  };
  function withConfig(name: string, config: Record<string, string>) {
    const own = path.join(tmp, name, "out");
    for (const t of TARGETS) {
      fs.mkdirSync(path.join(own, t), { recursive: true });
      fs.writeFileSync(path.join(own, t, "version.txt"), `ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers\nbuilt with clang\nconfiguration: ${config[t]}\n`);
    }
    return own;
  }
  it("reads the flags per target from build.sh", () => {
    expect(configureFlags(BUILD_SH, "mac-arm64")).toEqual(expect.arrayContaining(["--enable-libdav1d", "--enable-videotoolbox", "--enable-audiotoolbox"]));
    expect(configureFlags(BUILD_SH, "mac-arm64")).not.toContain("--enable-libvpl");
    expect(configureFlags(BUILD_SH, "win-x64")).toEqual(expect.arrayContaining(["--enable-libdav1d", "--enable-libvpl", "--enable-nvenc", "--enable-amf"]));
    expect(configureFlags(BUILD_SH, "win-x64")).not.toContain("--enable-videotoolbox");
  });
  it("the hardware recipe configures every target as LGPL, with no x264 or x265", () => {
    expect(BUILD_SH).not.toBe(GPL_BUILD_SH);
    for (const t of TARGETS) {
      const flags = configureFlags(BUILD_SH, t)!;
      for (const f of ["--enable-gpl", "--enable-version3", "--enable-nonfree", "--enable-libx264", "--enable-libx265"]) expect(flags, `${t} ${f}`).not.toContain(f);
    }
  });
  it("passes when the configuration line has them all", () => {
    expect(configurationProblems(withConfig("c-ok", CONFIG), BUILD_SH)).toEqual([]);
  });
  it("refuses a binary without libdav1d (an older build), and names the rebuild", () => {
    const old = { ...CONFIG, "mac-x64": CONFIG["mac-x64"].replace("--enable-libdav1d ", "") };
    expect(configurationProblems(withConfig("c-old", old), BUILD_SH)).toEqual([
      "the mac-x64 FFmpeg binary is built without --enable-libdav1d, which build.sh turns on; rebuild it with scripts/ffmpeg-build/build.sh mac-x64",
    ]);
  });
  it("refuses a Windows binary missing a hardware flag", () => {
    const old = { ...CONFIG, "win-x64": CONFIG["win-x64"].replace("--enable-libvpl ", "") };
    expect(configurationProblems(withConfig("c-win", old), BUILD_SH)[0]).toContain("win-x64 FFmpeg binary is built without --enable-libvpl");
  });
  it("refuses a binary configured with --enable-gpl, --enable-libx264 or --enable-libx265", () => {
    for (const flag of ["--enable-gpl", "--enable-libx264", "--enable-libx265"]) {
      const bad = { ...CONFIG, "mac-arm64": `${CONFIG["mac-arm64"]} ${flag}` };
      const p = configurationProblems(withConfig(`c-bad${flag}`, bad), BUILD_SH);
      expect(p.some((x) => x.startsWith(`the mac-arm64 FFmpeg binary is configured with ${flag};`) && x.endsWith("build.sh mac-arm64")), flag).toBe(true);
    }
  });
  it("refuses a GPL or LGPL v3 licence and expects LGPL v2.1 or later", () => {
    expect(configurationLineProblems(`configuration: ${CONFIG["win-x64"]}`, "win-x64")).toEqual([]);
    expect(configurationLineProblems("configuration: --enable-gpl --enable-version3 --enable-static", "win-x64")).toEqual([
      "the win-x64 FFmpeg binary is configured with --enable-gpl, --enable-version3; the bundled FFmpeg must be LGPL with no x264 or x265; rebuild it with scripts/ffmpeg-build/build.sh win-x64",
      "the win-x64 FFmpeg binary is under the GPL v3, not the LGPL v2.1 or later; rebuild it with scripts/ffmpeg-build/build.sh win-x64",
    ]);
    expect(configurationLineProblems("configuration: --enable-version3", "mac-x64").some((x) => x.includes("under the LGPL v3, not the LGPL v2.1 or later"))).toBe(true);
  });
  it("refuses a version.txt with no configuration line", () => {
    const own = withConfig("c-none", CONFIG);
    fs.writeFileSync(path.join(own, "mac-x64", "version.txt"), "ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers\n");
    expect(configurationProblems(own, BUILD_SH)).toEqual([expect.stringContaining("has no configuration line, so the mac-x64 FFmpeg licence can't be checked")]);
  });
  it("refuses a build.sh that turns a GPL flag back on", () => {
    const gplSh = BUILD_SH.replace("local args=(--enable-static", "local args=(--enable-gpl --enable-libx264 --enable-static");
    const p = configurationProblems(withConfig("c-gplsh", { ...CONFIG, "mac-arm64": `${CONFIG["mac-arm64"]} --enable-gpl --enable-libx264` }), gplSh);
    expect(p).toContain("scripts/ffmpeg-build/build.sh configures the mac-arm64 FFmpeg with --enable-gpl, --enable-libx264; the bundled FFmpeg must be LGPL with no x264 or x265");
  });
  it("does not take --enable-libx2641 for --enable-libx264", () => {
    expect(configurationLineProblems(`configuration: ${CONFIG["mac-arm64"]} --enable-libx2641`, "mac-arm64")).toEqual([]);
  });
  it("says so when build.sh can't be read", () => {
    expect(configurationProblems(withConfig("c-bad", CONFIG), "nothing here")[0]).toContain("can't read the mac-arm64 configure flags");
  });
});

describe("the FFmpeg encoder list has no libx264 or libx265", () => {
  const RUN = ` V..... = Video\n A..... = Audio\n ------\n V....D prores_ks            Apple ProRes (iCodec Pro) (codec prores)\n V....D hevc_videotoolbox    VideoToolbox H.265 Encoder (codec hevc)\n A....D aac                  AAC (Advanced Audio Coding)\n`;
  const LISTED = "# Encoders configure turned on, read from config_components.h (cross-compiled; not run on this machine).\nprores_ks\nh264_nvenc\nhevc_amf\n";
  it("reads names from `ffmpeg -encoders` and from build.sh's one-per-line list", () => {
    expect(encoderNames(RUN)).toEqual(["prores_ks", "hevc_videotoolbox", "aac"]);
    expect(encoderNames(LISTED)).toEqual(["prores_ks", "h264_nvenc", "hevc_amf"]);
  });
  it("passes a list with prores_ks and no x264 or x265", () => {
    expect(encoderListProblems(RUN, "mac-arm64")).toEqual([]);
    expect(encoderListProblems(LISTED, "win-x64")).toEqual([]);
  });
  it("refuses a binary whose -encoders list has libx264 or libx265", () => {
    const withX = RUN + " V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC (codec h264)\n V....D libx265              libx265 H.265 / HEVC (codec hevc)\n";
    expect(encoderListProblems(withX, "mac-x64")).toEqual([
      "the mac-x64 FFmpeg binary has the libx264 and libx265 encoders; the bundled FFmpeg must have no x264 or x265; rebuild it with scripts/ffmpeg-build/build.sh mac-x64",
    ]);
    expect(encoderListProblems(LISTED + "libx265\n", "win-x64")[0]).toContain("has the libx265 encoder;");
  });
  it("refuses a list without prores_ks, and an empty one", () => {
    expect(encoderListProblems(" ------\n V....D hevc_videotoolbox x\n", "mac-arm64")[0]).toContain("has no prores_ks encoder");
    expect(encoderListProblems("", "mac-arm64")[0]).toContain("encoder list is empty or unreadable");
  });
  it("needs encoders.txt for every target", () => {
    const own = path.join(tmp, "enc", "out");
    for (const t of TARGETS) fs.mkdirSync(path.join(own, t), { recursive: true });
    fs.writeFileSync(path.join(own, "mac-arm64", "encoders.txt"), RUN);
    fs.writeFileSync(path.join(own, "mac-x64", "encoders.txt"), RUN + " V....D libx264 x\n");
    const p = encodersProblems(own);
    expect(p).toHaveLength(2);
    expect(p[0]).toContain("mac-x64 FFmpeg binary has the libx264 encoder");
    expect(p[1]).toMatch(/win-x64\/encoders.txt is missing, so the win-x64 FFmpeg encoders can't be checked for libx264 and libx265/);
  });
});

describe.skipIf(process.platform === "win32")("build.sh's recipe functions agree with release-checks", () => {
  const SCRIPT = path.resolve(__dirname, "../../scripts/ffmpeg-build/build.sh");
  /** Runs `body` in bash with the recipe functions (recipe_*, reset_stale_stamps) taken from build.sh and SCRIPT_DIR set. */
  const bash = (scriptDir: string, work: string, body: string) =>
    execFileSync("bash", ["-c", `SCRIPT_DIR="$1"; WORK="$2"; TARGET=t; log() { printf '%s\\n' "$*"; }\n` +
      `sha256_of() { shasum -a 256 "$1" | awk '{ print $1 }'; }\n` +
      `eval "$(sed -n '/^recipe_files() {/,/^recipe_digest()/p;/^reset_stale_stamps() {/,/^}/p' "$3")"\n${body}`, "bash", scriptDir, work, SCRIPT], { encoding: "utf8" });

  it("lists the same files with the same hashes as release-checks reads", () => {
    const dir = path.resolve(__dirname, "../../scripts/ffmpeg-build");
    const info = parseBuildInfoText(bash(dir, tmp, "recipe_lines"));
    expect(Array.from(info.keys()).sort()).toEqual(recipeFiles(dir));
    info.forEach((hash, f) => expect(hash).toBe(sha(fs.readFileSync(path.join(dir, f), "utf8"))));
  });
  it("drops finished-library stamps when the recipe changed, and keeps them when it didn't", () => {
    const dir = path.join(tmp, "stamps-recipe");
    const work = path.join(tmp, "stamps-work");
    fs.mkdirSync(path.join(work, "stamps"), { recursive: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "build.sh"), "one\n");
    fs.writeFileSync(path.join(dir, "sources.lock"), "lock\n");
    const stamp = path.join(work, "stamps", "dav1d-abcdef123456");
    fs.writeFileSync(stamp, "");
    bash(dir, work, "reset_stale_stamps"); // first sight of the recipe with stamps and no digest: unknown, so dropped
    expect(fs.existsSync(stamp)).toBe(false);
    fs.writeFileSync(stamp, "");
    bash(dir, work, "reset_stale_stamps");
    expect(fs.existsSync(stamp)).toBe(true);
    fs.writeFileSync(path.join(dir, "build.sh"), "two\n");
    expect(bash(dir, work, "reset_stale_stamps")).toContain("building every library again");
    expect(fs.existsSync(stamp)).toBe(false);
  });
});

function parseBuildInfoText(text: string) {
  return new Map<string, string>(text.split("\n").filter(Boolean).map((l) => { const m = /^([0-9a-f]{64})  (.+)$/.exec(l)!; return [m[2], m[1]] as [string, string]; }));
}

describe("no command makes a .zxp that holds the .debug file", () => {
  const root = path.resolve(__dirname, "../..");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  it("zxp is the release path, and no script turns on the plugin's package mode", () => {
    if (pkg.scripts.zxp !== undefined) expect(pkg.scripts.zxp).toBe("npm run release:package");
    for (const [name, cmd] of Object.entries(pkg.scripts as Record<string, string>)) expect(cmd, name).not.toMatch(/ZXP_PACKAGE/);
  });
  it("vite.config.ts refuses ZXP_PACKAGE", () => {
    const text = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
    expect(text).toMatch(/if \(isPackage\) throw new Error\(/);
  });
});

describe("replacing a release folder", () => {
  it("puts the staged folder in place of the old one", () => {
    const base = path.join(tmp, "rep-ok"); fs.mkdirSync(path.join(base, "new"), { recursive: true }); fs.mkdirSync(path.join(base, "old"));
    fs.writeFileSync(path.join(base, "new", "a"), "new"); fs.writeFileSync(path.join(base, "old", "b"), "old");
    replaceFolder(path.join(base, "new"), path.join(base, "old"));
    expect(fs.readdirSync(path.join(base, "old"))).toEqual(["a"]);
    expect(fs.existsSync(path.join(base, "new"))).toBe(false);
    expect(fs.readdirSync(base).sort()).toEqual(["old"]);
  });
  it("keeps the old folder when the staged one can't be moved in", () => {
    const base = path.join(tmp, "rep-bad"); fs.mkdirSync(path.join(base, "old"), { recursive: true });
    fs.writeFileSync(path.join(base, "old", "b"), "old");
    expect(() => replaceFolder(path.join(base, "missing"), path.join(base, "old"))).toThrow();
    expect(fs.readFileSync(path.join(base, "old", "b"), "utf8")).toBe("old");
  });
});

describe("the staged bin/ folder", () => {
  const put = (root: string, files: string[]) => {
    for (const f of files) {
      const full = path.join(root, f);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, "x");
    }
  };
  const arch = (a: string) => ["ffmpeg", "COPYING.LGPLv2.1", "FFMPEG-NOTICE.txt", "SOURCES.txt", "build-info.txt", "licences/ffmpeg-COPYING.LGPLv2.1", "licences/dav1d-COPYING"].map((f) => `bin/mac/${a}/${f}`);
  const goodMac = ["bin/README.md", "bin/mac/vfr-addmeta", ...arch("arm64"), ...arch("x64"), "CSXS/manifest.xml"];
  const goodWin = ["bin/README.md", ...["ffmpeg.exe", "COPYING.LGPLv2.1", "FFMPEG-NOTICE.txt", "SOURCES.txt", "build-info.txt", "licences/libvpl-LICENSE"].map((f) => `bin/win/${f}`)];
  const stage = (name: string, files: string[]) => { const d = path.join(tmp, "staged-" + name); put(d, files); return d; };
  it("passes exactly the expected Mac files, and the expected Windows files", () => {
    expect(stagedBinProblems(stage("mac-ok", goodMac), "mac")).toEqual([]);
    expect(stagedBinProblems(stage("win-ok", goodWin), "win")).toEqual([]);
  });
  it("fails a leftover notice, a stray licence folder, a .DS_Store and a file in the wrong place", () => {
    const d = stage("mac-bad", [...goodMac, "bin/mac/arm64/old-notice.txt", "bin/mac/x64/licences/deeper/COPYING", "bin/mac/.DS_Store", "bin/mac/arm64/ffmpeg.exe", "bin/extra.bin"]);
    const p = stagedBinProblems(d, "mac");
    expect(p).toHaveLength(5);
    for (const f of ["bin/mac/arm64/old-notice.txt", "bin/mac/x64/licences/deeper/COPYING", "bin/mac/.DS_Store", "bin/mac/arm64/ffmpeg.exe", "bin/extra.bin"]) expect(p.some((x) => x.includes(f))).toBe(true);
  });
  it("fails the Mac helper in a Windows package and an architecture folder nobody builds", () => {
    const p = stagedBinProblems(stage("win-bad", [...goodWin, "bin/mac/vfr-addmeta", "bin/win/arm64/ffmpeg.exe"]), "win");
    expect(p).toHaveLength(2);
  });
  it("fails the GPL text and an x264 or x265 licence left from an older bundle", () => {
    const p = stagedBinProblems(stage("mac-gpl", [...goodMac, "bin/mac/arm64/COPYING.GPLv3", "bin/mac/x64/licences/x264-COPYING", "bin/mac/arm64/licences/x265-COPYING"]), "mac");
    expect(p).toHaveLength(3);
    expect(p.filter((x) => x.includes("x264 or x265 build the panel no longer ships"))).toHaveLength(2);
  });
  it("says what to do about it", () => {
    expect(stagedBinProblems(stage("one-bad", [...goodWin, "bin/win/stale.txt"]), "win")[0]).toContain("delete it from dist/cep/bin and bundle again");
  });
});

describe("vfr-addmeta must be built from the native/addmeta.swift in the repo", () => {
  const swift = path.join(tmp, "addmeta.swift");
  const bin = path.join(tmp, "vfr-addmeta-fake");
  fs.writeFileSync(swift, "// the current source\n");
  fs.writeFileSync(bin, "x");
  const want = hashOf("// the current source\n");
  it("passes when the helper reports the hash of the file in the repo", () => {
    const calls: string[][] = [];
    expect(addmetaSourceProblem(bin, swift, (cmd, args) => { calls.push([cmd, ...args]); return { status: 0, stdout: `${want}\n` }; })).toBeNull();
    expect(calls).toEqual([[bin, "--source-hash"]]);
  });
  it("refuses a helper built from an older source, naming npm run build:addmeta", () => {
    const p = addmetaSourceProblem(bin, swift, () => ({ status: 0, stdout: `${hashOf("// an older source\n")}\n` }));
    expect(p).toMatch(/was built from a different native\/addmeta\.swift/);
    expect(p).toContain("npm run build:addmeta");
  });
  it("refuses a helper from before the option existed (it prints usage and exits 2)", () => {
    const p = addmetaSourceProblem(bin, swift, () => ({ status: 2, stdout: "usage: vfr-addmeta <conformed> <source> <out>\n" }));
    expect(p).toMatch(/doesn't report which source/);
    expect(p).toContain("npm run build:addmeta");
  });
  it("refuses one that can't run, and a missing source file", () => {
    expect(addmetaSourceProblem(bin, swift, () => ({ status: null, error: new Error("spawn") }))).toMatch(/doesn't report/);
    expect(addmetaSourceProblem(bin, path.join(tmp, "nope.swift"), () => ({ status: 0, stdout: want }))).toMatch(/is missing/);
  });
  it("is wired in: the swift file prints its hash constant, the build fills it in, the package script checks it", () => {
    const root = path.resolve(__dirname, "../..");
    const source = fs.readFileSync(path.join(root, "native", "addmeta.swift"), "utf8");
    expect(source.split("__SOURCE_HASH__")).toHaveLength(2);
    expect(source).toContain('a[1] == "--source-hash"');
    const build = fs.readFileSync(path.join(root, "scripts", "build-addmeta.sh"), "utf8");
    expect(build).toContain("shasum -a 256");
    expect(build).toContain("__SOURCE_HASH__");
    expect(build).toContain("--source-hash");
    expect(fs.readFileSync(path.join(root, "scripts", "package-release.mjs"), "utf8")).toContain("addmetaSourceProblem(");
  });
});

describe("which FFmpeg the release needs", () => {
  it("is always the GPL build with x264 and x265 for this panel (x265 for the software fallback and Smaller, slower; x264 included, unused today)", () => {
    expect(REQUIRED_FFMPEG).toBe("software");
    expect(repoEncoderMode(path.resolve(__dirname, "../.."))).toBe("software");
    expect(licenceFileFor("software")).toBe("COPYING.GPLv3");
    expect(licenceFileFor("hardware")).toBe("COPYING.LGPLv2.1");
  });
});

describe("the FFmpeg configuration in software mode", () => {
  const BUILD_SH = fs.readFileSync(path.resolve(__dirname, "../../scripts/ffmpeg-build/build.sh"), "utf8");
  const GPL = "--enable-gpl --enable-version3 --enable-static --disable-shared --disable-autodetect --enable-libx264 --enable-libx265 --enable-libdav1d";
  const CONFIG: Record<string, string> = {
    "mac-arm64": `${GPL} --enable-videotoolbox --enable-audiotoolbox`,
    "mac-x64": `${GPL} --enable-videotoolbox --enable-audiotoolbox --enable-cross-compile`,
    "win-x64": `${GPL} --enable-ffnvcodec --enable-nvenc --enable-amf --enable-libvpl --enable-d3d11va --enable-mediafoundation --enable-cross-compile`,
  };
  function withConfig(name: string, config: Record<string, string>) {
    const own = path.join(tmp, "sw-" + name, "out");
    for (const t of TARGETS) {
      fs.mkdirSync(path.join(own, t), { recursive: true });
      fs.writeFileSync(path.join(own, t, "version.txt"), `ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers\nbuilt with clang\nconfiguration: ${config[t]}\n`);
    }
    return own;
  }
  it("build.sh is the GPL recipe with x264 and x265 for every target", () => {
    for (const t of TARGETS) {
      expect(configureFlags(BUILD_SH, t)).toEqual(expect.arrayContaining(["--enable-gpl", "--enable-version3", "--enable-libx264", "--enable-libx265", "--enable-libdav1d"]));
      expect(configureFlags(BUILD_SH, t)).not.toContain("--enable-nonfree");
    }
    // x264 is built, smoke tested and pinned again, though the panel doesn't use it today.
    expect(BUILD_SH).toMatch(/build_x264\(\)/);
    expect(BUILD_SH).toMatch(/LIBX264_ENCODER/);
    expect(BUILD_SH).toMatch(/-c:v libx264/);
    const lock = fs.readFileSync(path.resolve(__dirname, "../../scripts/ffmpeg-build/sources.lock"), "utf8");
    expect(lock.split("\n").filter((l) => /^x264\s/.test(l))).toHaveLength(1);
  });
  it("passes the GPL v3 build with libx264 and libx265", () => {
    expect(configurationProblems(withConfig("ok", CONFIG), BUILD_SH, "software")).toEqual([]);
  });
  it("requires libx264 and libx265 instead of refusing them, and refuses the LGPL build", () => {
    const noX = { ...CONFIG, "mac-arm64": CONFIG["mac-arm64"].replace(" --enable-libx264 --enable-libx265", "") };
    const p = configurationProblems(withConfig("nox", noX), BUILD_SH, "software");
    expect(p.some((x) => x.startsWith("the mac-arm64 FFmpeg binary is built without --enable-libx264, --enable-libx265"))).toBe(true);
    expect(p.some((x) => x.includes("configured without --enable-libx264, --enable-libx265; the software-encoder panel needs the GPL build with libx264 and libx265"))).toBe(true);
    expect(configurationLineProblems("configuration: --enable-static --enable-libdav1d", "win-x64", "software")).toEqual([
      "the win-x64 FFmpeg binary is configured without --enable-gpl, --enable-version3, --enable-libx264, --enable-libx265; the software-encoder panel needs the GPL build with libx264 and libx265; rebuild it with scripts/ffmpeg-build/build.sh win-x64",
      "the win-x64 FFmpeg binary is under the LGPL v2.1 or later, not the GPL v3; rebuild it with scripts/ffmpeg-build/build.sh win-x64",
    ]);
  });
  it("never takes a nonfree build", () => {
    expect(configurationLineProblems(`configuration: ${GPL} --enable-nonfree`, "mac-x64", "software")).toEqual([
      "the mac-x64 FFmpeg binary is configured with --enable-nonfree and cannot be redistributed; rebuild it with scripts/ffmpeg-build/build.sh mac-x64",
    ]);
  });
  it("the encoder list must have libx264, libx265 and prores_ks; a missing encoders.txt is left to the configuration check", () => {
    const RUN = " ------\n V....D prores_ks  Apple ProRes\n V....D libx264  libx264 H.264\n V....D libx265  libx265 H.265\n";
    expect(encoderListProblems(RUN, "mac-arm64", "software")).toEqual([]);
    expect(encoderListProblems(" ------\n V....D prores_ks  Apple ProRes\n", "mac-arm64", "software")).toEqual([
      "the mac-arm64 FFmpeg binary has no libx264, libx265 encoders, which the software-encoder panel needs; rebuild it with scripts/ffmpeg-build/build.sh mac-arm64",
    ]);
    const own = path.join(tmp, "sw-enc", "out");
    for (const t of TARGETS) fs.mkdirSync(path.join(own, t), { recursive: true });
    fs.writeFileSync(path.join(own, "mac-arm64", "encoders.txt"), RUN);
    fs.writeFileSync(path.join(own, "mac-x64", "encoders.txt"), " ------\n V....D prores_ks x\n V....D libx264 x\n");
    const p = encodersProblems(own, "software");
    expect(p).toEqual(["the mac-x64 FFmpeg binary has no libx265 encoder, which the software-encoder panel needs; rebuild it with scripts/ffmpeg-build/build.sh mac-x64"]);
  });
  it("the staged bin/ folder holds COPYING.GPLv3 and the x264 and x265 licences, and not the LGPL text beside a binary", () => {
    const put = (root: string, files: string[]) => { for (const f of files) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), "x"); } };
    const arch = (a: string) => ["ffmpeg", "COPYING.GPLv3", "FFMPEG-NOTICE.txt", "SOURCES.txt", "build-info.txt", "licences/ffmpeg-COPYING.LGPLv2.1", "licences/ffmpeg-COPYING.GPLv2", "licences/dav1d-COPYING", "licences/x264-COPYING", "licences/x265-COPYING"].map((f) => `bin/mac/${a}/${f}`);
    const d = path.join(tmp, "sw-staged");
    put(d, ["bin/README.md", "bin/mac/vfr-addmeta", ...arch("arm64"), ...arch("x64")]);
    expect(stagedBinProblems(d, "mac", "software")).toEqual([]);
    expect(allowedBinFiles("win", "software").files).toContain("bin/win/COPYING.GPLv3");
    put(d, ["bin/mac/arm64/COPYING.LGPLv2.1"]);
    expect(stagedBinProblems(d, "mac", "software")).toEqual([expect.stringContaining("bin/mac/arm64/COPYING.LGPLv2.1")]);
  });
});

describe("no build path in what is packed", () => {
  const stageWith = (name: string, files: Record<string, string | Buffer>) => {
    const stage = path.join(tmp, "paths", name);
    for (const [f, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(stage, f)), { recursive: true });
      fs.writeFileSync(path.join(stage, f), body);
    }
    return stage;
  };
  const root = "/private/build/ffroot";
  it("passes a clean bin folder, and ignores node_modules and the panel's sample paths outside bin", () => {
    const stage = stageWith("clean", {
      "bin/win/ffmpeg.exe": Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("configuration: --extra-cflags=-I../../prefix/include"), Buffer.from([0])]),
      "bin/win/FFMPEG-NOTICE.txt": "Configuration: --enable-gpl --extra-cflags=-I../../prefix/include\n",
      "node_modules/escalade/readme.md": "cd /Users/somebody/project\n",
      "assets/index.cjs": "const sample = '/Users/editor/Movies/a.mov';",
    });
    expect(bundledPathProblems(stage, root)).toEqual([]);
  });
  it("fails a binary or a text file in bin that holds /Volumes/, /Users/ or the build root", () => {
    const stage = stageWith("dirty", {
      "bin/mac/arm64/ffmpeg": Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0]), Buffer.from("--extra-cflags=-I/Volumes/Drive/x/work/mac-arm64/prefix/include"), Buffer.from([0])]),
      "bin/mac/x64/FFMPEG-NOTICE.txt": "Configuration: -L/Users/someone/build/lib\n",
      "bin/win/build-info.txt": `built in ${root}/work/win-x64\n`,
      "bin/win/SOURCES.txt": "nothing here\n",
    });
    const p = bundledPathProblems(stage, root);
    expect(p).toHaveLength(3);
    expect(p.find((x) => x.startsWith("bin/mac/arm64/ffmpeg "))).toMatch(/\/Volumes\//);
    expect(p.find((x) => x.startsWith("bin/mac/x64/FFMPEG-NOTICE.txt "))).toMatch(/\/Users\//);
    expect(p.find((x) => x.startsWith("bin/win/build-info.txt "))).toContain(root);
  });
  it("a stage with no bin folder has nothing to check", () => {
    expect(bundledPathProblems(path.join(tmp, "paths", "none"), root)).toEqual([]);
  });
  it("package-release.mjs runs it on each staged folder before signing", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../scripts/package-release.mjs"), "utf8");
    const at = src.indexOf("bundledPathProblems(stage, root)");
    expect(at).toBeGreaterThan(src.indexOf("fs.writeFileSync(path.join(stage, NOTICES_FILE), notices)"));
    expect(at).toBeLessThan(src.indexOf("const stamp = sign(stage, zxp)"));
  });
});

describe("the signing identity comes from the environment or scripts/signing.local", () => {
  const repoWith = (name: string, local: string | null) => {
    const repo = path.join(tmp, "signing", name);
    fs.mkdirSync(path.join(repo, "scripts"), { recursive: true });
    if (local !== null) fs.writeFileSync(path.join(repo, "scripts", "signing.local"), local);
    return repo;
  };
  it("takes VFR_SIGN_IDENTITY first, and the team ID from its parentheses", () => {
    const repo = repoWith("env", "Developer ID Application: File One (FILE111111)\n");
    expect(signingIdentity(repo, { VFR_SIGN_IDENTITY: "Developer ID Application: Env Name (ENV0000001)" })).toEqual({ identity: "Developer ID Application: Env Name (ENV0000001)", team: "ENV0000001" });
  });
  it("reads the first line of scripts/signing.local that isn't blank or a comment", () => {
    const repo = repoWith("file", "# the Developer ID for signing\n\n  Developer ID Application: File Name (ABCDE12345)  \n");
    expect(signingIdentity(repo, {})).toEqual({ identity: "Developer ID Application: File Name (ABCDE12345)", team: "ABCDE12345" });
  });
  it("says what to set when neither is there, or when the team ID is missing", () => {
    expect(signingIdentity(repoWith("none", null), {}).problem).toBe('there is no signing identity; set VFR_SIGN_IDENTITY to "Developer ID Application: Your Name (TEAMID)", or put that line in scripts/signing.local');
    expect(signingIdentity(repoWith("noteam", "Developer ID Application: Name\n"), {}).problem).toMatch(/doesn't end in a team ID in parentheses/);
  });
  it("no tracked script holds an identity or a team ID; signing.local is gitignored and stays out of the FFmpeg recipe", () => {
    const repo = path.join(__dirname, "../..");
    for (const f of ["scripts/build-addmeta.sh", "scripts/package-release.mjs", "scripts/ffmpeg-build/build.sh", "scripts/ffmpeg-build/README.md"]) {
      const text = fs.readFileSync(path.join(repo, f), "utf8");
      expect(text.match(/Developer ID Application: (?!Your Name \(TEAMID\))[^"'\n]*\([A-Z0-9]{10}\)/), f).toBeNull();
      expect(text.match(/TeamIdentifier=[A-Z0-9]{10}/), f).toBeNull();
    }
    expect(fs.readFileSync(path.join(repo, ".gitignore"), "utf8").split(/\r?\n/)).toContain("scripts/signing.local");
    expect(recipeFiles(path.join(repo, "scripts", "ffmpeg-build"))).not.toContain("signing.local");
  });
});
