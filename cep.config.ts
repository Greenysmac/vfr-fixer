import { CEP_Config } from "vite-cep-plugin";
import { version } from "./package.json";
import { shownVersion } from "./src/shared/version.mjs";

const config: CEP_Config = {
  // The manifest's bundle and extension versions are the shown form (0.71): the CSXS schema allows one to three
  // numeric parts and compares them part by part, so 0.71 is newer than 0.7.0 and 0.6.0.
  version: shownVersion(version),
  id: "com.premiere-vfr-scanner.cep",
  displayName: "VFR Fixer",
  symlink: "local",
  port: 3000,
  servePort: 5000,
  // vite-cep-plugin writes dist/cep/.debug (remote debugging on this port) in every build, and the
  // plugin has no switch to stop it. scripts/package-release.mjs leaves that file out of the signed
  // packages and stops if one is found in the staged tree.
  startingDebugPort: 8860,
  extensionManifestVersion: 7.0,
  requiredRuntimeVersion: 11.0,
  hosts: [
    { name: "PPRO", version: "[22.0,99.9]" },
  ],
  type: "Panel",
  parameters: ["--v=0", "--enable-nodejs", "--mixed-context"],
  width: 420,
  height: 520,
  panels: [
    {
      mainPath: "./main/index.html",
      name: "main",
      panelDisplayName: "VFR Fixer",
      autoVisible: true,
      width: 720,
      height: 760,
      scriptPath: "./jsx/index.js",
      iconNormal: "./icons/icon-light.png",
      iconNormalRollOver: "./icons/icon-light-hover.png",
      iconDarkNormal: "./icons/icon-dark.png",
      iconDarkNormalRollOver: "./icons/icon-dark-hover.png",
    },
  ],
  build: {
    jsxBin: "off",
    sourceMap: true,
  },
  zxp: {
    // Self-signed certificate made fresh at package time; the password only
    // protects that throwaway .p12 and is not a secret.
    country: "US",
    province: "NY",
    org: "JGreenbergConsulting",
    password: "vfr-scanner-selfsigned",
    tsa: ["http://timestamp.digicert.com/", "http://timestamp.sectigo.com/"],
    allowSkipTSA: true,
    sourceMap: false,
    jsxBin: "off",
  },
  installModules: ["mediainfo.js"],
  copyAssets: ["icons", "bin", "LICENSE"],
};
export default config;
