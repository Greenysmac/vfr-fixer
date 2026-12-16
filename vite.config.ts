import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cep, CepOptions, runAction } from "vite-cep-plugin";
import cepConfig from "./cep.config";
import path from "path";
import { extendscriptConfig } from "./vite.es.config";
import fs from "fs";
import { missingAddmetaLine } from "./src/shared/addmeta-check";
// @ts-expect-error plain .mjs script
import { pruneUnusedModules } from "./scripts/third-party-notices.mjs";

const extensions = [".js", ".ts", ".tsx"];

const devDist = "dist";
const cepDist = "cep";

const src = path.resolve(__dirname, "src");
const root = path.resolve(src, "js");
const outDir = path.resolve(__dirname, "dist", cepDist);

const isProduction = process.env.NODE_ENV === "production";
const isPackage = process.env.ZXP_PACKAGE === "true";
// The plugin's own package mode signs dist/cep as it is, .debug file included (CEP remote debugging on a port).
// The only way to make a .zxp is scripts/package-release.mjs, which leaves that file out and checks the result.
if (isPackage) throw new Error("ZXP_PACKAGE packages dist/cep with its .debug file. Run npm run release:package instead.");
const isServe = process.env.SERVE_PANEL === "true";
const action = process.env.BOLT_ACTION;

// src/bin is copied into dist/cep (cep.config.ts copyAssets); the Mac helper is built, not checked in.
const addmetaLine = missingAddmetaLine(process.platform, (f) => fs.existsSync(path.resolve(__dirname, f)));
if (addmetaLine) console.warn(addmetaLine);

let input: { [key: string]: string } = {};
cepConfig.panels.map((panel) => {
  input[panel.name] = path.resolve(root, panel.mainPath);
});

const config: CepOptions = {
  cepConfig,
  isProduction,
  isPackage,
  isMetaPackage: false,
  isServe,
  debugReact: false,
  dir: `${__dirname}/${devDist}`,
  cepDist: cepDist,
  zxpOutput: `${__dirname}/${devDist}/zxp/${cepConfig.id}`,
  zipOutput: `${__dirname}/${devDist}/zip/${cepConfig.displayName}_${cepConfig.version}`,
  packages: cepConfig.installModules || [],
};

if (action) runAction(config, action);

// vite-cep-plugin copies each module the panel needs by name from the top of node_modules, which also picks up the hoisted
// copies that belong to dev tools (cliui 8 and the rest, from meta-bolt's yargs 17). Once it has copied them (in
// writeBundle), take out every folder the production tree never resolves to, so dist/cep ships only what the panel loads.
const pruneCopiedModules = {
  name: "prune-copied-modules",
  closeBundle() {
    const removed: string[] = pruneUnusedModules(outDir, __dirname);
    if (removed.length > 0) console.log(`Left out ${removed.length} copied modules the panel never loads: ${removed.join(", ")}`);
  },
};

export default defineConfig({
  plugins: [react(), cep(config), pruneCopiedModules],
  root,
  clearScreen: false,
  server: {
    port: cepConfig.port,
  },
  preview: {
    port: cepConfig.servePort,
  },
  build: {
    sourcemap: cepConfig.build?.sourceMap,
    rollupOptions: {
      input,
      output: {
        manualChunks: {},
        preserveModules: false,
        format: "cjs",
        entryFileNames: "assets/[name]-[hash].cjs",
        chunkFileNames: "assets/[name]-[hash].cjs",
      },
    },
    target: "chrome74",
    outDir,
  },
});

// ExtendScript build
const outPathExtendscript = path.join("dist", cepDist, "jsx", "index.js");
extendscriptConfig(
  `src/jsx/index.ts`,
  outPathExtendscript,
  cepConfig,
  extensions,
  isProduction,
  isPackage
);
