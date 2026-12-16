/**
 * Runs the panel's own MediaInfo engine (src/js/lib/mediainfo-engine.ts) under
 * plain Node, so the WASM build and the VFR rule can be checked on a machine
 * without opening Premiere. Usage: node dist/probe/probe.cjs <file> [file...]
 * Prints one JSON line per file. Exit code 1 if the engine fails to start.
 */
import "./probe-env";
import { createMediaInfoEngine } from "../src/js/lib/mediainfo-engine";

async function main() {
  const files = process.argv.slice(2);
  const engine = createMediaInfoEngine();
  await engine.initialize();
  for (const f of files) {
    const r = await engine.analyzePath(f);
    console.log(JSON.stringify({
      file: f,
      isVfr: r.isVfr,
      frameRate: r.frameRate,
      kind: r.mediaKind,
      reasons: r.vfrReasons,
      error: r.error || null,
    }));
  }
  engine.dispose();
}

main().catch((e) => {
  console.error("probe failed:", e && e.message ? e.message : e);
  process.exit(1);
});
