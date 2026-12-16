/**
 * Drives the conform against a scratch project in a running Premiere: the
 * panel's ExtendScript through CDP (debug port 8860), FFmpeg and MediaInfo
 * locally, the same runConformJob the panel uses. Scratch copies only.
 *
 * npx vite-node scripts/premiere-check.ts -- <project name> <setup|run> [options as JSON]
 */
import { createRequire } from "module";
import { classifyMediaInfo, normalizeTracks, mediaDetails } from "../src/shared/utils";
import { buildPlan, uniqueOutputs, ConformSettings } from "../src/shared/conform/plan";
import { outputContainer } from "../src/shared/conform/container";
import { buildWarnings, canStart, needByDrive } from "../src/shared/conform/warnings";
import { projectMode } from "../src/shared/conform/project";
import { findFfmpeg, probeHardware, runConform, freeBytes, findAddMeta, addMetadataTracks } from "../src/js/lib/ffmpeg";
import { runConformJob } from "../src/js/main/conform-run";
import type { ScanResult } from "../src/shared/types";

const req = createRequire(import.meta.url);
const fs = req("fs");
const cp = req("child_process");
const path = req("path");

async function evalES(script: string): Promise<string> {
  const list = await (await fetch("http://127.0.0.1:8860/json")).json();
  const ws = new WebSocket(list[0].webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const expr = `new Promise(res => window.__adobe_cep__.evalScript(${JSON.stringify(script)}, res))`;
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true, timeout: 590000 } }));
  return new Promise((resolve) => {
    ws.onmessage = (m: any) => {
      const d = JSON.parse(m.data);
      if (d.id === 1) {
        ws.close();
        resolve(d.result?.result?.value ?? JSON.stringify(d));
      }
    };
  });
}
async function call(fn: string, ...args: string[]): Promise<any> {
  const a = args.map((x) => JSON.stringify(x)).join(", ");
  const raw = await evalES(`try { $["__premiere_vfr_scanner__"].${fn}(${a}); } catch (e) { "EvalScript error: " + e.message + " line " + e.line; }`);
  if (!raw || raw.indexOf("EvalScript error") === 0) throw new Error(fn + ": " + raw);
  const out = JSON.parse(raw);
  if (out && out.error) throw new Error(fn + ": " + out.error);
  return out;
}
const info = (file: string) => {
  const tracks = normalizeTracks(JSON.parse(cp.execFileSync("mediainfo", ["--Output=JSON", file], { maxBuffer: 1 << 26 }).toString()));
  return classifyMediaInfo(tracks);
};

/** Every clip's position in every sequence, in ticks, for before and after. */
const DUMP = (projectName: string) => `(function(){var P=null;for(var i=0;i<app.projects.numProjects;i++){if(app.projects[i].name==${JSON.stringify(projectName)})P=app.projects[i];}
if(!P)return "no project";var o=[];for(var s=0;s<P.sequences.numSequences;s++){var q=P.sequences[s];var tk=[["V",q.videoTracks],["A",q.audioTracks]];
for(var a=0;a<2;a++){var tr=tk[a][1];for(var t=0;t<tr.numTracks;t++){var cl=tr[t].clips;for(var c=0;c<cl.numItems;c++){var x=cl[c];
o.push(q.name+" "+tk[a][0]+(t+1)+" "+x.name+" start="+x.start.ticks+" end="+x.end.ticks+" in="+x.inPoint.ticks+" out="+x.outPoint.ticks+" media="+(x.projectItem?x.projectItem.getMediaPath().split("/").pop():""));}}}}
return o.join("\\n");})()`;

const [projectName, action, optsJson] = process.argv.slice(2);
const opts = optsJson ? JSON.parse(optsJson) : {};
const projects: Array<{ id: string; name: string; path: string }> = await call("getOpenProjects");
console.log("open projects:", projects.map((p) => p.name).join(" | "));
const project = projects.find((p) => p.name === projectName);
if (!project) throw new Error("not open: " + projectName);
if (!/VFR scanner scratch/.test(project.path)) throw new Error("refusing: not in the scratch folder: " + project.path);

