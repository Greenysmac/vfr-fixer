import { describe, it, expect } from "vitest";
import { callDidNotFail, normalizePath, samePath, saveAsWorked, relinkWorked, isWindowsPath, setWindowsHost, premierePath, shownPath } from "./results";

describe("reading Premiere's return values", () => {
  it("false, a nonzero number and a non-empty string are failures", () => {
    for (const ok of [true, 0, undefined, null, ""]) expect(callDidNotFail(ok)).toBe(true);
    for (const bad of [false, 1, -1, 12, "0", "true", "error"]) expect(callDidNotFail(bad)).toBe(false);
  });
  it("compares paths across slash style, case and trailing slashes", () => {
    expect(samePath("C:\\Media\\a.mov", "c:/media/a.mov")).toBe(true);
    expect(samePath("/Users/me/a.prproj", "/Users/me//a.prproj")).toBe(true);
    expect(samePath("/Users/me/a.prproj", "/Users/me/b.prproj")).toBe(false);
    expect(samePath("", "")).toBe(false);
    expect(samePath(undefined, "/a")).toBe(false);
  });
  it("keeps a network prefix distinct from a rooted path", () => {
    expect(normalizePath("\\\\srv\\share\\a.mov")).toBe("//srv/share/a.mov");
    expect(samePath("\\\\srv\\share\\a.mov", "\\srv\\share\\a.mov")).toBe(false);
  });
  it("Save As: a nonzero code with the old path is a failure", () => {
    expect(saveAsWorked(0, "/p/Show_linked.prproj", "/p/Show_linked.prproj")).toBe(true);
    expect(saveAsWorked(true, "/p/Show_linked.prproj", "/p/Show_linked.prproj")).toBe(true);
    expect(saveAsWorked(5, "/p/Show_linked.prproj", "/p/Show.prproj")).toBe(false);
    expect(saveAsWorked(undefined, "/p/Show_linked.prproj", "/p/Show_linked.prproj")).toBe(true);
    expect(saveAsWorked(undefined, "/p/Show_linked.prproj", "/p/Show.prproj")).toBe(false);
    expect(saveAsWorked(false, "/p/Show_linked.prproj", "/p/Show_linked.prproj")).toBe(false);
    expect(saveAsWorked(3, "/p/Show_linked.prproj", "/p/Show_linked.prproj")).toBe(false);
  });
  it("Save As: a success code is not enough when the project path didn't change", () => {
    expect(saveAsWorked(0, "/p/Show_linked.prproj", "/p/Show.prproj")).toBe(false);
    expect(saveAsWorked(true, "/p/Show_linked.prproj", "")).toBe(false);
  });
  it("relink: a nonzero code, or an unchanged media path, is a failure", () => {
    expect(relinkWorked(true, "/c/a CFR.mov", "/c/a CFR.mov")).toBe(true);
    expect(relinkWorked(0, "/c/a CFR.mov", "/c/a CFR.mov")).toBe(true);
    expect(relinkWorked(3, "/c/a CFR.mov", "/c/a CFR.mov")).toBe(false);
    expect(relinkWorked(false, "/c/a CFR.mov", "/c/a CFR.mov")).toBe(false);
    expect(relinkWorked(0, "/c/a CFR.mov", "/m/a.mp4")).toBe(false);
    expect(relinkWorked(undefined, "/c/a CFR.mov", "/c/a CFR.mov")).toBe(true);
    expect(relinkWorked(undefined, "/c/a CFR.mov", "/m/a.mp4")).toBe(false);
  });
});

