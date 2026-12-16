/** The GitHub page docs/how-files-are-made.md and its line in the technical details (docs/technical.md, moved out of the README Wed 12/16). */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const repo = path.resolve(__dirname, "..", "..");
const page = fs.readFileSync(path.join(repo, "docs", "how-files-are-made.md"), "utf8");
const technical = fs.readFileSync(path.join(repo, "docs", "technical.md"), "utf8");

describe("How VFR Fixer makes new files", () => {
  it("has the outline, in order", () => {
    const heads = page.split("\n").filter((l) => /^#{1,2} /.test(l));
    expect(heads).toEqual([
      "# How VFR Fixer makes new files", "## The flow", "## How the panel keeps files small", "## What 10-bit means",
      "## Which hardware plays which HEVC formats", "## Fast, or smaller and slower", "## What the test does",
    ]);
    expect(page).toContain("```mermaid\nflowchart TD");
  });
  it("the hardware table: its columns, every row from the research, and only the three cell words", () => {
    const lines = page.split("\n").filter((l) => l.startsWith("| "));
    const head = lines.findIndex((l) => l.startsWith("| Hardware |"));
    expect(lines[head]).toBe("| Hardware | Computer | 8-bit HEVC | 10-bit HEVC (4:2:0) | 10-bit 4:2:2 HEVC | Source |");
    const rows = lines.slice(head + 1).filter((l) => !l.startsWith("|---")).map((l) => l.split(" | ").map((c) => c.replace(/^\| | \|$/g, "")));
    expect(rows).toHaveLength(31);
    for (const r of rows) {
      expect(["Mac", "PC"]).toContain(r[1]);
      for (const c of r.slice(2, 5)) expect(["Smooth", "May stutter", "Not confirmed"]).toContain(c);
      expect(r[5].length).toBeGreaterThan(0);
    }
    expect(rows[0]).toEqual(["Apple silicon (M1 and later; sources don't list M2, M3 and M4 separately)", "Mac", "Smooth", "Smooth", "Smooth", "Panel test on an M1 Max; [Adobe Community][adobe]"]);
    expect(rows.some((r) => r[0].indexOf("Intel Arc B-Series") === 0)).toBe(true);
    expect(rows.filter((r) => r[0].indexOf("Intel Core Ultra") === 0)).toHaveLength(4);
    // Every linked source name has its address.
    for (const ref of page.match(/\]\[([a-z0-9-]+)\]/g) || []) expect(page).toContain(`\n[${ref.slice(2, -1)}]: https://`);
  });
  it("the corrected figures and lines", () => {
    expect(page).toContain("Each kind gets the smallest setting that kept its test clips looking like the original. Nine of the ten test clips reached the bar; the tenth, a 1080p clip, came closest at 85.");
    expect(page).toContain("Not in the table? Run the panel's test; it reports your computer's answer under Settings, This computer.");
    expect(page).toContain("The quality bar is a VMAF score of at least 90 in the worst 5 percent of frames. VMAF looks at brightness detail, not color.");
    expect(page).toContain("On ten Mac test clips it made files about a third smaller (119 MB against 174 MB). On a 4K HDR phone clip it took about four times as long.");
    expect(page).toContain("On Windows the difference is not measured yet");
    for (const f of ["610 MB", "7,222 MB", "174 MB"]) expect(page).toContain(f);
    expect(page).toContain("The panel always makes 12-bit HEVC in software.");
    expect(page).toContain("Hardware support in the chip does not mean every app uses it");
    expect(page).not.toContain("Color is checked");
  });
  it("plain text: no em or en dashes, no names of people, no paths on someone's computer", () => {
    expect(page).not.toMatch(/[–—]/);
    expect(page).not.toMatch(/Jeff|Greenberg/);
    expect(page).not.toMatch(/\/Volumes\/|\/Users\/|[A-Z]:\\/);
  });
  it("the technical details link it after the quality paragraph and in its own line", () => {
    expect(technical.match(/\(how-files-are-made\.md\)/g)).toHaveLength(2);
    expect(technical).toContain("Each HEVC copy has a keyframe every second. Its quality setting depends on the kind of file (50 fps or faster, up to 1080p, up to 2.7K, 4K 8-bit, 4K 10-bit): the smallest setting that kept the test clips of that kind at a VMAF score of at least 90 in their worst 5 percent of frames, on an Apple silicon Mac and on a Windows laptop with Nvidia and Intel graphics. AMD is not tested. Screen recordings were not part of the measurement. More in [how-files-are-made.md](how-files-are-made.md).");
    expect(technical).not.toContain("one fixed value per encoder");
  });

});
