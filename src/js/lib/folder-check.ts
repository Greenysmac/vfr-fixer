/**
 * Can the new media go in this folder? Makes the folder if it isn't there and writes a small test file in it,
 * then removes the test file. Returns null when that works, else the reason in plain words.
 */
export type NodeRequire = (m: string) => any;

export function plainReason(e: any): string {
  const code = e && e.code;
  if (code === "EACCES" || code === "EPERM") return "no permission to write there";
  if (code === "EROFS") return "the disk is read-only";
  if (code === "ENOSPC") return "the disk is full";
  if (code === "ENOENT") return "the drive or folder isn't there";
  if (code === "ENOTDIR") return "part of the path is a file, not a folder";
  return e && e.message ? String(e.message) : String(e);
}

export function folderProblem(req: NodeRequire, dir: string): string | null {
  const fs = req("fs");
  const path = req("path");
  let test: string | null = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    test = path.join(dir, `.vfr-scanner-write-test-${req("process").pid}-${Date.now()}`);
    fs.writeFileSync(test, "", { flag: "wx" });
    return null;
  } catch (e) {
    return plainReason(e);
  } finally {
    if (test) { try { fs.unlinkSync(test); } catch { /* nothing was written */ } }
  }
}
