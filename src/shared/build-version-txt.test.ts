/** scripts/ffmpeg-build/build.sh write_version_txt, run on its own with stand-in tools. */
import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
const script = fs.readFileSync(path.join(root, "scripts/ffmpeg-build/build.sh"), "utf8");
const fn = script.slice(script.indexOf("write_version_txt() {"), script.indexOf("# build-info.txt: which recipe"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-version-txt-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function run(kind: "mac" | "win", arch: string, tools: Record<string, string>) {
  const dir = path.join(tmp, `${kind}-${arch}`);
  const bin = path.join(dir, "bin");
  const out = path.join(dir, "out");
  const work = path.join(dir, "work");
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(path.join(work, "obj", "ffmpeg"), { recursive: true });
  fs.writeFileSync(path.join(work, "obj", "ffmpeg", "config.h"), '#define FFMPEG_CONFIGURATION "--enable-libdav1d"\n#define CONFIG_THIS_YEAR 2026\n');
  for (const [name, body] of Object.entries(tools)) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  // `arch -x86_64` can't run here: an Apple Silicon Mac without Rosetta.
  execFileSync("bash", ["-c", `${fn}\nwrite_version_txt`], {
    env: { PATH: `${bin}:/usr/bin:/bin`, KIND: kind, ARCH: arch, OUT: out, WORK: work, EXE: kind === "win" ? ".exe" : "", FFMPEG_VERSION: "9.1" },
  });
  return fs.readFileSync(path.join(out, "version.txt"), "utf8");
}

describe("write_version_txt when the binary can't run here", () => {
  it.skipIf(!fs.existsSync("/usr/bin/clang"))("a Mac build names Apple's clang, not the Windows compiler, even with no mingw installed", () => {
    const text = run("mac", "x86_64", { arch: "exit 1" });
    expect(text).toContain("built with ");
    expect(text).toMatch(/built with .*clang/i);
    expect(text).not.toMatch(/mingw/i);
    expect(text).toContain("configuration: --enable-libdav1d");
  });
  it("the Windows build names the mingw compiler", () => {
    const text = run("win", "x86_64", { "x86_64-w64-mingw32-gcc": 'echo "x86_64-w64-mingw32-gcc (GCC) 15.1.0"' });
    expect(text).toContain("built with x86_64-w64-mingw32-gcc (GCC) 15.1.0 (cross-compiled; not run on this machine)");
  });
});

describe("write_encoders_txt when the binary can't run here", () => {
  it("lists every encoder configure turned on, one per line, and the release check reads it", async () => {
    const dir = path.join(tmp, "encoders-win");
    const out = path.join(dir, "out");
    const obj = path.join(dir, "work", "obj", "ffmpeg");
    fs.mkdirSync(out, { recursive: true });
    fs.mkdirSync(obj, { recursive: true });
    fs.writeFileSync(path.join(obj, "config_components.h"), "#define CONFIG_PRORES_KS_ENCODER 1\n#define CONFIG_LIBX264_ENCODER 0\n#define CONFIG_LIBX265_ENCODER 0\n#define CONFIG_HEVC_NVENC_ENCODER 1\n#define CONFIG_HEVC_DECODER 1\n");
    execFileSync("bash", ["-c", `${fn}\nwrite_encoders_txt`], {
      env: { PATH: "/usr/bin:/bin", KIND: "win", ARCH: "x86_64", OUT: out, WORK: path.join(dir, "work"), EXE: ".exe" },
    });
    const text = fs.readFileSync(path.join(out, "encoders.txt"), "utf8");
    expect(text.split("\n").filter((l) => l && !l.startsWith("#"))).toEqual(["prores_ks", "hevc_nvenc"]);
    const { encoderListProblems } = await import("../../scripts/release-checks.mjs");
    expect(encoderListProblems(text, "win-x64")).toEqual([]);
  });
});
