import { describe, it, expect, afterEach } from "vitest";
import { dirname, basename, join, sepOf, commonDir, relativeDir } from "./paths";
import { setWindowsHost } from "./results";

afterEach(() => setWindowsHost(false));

describe("a backslash on a Mac path is part of the file name", () => {
  const p = "/Volumes/Media/shot\\final.mov";
  it("dirname and basename don't split at it", () => {
    expect(dirname(p)).toBe("/Volumes/Media");
    expect(basename(p)).toBe("shot\\final.mov");
  });
  it("join keeps it and uses a slash", () => {
    expect(join("/Volumes/Media", "a\\b", "c.mov")).toBe("/Volumes/Media/a\\b/c.mov");
    expect(sepOf("a\\b")).toBe("/");
  });
  it("commonDir and relativeDir treat it as a name", () => {
    expect(commonDir(["/Volumes/M/a\\b/x.mov", "/Volumes/M/a\\b/y.mov"])).toBe("/Volumes/M/a\\b");
    expect(relativeDir("/Volumes/M", "/Volumes/M/a\\b/x.mov")).toBe("a\\b");
  });
});

describe("Windows paths still split at both separators", () => {
  it("a drive letter path", () => {
    expect(dirname("C:\\Media\\shot.mov")).toBe("C:\\Media");
    expect(basename("C:\\Media\\shot.mov")).toBe("shot.mov");
    expect(join("C:\\Media", "CFR", "a.mov")).toBe("C:\\Media\\CFR\\a.mov");
    expect(basename("C:/Media\\shot.mov")).toBe("shot.mov");
  });
  it("a network path", () => {
    expect(dirname("\\\\srv\\share\\a\\b.mov")).toBe("\\\\srv\\share\\a");
    expect(basename("//srv/share/a\\b.mov")).toBe("b.mov");
  });
  it("any path when the panel runs on Windows", () => {
    setWindowsHost(true);
    expect(basename("\\Media\\shot.mov")).toBe("shot.mov");
    expect(dirname("\\Media\\shot.mov")).toBe("\\Media");
  });
});
