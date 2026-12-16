/**
 * Write a small file so a failure never leaves it half written: write a temp file in the same
 * folder, flush it to disk, then rename it over the old file. If anything fails the old file is
 * left as it was, the temp file is removed, and the error is thrown for the caller to report.
 */
export function writeFileAtomic(fs: any, path: string, text: string): void {
  const tmp = `${path}.${Date.now()}-${Math.floor(Math.random() * 1e9)}.tmp`;
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmp, "wx");
    // writeSync can write less than it was given without throwing, so it is called until every byte is written.
    const bytes = Buffer.from(text, "utf8");
    let done = 0;
    while (done < bytes.length) {
      const n = fs.writeSync(fd, bytes, done, bytes.length - done);
      if (typeof n !== "number" || n <= 0) throw new Error("the file couldn't be written completely");
      done += n;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, path);
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* already failing */ } }
    try { fs.unlinkSync(tmp); } catch (_) { /* never created, or already gone */ }
    throw e;
  }
}
