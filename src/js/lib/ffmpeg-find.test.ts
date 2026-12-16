import { describe, it, expect } from "vitest";
import { win32, posix } from "path";
import { extDirToPath, findFfmpeg, isBundled, NodeRequire } from "./ffmpeg";

function fakeReq(env: Record<string, string>, existing: string[]): NodeRequire {
  const mods: Record<string, any> = {
    os: { platform: () => "win32" },
    path: win32,
    process: { env, pid: 1 },
    fs: {
      statSync: (p: string) => {
        if (existing.indexOf(p) < 0) throw new Error("ENOENT");
        return { isFile: () => true };
      },
    },
  };
  return (m: string) => mods[m];
}

describe("extDirToPath", () => {
  it("handles a Mac URL", () => {
    expect(extDirToPath("file:///Users/x/Library/Application Support/Adobe/CEP/extensions/a.cep", false)).toBe(
      "/Users/x/Library/Application Support/Adobe/CEP/extensions/a.cep"
    );
  });
  it("drops the slash before a Windows drive letter", () => {
    expect(extDirToPath("file:///C:/Users/x/AppData/Roaming/Adobe/CEP/extensions/a.cep", true)).toBe(
      "C:/Users/x/AppData/Roaming/Adobe/CEP/extensions/a.cep"
    );
  });
  it("decodes %20", () => {
    expect(extDirToPath("file:///Users/x/My%20Files/a.cep", false)).toBe("/Users/x/My Files/a.cep");
    expect(extDirToPath("file:///C:/Users/x%20y/a.cep", true)).toBe("C:/Users/x y/a.cep");
  });
});

describe("findFfmpeg on Windows", () => {
  it("finds ffmpeg.exe through env.Path (capital P only)", () => {
    const req = fakeReq({ Path: "C:\\Windows;C:\\Tools\\bin" }, ["C:\\Tools\\bin\\ffmpeg.exe"]);
    expect(findFfmpeg(req, null)).toBe("C:\\Tools\\bin\\ffmpeg.exe");
  });
  it("finds the Chocolatey ffmpeg.exe only when its bin folder is on Path", () => {
    const exe = "C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe";
    expect(findFfmpeg(fakeReq({}, [exe]), null)).toBeNull();
    const req = fakeReq({ Path: "C:\\Windows;C:\\ProgramData\\chocolatey\\bin" }, [exe]);
    expect(findFfmpeg(req, null)).toBe(exe);
  });
  it("does not pick C:\\ffmpeg\\bin\\ffmpeg.exe when it is not on Path", () => {
    const req = fakeReq({ Path: "C:\\Windows" }, ["C:\\ffmpeg\\bin\\ffmpeg.exe"]);
    expect(findFfmpeg(req, null)).toBeNull();
  });
});

function macReq(arch: string, existing: string[]): NodeRequire {
  const mods: Record<string, any> = {
    os: { platform: () => "darwin" },
    path: posix,
    process: { env: { PATH: "" }, pid: 1, arch },
    fs: {
      statSync: (p: string) => {
        if (existing.indexOf(p) < 0) throw new Error("ENOENT");
        return { isFile: () => true };
      },
    },
  };
  return (m: string) => mods[m];
}

describe("findFfmpeg on Mac", () => {
  const ext = "file:///Users/x/ext/a.cep";
  const root = "/Users/x/ext/a.cep/bin/mac";
  it("prefers the arm64 build on arm64", () => {
    const req = macReq("arm64", [`${root}/arm64/ffmpeg`, `${root}/x64/ffmpeg`, `${root}/ffmpeg`]);
    expect(findFfmpeg(req, ext)).toBe(`${root}/arm64/ffmpeg`);
  });
  it("prefers the x64 build on x64", () => {
    const req = macReq("x64", [`${root}/arm64/ffmpeg`, `${root}/x64/ffmpeg`, `${root}/ffmpeg`]);
    expect(findFfmpeg(req, ext)).toBe(`${root}/x64/ffmpeg`);
  });
  it("does not use the other architecture's build", () => {
    expect(findFfmpeg(macReq("arm64", [`${root}/x64/ffmpeg`]), ext)).toBeNull();
  });
  it("falls back to bin/mac/ffmpeg", () => {
    expect(findFfmpeg(macReq("arm64", [`${root}/ffmpeg`]), ext)).toBe(`${root}/ffmpeg`);
  });
  it("falls back to bin/mac/ffmpeg on an unknown architecture", () => {
    expect(findFfmpeg(macReq("ia32", [`${root}/ffmpeg`]), ext)).toBe(`${root}/ffmpeg`);
  });
});

describe("isBundled", () => {
  const ext = "file:///Users/x/ext/a.cep";
  it("is true for the per-architecture Mac location", () => {
    expect(isBundled("/Users/x/ext/a.cep/bin/mac/arm64/ffmpeg", ext, false)).toBe(true);
    expect(isBundled("/Users/x/ext/a.cep/bin/mac/x64/ffmpeg", ext, false)).toBe(true);
  });
  it("is true for the plain Mac location", () => {
    expect(isBundled("/Users/x/ext/a.cep/bin/mac/ffmpeg", ext, false)).toBe(true);
  });
  it("is false outside the panel's bin folder", () => {
    expect(isBundled("/opt/homebrew/bin/ffmpeg", ext, false)).toBe(false);
    expect(isBundled("/Users/x/ext/a.cep/bin/mac/ffmpeg", null, false)).toBe(false);
  });
});
