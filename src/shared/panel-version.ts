/** The panel's version from package.json (0.70.0, which npm needs) and the form people see (0.70). The one place both come from. */
import { version } from "../../package.json";
import { shownVersion } from "./version.mjs";

export const PANEL_VERSION: string = version;
export const SHOWN_VERSION: string = shownVersion(version);
