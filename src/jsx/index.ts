// @include './lib/json-es3.js'
import * as ppro from "./ppro/ppro";

//@ts-ignore
const host = typeof $ !== "undefined" ? $ : window;

const ns = "__premiere_vfr_scanner__";

// Detect Premiere Pro
const getAppName = (): string => {
  try {
    if (typeof BridgeTalk !== "undefined" && BridgeTalk.appName) {
      return BridgeTalk.appName;
    }
    //@ts-ignore
    if (app && app.path && app.path.toLowerCase().indexOf("premiere") > -1) {
      return "premierepro";
    }
  } catch (e) {}
  return "unknown";
};

const appName = getAppName();
if (appName === "premierepro" || appName === "premiereprobeta") {
  host[ns] = ppro;
}

export type Scripts = typeof ppro;