if (action === "setup") {
  // Put the relink test's sequences back on the original VFR files.
  const H = req("os").homedir();
  const pairs = opts.pairs as Array<{ from: string; to: string }>;
  for (const p of pairs) if (!fs.existsSync(p.to.replace(/^~/, H))) throw new Error("missing " + p.to);
  console.log(JSON.stringify(await call("relinkMedia", project.id, JSON.stringify(pairs.map((p) => ({ from: p.from.replace(/^~/, H), to: p.to.replace(/^~/, H) })))), null, 1));
  await call("saveProject", project.id);
  console.log(await evalES(DUMP(projectName)));
  process.exit(0);
}

if (action === "dump") {
  console.log(await evalES(DUMP(projectName)));
  process.exit(0);
}

// Scan, the way runScan does.
const items: any[] = await call("getProjectItems", JSON.stringify([project.id]), JSON.stringify({ includeOffline: false }));
const cache = new Map<string, any>();
const results: ScanResult[] = [];
for (const it of items) {
  if (!cache.has(it.mediaPath)) cache.set(it.mediaPath, fs.existsSync(it.mediaPath) ? info(it.mediaPath) : null);
  const a = cache.get(it.mediaPath);
  if (!a || !a.isTargetType || !a.isVfr) continue;
  if (opts.only && !opts.only.some((s: string) => it.mediaPath.indexOf(s) >= 0)) continue;
  results.push({ id: it.id, name: it.name, binPath: it.binPath, mediaKind: a.mediaKind, frameRate: a.frameRate, reason: a.vfrReasons.join("; "), tagged: false, selected: true, projectId: project.id, path: it.mediaPath, media: a.details });
}
console.log(`scan: ${items.length} clips, ${results.length} VFR clips from ${new Set(results.map((r) => r.path)).size} files`);
const usage = await call("getClipUsage", project.id, JSON.stringify(results.map((r) => r.id)));
console.log(`usage: ${usage.usage.filter((u: any) => u.trackItems > 0).length} clips in sequences, AE comps ${usage.afterEffectsComps}, merged ${usage.mergedClips}`);
const ffmpeg = findFfmpeg(req, null)!;
const probe = await probeHardware(req, ffmpeg, async (f) => { const d = info(f).details!; return { bitDepth: d.bitDepth, chroma: d.chroma }; }, path.join(req("os").tmpdir(), "vfr-probe"));
const settings: ConformSettings = { codec: opts.codec || "prores", speed: opts.speed || "hardware", destination: opts.destination || "", layout: opts.layout || (opts.destination ? "flat" : "mirror"), includeInUse: !!opts.includeInUse, homeDir: req("os").homedir() };
const plans = uniqueOutputs(buildPlan({ results, usage: usage.usage, settings, probe }), (p) => fs.existsSync(p));
const mode = projectMode(!!opts.relinkThisProject);
const space = await Promise.all(needByDrive(plans).map(async (d) => ({ drive: d.drive, needBytes: d.needBytes, freeBytes: await freeBytes(req, d.sample) })));
const warnings = buildWarnings({ plans, space, platform: probe.platform, afterEffectsComps: usage.afterEffectsComps, mergedClips: usage.mergedClips, mode, noFolder: settings.layout === "flat" && !settings.destination });
for (const p of plans) console.log(`plan: ${p.name} -> ${path.basename(p.output)} ${p.codec}/${p.speed} ${p.format} rate ${p.rate?.label} inUse=${p.inUse} skip=${p.skip || ""} decision=${p.decision ? p.decision.reason : ""}`);
for (const w of warnings) console.log(`warning [${w.level}] ${w.lead} ${w.text}`);
console.log("mode:", mode, "can start:", canStart(warnings));
if (action === "ame") {
  const { makePreset, presetName, PRORES_PRESET_DIR, PRORES_PRESET } = await import("../src/shared/conform/ame");
  const app = await call("premiereAppPath");
  const baseXml = fs.readFileSync(path.join(app.path, "Contents", "MediaIO", "systempresets", PRORES_PRESET_DIR, PRORES_PRESET), "utf8");
  const dir = path.join(req("os").homedir(), "Documents", "VFR Fixer", "Media Encoder presets");
  fs.mkdirSync(dir, { recursive: true });
  const jobs = [];
  for (const p of plans) {
    if (p.skip || !p.rate || !p.details?.width) continue;
    const spec = { width: p.details.width, height: p.details.height!, rate: p.rate };
    const file = path.join(dir, presetName(spec) + ".epr");
    if (!fs.existsSync(file)) fs.writeFileSync(file, makePreset(baseXml, { ...spec, name: presetName(spec) }, req("crypto").randomUUID()));
    fs.mkdirSync(path.dirname(p.output), { recursive: true });
    jobs.push({ source: p.source, output: p.output, preset: file });
  }
  console.log("ame:", JSON.stringify(await call("sendToMediaEncoder", JSON.stringify(jobs))));
  for (let i = 0; i < 60; i++) {
    const done = jobs.filter((j) => fs.existsSync(j.output) || fs.existsSync(j.output.replace(/\.mov$/, "") + ".mov"));
    if (done.length === jobs.length) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  console.log("files in", path.dirname(jobs[0].output), fs.readdirSync(path.dirname(jobs[0].output)));
  process.exit(0);
}
if (action !== "run" || !canStart(warnings)) process.exit(0);
const before = await evalES(DUMP(projectName));
const tool = findAddMeta(req, path.resolve("src"));
const out = await runConformJob({ plans, projectId: project.id, projectPath: project.path, mode }, {
  encode: (plan, output, onF) => runConform(req, ffmpeg, { source: plan.source, output, rate: plan.rate!, codec: plan.codec, speed: plan.speed, format: plan.format, container: outputContainer(plan.source, plan.codec).muxer, details: plan.details, hardwareEncoder: probe.hardware[plan.codec]?.encoder }, (pr) => onF(pr.outTimeSec)).done.then((r) => r.error),
  readDetails: async (f) => (fs.existsSync(f) ? info(f).details : undefined),
  addMetadata: tool ? (e, s, f) => addMetadataTracks(req, tool, e, s, f) : null,
  exists: (f) => fs.existsSync(f),
  rename: (a, b) => fs.renameSync(a, b),
  saveProject: async (id) => { await call("saveProject", id); },
  copyFile: (a, b) => fs.copyFileSync(a, b, fs.constants.COPYFILE_EXCL),
  saveProjectAs: async (id, p) => { const r = await call("saveProjectAs", id, p); return { projectId: r.path, name: r.name }; },
  relink: async (id, pairs) => (await call("relinkMedia", id, JSON.stringify(pairs))).results,
  readRecord: (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null),
  writeRecord: (p, t) => fs.writeFileSync(p, t),
  now: () => new Date(),
}, () => {});
for (const s of out.statuses) console.log(`status: ${s.name}: ${s.state} ${s.detail}`);
console.log("relinked project:", out.relinkedProjectPath, "backup:", out.backup, "record:", out.record);
const afterName = out.relinkedProjectPath ? path.basename(out.relinkedProjectPath) : projectName;
const after = await evalES(DUMP(afterName));
const strip = (s: string) => s.split("\n").map((l) => l.replace(/ media=.*$/, "")).join("\n");
console.log("positions identical:", strip(before) === strip(after));
console.log("after:\n" + after);
const reopenedOriginal = (await call("getOpenProjects")).map((p: any) => p.name);
console.log("open now:", reopenedOriginal.join(" | "));
