/**
 * Pure helpers for the FFmpeg licence notice bundled with the panel.
 * scripts/bundle-ffmpeg.mjs holds a plain-JS copy of this logic; a test keeps the two in step.
 */

export interface FfmpegVersionInfo {
  version: string;
  release: string;
  configuration: string;
}

export interface NoticeInput {
  platform: "mac" | "win";
  version: string;
  release: string;
  configuration: string;
  licence: string;
  sourceUrl: string;
  builderUrl: string;
}

const MAX_LINE = 99;

export function parseVersionOutput(text: string): FfmpegVersionInfo | null {
  const lines = String(text).split(/\r?\n/);
  const first = lines[0] ?? "";
  const m = /^ffmpeg version (\S+)(?:\s+Copyright\b.*)?$/.exec(first.trim());
  if (!m) return null;
  const version = m[1];
  const r = /^[nN]?(\d+(?:\.\d+){1,2})/.exec(version);
  if (!r) return null;
  let configuration = "";
  for (const line of lines) {
    const idx = line.indexOf("configuration: ");
    if (idx === 0 || (idx > 0 && line.slice(0, idx).trim() === "")) {
      configuration = line.slice(idx + "configuration: ".length).trim();
      break;
    }
  }
  return { version, release: r[1], configuration };
}

/** The software encoders an FFmpeg was built with, by their project names: x264 and x265, in that order. */
export function softwareEncodersOf(configuration: string): string[] {
  const has = (flag: string) => new RegExp(`(^|\\s)${flag}(\\s|$)`).test(configuration);
  return [["x264", "--enable-libx264"], ["x265", "--enable-libx265"]].filter(([, f]) => has(f)).map(([n]) => n);
}

export function licenceOf(configuration: string): string {
  const has = (flag: string) => new RegExp(`(^|\\s)${flag}(\\s|$)`).test(configuration);
  if (has("--enable-nonfree")) return "nonfree";
  const gpl = has("--enable-gpl");
  const v3 = has("--enable-version3");
  if (gpl && v3) return "GPL v3";
  if (gpl) return "GPL v2 or later";
  if (v3) return "LGPL v3";
  return "LGPL v2.1 or later";
}

/** Each licence name licenceOf gives, with its own text. */
const LICENCE_FILES: Record<string, string> = {
  "GPL v3": "COPYING.GPLv3",
  "GPL v2 or later": "COPYING.GPLv2",
  "LGPL v3": "COPYING.LGPLv3",
  "LGPL v2.1 or later": "COPYING.LGPLv2.1",
};

/** The licence text file that ships beside the notice for a licence name. */
export function licenceFileOf(licence: string): string {
  const file = LICENCE_FILES[licence];
  if (!file) throw new Error(`no licence text is known for "${licence}"`);
  return file;
}

function wrap(text: string, indent = ""): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + word).length > MAX_LINE) {
      out.push(line);
      line = indent + word;
    } else {
      line = line ? line + " " + word : indent + word;
    }
  }
  if (line) out.push(line);
  return out;
}

export function noticeText(i: NoticeInput): string {
  const licenceFile = licenceFileOf(i.licence);
  const lines: string[] = [
    "FFMPEG NOTICE",
    "",
    ...wrap(`This panel includes an unmodified FFmpeg build (version ${i.version}), run as a separate program.`),
    "",
    ...wrap(
      `FFmpeg is licensed under the ${i.licence}. Its full text is in the file ${licenceFile} beside this notice.`
    ),
    "",
    "The exact corresponding source for this build is available at:",
    `  ${i.sourceUrl}`,
    "",
    "The build came from:",
    `  ${i.builderUrl}`,
    "",
    "FFmpeg's own upstream source for this release is at:",
    `  https://ffmpeg.org/releases/ffmpeg-${i.release}.tar.xz`,
    "",
    ...wrap(`Configuration: ${i.configuration}`, ""),
  ];
  return lines.join("\n") + "\n";
}

export interface SourceComponent {
  name: string;
  version: string;
  licence: string;
  sha256: string;
  url: string;
  targets: string[];
}

export interface OwnBuildNoticeInput {
  version: string;
  target: string;
  licence: string;
  sourceUrl: string;
  components: SourceComponent[];
}

/** Reads the component blocks of SOURCES.txt: a "name version" line, then indented key: value lines. */
export function parseSources(text: string): SourceComponent[] {
  const out: SourceComponent[] = [];
  let cur: SourceComponent | null = null;
  for (const raw of String(text).split(/\r?\n/)) {
    if (/^\S/.test(raw)) {
      cur = null;
      const m = /^(\S+) (\S+)$/.exec(raw.trim());
      if (m && !raw.includes(":")) {
        cur = { name: m[1], version: m[2], licence: "", sha256: "", url: "", targets: [] };
        out.push(cur);
      }
      continue;
    }
    const kv = /^\s+([a-z0-9 ]+):\s*(.*)$/.exec(raw);
    if (!cur || !kv) continue;
    const value = kv[2].trim();
    if (kv[1] === "url") cur.url = value;
    else if (kv[1] === "sha256") cur.sha256 = value;
    else if (kv[1] === "licence") cur.licence = value;
    else if (kv[1] === "used in") cur.targets = value.split(",").map((x) => x.trim()).filter(Boolean);
  }
  return out;
}

export function ownBuildNoticeText(i: OwnBuildNoticeInput): string {
  const licenceFile = licenceFileOf(i.licence);
  const isWin = i.target.startsWith("win");
  const encoders = isWin ? " (and on Windows the NVIDIA, AMD and Intel encoder headers)" : "";
  // The software-encoder build links x264 and x265 (rows of SOURCES.txt for the target); the hardware build links
  // neither. The notice names the ones the build has.
  const x26 = ["x264", "x265"].filter((n) => i.components.some((c) => c.targets.includes(i.target) && c.name === n));
  const lines: string[] = [
    "FFMPEG NOTICE",
    "",
    ...wrap(
      x26.length
        ? `This panel includes FFmpeg ${i.version}, built for the panel from unmodified FFmpeg source with ${x26.join(" and ")}${encoders}. It runs as a separate program.`
        : `This panel includes FFmpeg ${i.version}, built for the panel from unmodified FFmpeg source with the dav1d AV1 decoder${encoders}, without x264 or x265. It runs as a separate program.`
    ),
    "",
    ...wrap(`It is under the ${i.licence}. The full text is in the file ${licenceFile} beside this notice.`),
    "",
    ...wrap(
      `The complete corresponding source, meaning every source archive used plus the build script, is the file ffmpeg-corresponding-source-${i.version}.tar published with each release at:`
    ),
    `  ${i.sourceUrl}`,
    "",
    `Components used by this build (${i.target}):`,
  ];
  for (const c of i.components.filter((x) => x.targets.includes(i.target))) {
    lines.push("", `${c.name} ${c.version}`, `  license: ${c.licence}`, `  SHA-256: ${c.sha256}`, `  original URL: ${c.url}`);
  }
  return lines.join("\n") + "\n";
}
