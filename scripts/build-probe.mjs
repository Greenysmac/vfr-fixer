// Bundles scripts/probe.ts into dist/probe/probe.cjs with esbuild (ships with Vite).
import { build } from "esbuild";
await build({
  entryPoints: ["scripts/probe.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node15",
  outfile: "dist/probe/probe.cjs",
  logLevel: "warning",
});
