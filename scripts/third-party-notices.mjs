// THIRD-PARTY-NOTICES.txt: the licence name and full licence text of every third-party package in the panel.
// The panel bundles React, ReactDOM and Scheduler (and what they need) into its JavaScript, and copies mediainfo.js and
// its dependencies into node_modules. Their licences require the notice to travel with the code, so the list is the
// production dependency tree from package.json (dependencies only, no dev tools), read from node_modules.
import fs from "node:fs";
import path from "node:path";

export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
const SEPARATOR = "=".repeat(72);

/** Where `name` is found from the package at `from`: its own node_modules, then each parent's. Null when it isn't installed. */
function resolveDependency(from, name, root) {
  let dir = from;
  for (;;) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return fs.realpathSync(candidate);
    const up = path.dirname(dir);
    if (up === dir || dir === path.dirname(root)) return null;
    dir = up;
  }
}

/** The licence files of a package folder, as { file, text }. The names LICENSE, LICENCE, COPYING and NOTICE count, with any extension. */
export function licenceFiles(dir) {
  return fs
    .readdirSync(dir)
    .filter((n) => /^(licen[sc]e|copying|notice)([-._].*)?$/i.test(n) && fs.statSync(path.join(dir, n)).isFile())
    .sort()
    .map((file) => ({ file, text: fs.readFileSync(path.join(dir, file), "utf8").trim() }))
    .filter((f) => f.text !== "");
}

function licenceName(json) {
  if (typeof json.license === "string") return json.license;
  if (json.license && typeof json.license.type === "string") return json.license.type;
  if (Array.isArray(json.licenses)) return json.licenses.map((l) => l.type).join(" OR ");
  return "see the licence text";
}

/**
 * Every package in the production dependency tree of the project at `root`, sorted by name:
 * { name, version, license, dir, files }. Throws a plain Error naming the package when one isn't installed or has no licence file.
 */
export function productionPackages(root) {
  const { found, problems } = productionTree(root);
  if (problems.length > 0) throw new Error(`THIRD-PARTY-NOTICES.txt can't be made: ${problems.join("; ")}`);
  return [...found.values()].sort((a, b) => (a.name + a.version < b.name + b.version ? -1 : 1));
}

/** The production dependency tree as Node resolves it from the project at `root`: a Map from each package folder to its entry, and what is wrong. */
function productionTree(root) {
  const rootJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const found = new Map();
  const problems = [];
  const visit = (name, from) => {
    const dir = resolveDependency(from, name, root);
    if (!dir) { problems.push(`${name} is not installed (run npm install)`); return; }
    if (found.has(dir)) return;
    const json = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const files = licenceFiles(dir);
    if (files.length === 0) problems.push(`${json.name || name} ${json.version} has no licence file in ${dir}`);
    found.set(dir, { name: json.name || name, version: json.version || "", license: licenceName(json), dir, files });
    for (const dep of Object.keys(json.dependencies || {})) visit(dep, dir);
  };
  for (const dep of Object.keys(rootJson.dependencies || {})) visit(dep, root);
  return { found, problems };
}

/**
 * Removes from a built panel's node_modules every package folder that the production tree never resolves to, and returns
 * them as "name version (path)". vite-cep-plugin copies each dependency by name from the top of the project's node_modules,
 * so when npm hoists a dev tool's copy of a name (cliui 8 for meta-bolt's yargs 17) and nests the production copy
 * (yargs 18's cliui 9 in yargs/node_modules), both are copied, and Node only ever loads the nested one. The copied tree has
 * the project's layout, so a folder is kept when the same relative path is a production package folder in the project.
 */
export function pruneUnusedModules(stage, root) {
  const realRoot = fs.realpathSync(root);
  const keep = new Set([...productionTree(root).found.keys()].map((dir) => path.relative(realRoot, dir).split(path.sep).join("/")));
  const removed = [];
  const walk = (nm) => {
    if (!fs.existsSync(nm)) return;
    for (const entry of fs.readdirSync(nm, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".")) continue;
      const dirs = entry.name.startsWith("@") ? fs.readdirSync(path.join(nm, entry.name)).map((n) => path.join(nm, entry.name, n)) : [path.join(nm, entry.name)];
      for (const dir of dirs) {
        const rel = path.relative(stage, dir).split(path.sep).join("/");
        if (keep.has(rel)) { walk(path.join(dir, "node_modules")); continue; }
        const file = path.join(dir, "package.json");
        const json = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
        removed.push(`${json.name || rel} ${json.version || ""} (${rel})`.replace(/ +\(/, " ("));
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  };
  walk(path.join(stage, "node_modules"));
  return removed;
}

/** The text of THIRD-PARTY-NOTICES.txt for these packages. */
export function noticesText(packages, productName = "VFR Fixer") {
  const head = `Third-party software in ${productName}\n\nThe panel includes the packages below. Each one's license name and full license text follow.\nThe panel's own license is in LICENSE. The bundled FFmpeg's notices are in the bin folder.\n`;
  const body = packages.map((p) => `${SEPARATOR}\n${p.name} ${p.version}\nLicense: ${p.license}\n\n${p.files.map((f) => f.text).join("\n\n")}\n`);
  return [head, ...body].join("\n");
}

/** Every package folder under a staged panel's node_modules, as "name version" (nested ones too). */
export function stagedPackages(stage) {
  const out = [];
  const walk = (nm) => {
    if (!fs.existsSync(nm)) return;
    for (const entry of fs.readdirSync(nm, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".")) continue;
      const dirs = entry.name.startsWith("@") ? fs.readdirSync(path.join(nm, entry.name)).map((n) => path.join(nm, entry.name, n)) : [path.join(nm, entry.name)];
      for (const dir of dirs) {
        const file = path.join(dir, "package.json");
        if (fs.existsSync(file)) {
          const json = JSON.parse(fs.readFileSync(file, "utf8"));
          if (json.name) out.push(`${json.name} ${json.version || ""}`.trim());
        }
        walk(path.join(dir, "node_modules"));
      }
    }
  };
  walk(path.join(stage, "node_modules"));
  return out;
}

/**
 * What is wrong with a package's notices file: it is missing, or it lacks a package that ships (every package in the production
 * tree, and every package folder in the staged node_modules), or a package's licence text is not in it. Empty when it is complete.
 */
export function noticesProblems(text, packages, staged = []) {
  if (text === null || text === undefined || text.trim() === "") return [`${NOTICES_FILE} is missing or empty`];
  const problems = [];
  for (const p of packages) {
    const heading = `\n${p.name} ${p.version}\nLicense: ${p.license}\n`;
    const at = text.indexOf(heading);
    if (at < 0) { problems.push(`${NOTICES_FILE} has no entry for ${p.name} ${p.version}`); continue; }
    const end = text.indexOf(SEPARATOR, at);
    const section = text.substring(at, end < 0 ? text.length : end);
    for (const f of p.files) {
      if (!section.includes(f.text)) problems.push(`${NOTICES_FILE} lacks the full licence text of ${p.name} ${p.version} (${f.file})`);
    }
  }
  const listed = new Set(packages.map((p) => `${p.name} ${p.version}`.trim()));
  for (const s of staged) {
    if (!listed.has(s) && !text.includes(`\n${s}\nLicense: `)) problems.push(`${s} is in the package but not in ${NOTICES_FILE}`);
  }
  return problems;
}