describe("path keys are case-blind only for Windows paths", () => {
  it("folds case for drive letters and backslashes", () => {
    expect(normalizePath("C:\\Media\\A.mov")).toBe("c:/media/a.mov");
    expect(normalizePath("\\\\Srv\\Share\\A.mov")).toBe("//srv/share/a.mov");
  });
  it("treats a leading // as a Windows network path: same key as the backslash form, folded", () => {
    expect(normalizePath("//Server/Share/A.mov")).toBe("//server/share/a.mov");
    expect(samePath("//Server/Share/A.mov", "\\\\server\\share\\a.mov")).toBe(true);
    expect(samePath("//Server/Share/A.mov", "//SERVER/share/a.MOV")).toBe(true);
    expect(samePath("/Volumes/A.mov", "/volumes/a.mov")).toBe(false);
  });
  it("keeps case on Mac paths", () => {
    expect(normalizePath("/Volumes/Media/A.mov")).toBe("/Volumes/Media/A.mov");
    expect(samePath("/Volumes/Media/A.mov", "/Volumes/Media/a.mov")).toBe(false);
  });
});

describe("a backslash in a Mac file name", () => {
  it("doesn't make the path a Windows path, so it keeps its case and its backslash", () => {
    expect(isWindowsPath("/Media/A\\B.mov")).toBe(false);
    expect(normalizePath("/Media/A\\B.mov")).toBe("/Media/A\\B.mov");
  });
  it("doesn't collide with a different path", () => {
    expect(samePath("/Media/A\\B.mov", "/Media/a/b.mov")).toBe(false);
  });
  it("a drive letter or a network prefix still makes a Windows path", () => {
    expect(isWindowsPath("C:\\Media\\a.mov")).toBe(true);
    expect(isWindowsPath("\\\\srv\\share\\a.mov")).toBe(true);
    expect(isWindowsPath("//srv/share/a.mov")).toBe(true);
  });
  it("on a Windows panel every path is a Windows path", () => {
    setWindowsHost(true);
    try {
      expect(isWindowsPath("\\Media\\A.mov")).toBe(true);
      expect(normalizePath("\\Media\\A.mov")).toBe("/media/a.mov");
    } finally {
      setWindowsHost(false);
    }
  });
});

describe("the path handed to Premiere", () => {
  it("gets backslashes on Windows", () => {
    expect(premierePath("D:/folder/out/a.mov")).toBe("D:\\folder\\out\\a.mov");
    expect(premierePath("D:\\folder/out//a.mov")).toBe("D:\\folder\\out\\a.mov");
    expect(premierePath("E:/")).toBe("E:\\");
    expect(premierePath("C:\\Media\\a.mov")).toBe("C:\\Media\\a.mov");
  });
  it("keeps the two slashes of a network path", () => {
    expect(premierePath("//nas/share/out/a.mov")).toBe("\\\\nas\\share\\out\\a.mov");
    expect(premierePath("\\\\nas\\share\\a.mov")).toBe("\\\\nas\\share\\a.mov");
  });
  it("leaves a Mac path as it is, backslash included", () => {
    expect(premierePath("/Volumes/Out/a\\b.mov")).toBe("/Volumes/Out/a\\b.mov");
    expect(premierePath("/Volumes//Out/a.mov")).toBe("/Volumes//Out/a.mov");
  });
  it("on a Windows panel a rooted path without a drive gets backslashes too", () => {
    setWindowsHost(true);
    try {
      expect(premierePath("/Media/a.mov")).toBe("\\Media\\a.mov");
    } finally {
      setWindowsHost(false);
    }
  });
});

describe("paths shown to the user", () => {
  it("a Windows path is shown with backslashes, as the folder picker's forward slashes are not how Windows shows paths", () => {
    expect(shownPath("D:/Projects/Show/out")).toBe("D:\\Projects\\Show\\out");
    expect(shownPath("//nas/share/out")).toBe("\\\\nas\\share\\out");
  });
  it("a Mac path is shown as it is", () => {
    expect(shownPath("/Volumes/Media/CFR")).toBe("/Volumes/Media/CFR");
    expect(shownPath("/Volumes/Out/a\\b")).toBe("/Volumes/Out/a\\b");
  });
});
