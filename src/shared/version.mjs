// The panel's version as people see it, and how two versions compare. Plain JavaScript so the panel, cep.config.ts and
// scripts/package-release.mjs all read the same rule.
//
// package.json holds three parts because npm needs them (0.70.0); people see 0.70. Versions compare part by part as
// whole numbers, never as decimals: 0.70 is newer than 0.7 and 0.6.

/** The version people see: a three-part version loses a trailing ".0" (0.70.0 is shown as 0.70). Anything else is shown as it is. */
export function shownVersion(version) {
  const m = /^(\d+\.\d+)\.0$/.exec(String(version).trim());
  return m ? m[1] : String(version).trim();
}

/** The numeric parts of a version (major, minor, patch), missing parts as 0; null when it isn't one. */
export function versionParts(version) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(version).trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

/** Negative when a is older than b, 0 when they are the same version, positive when a is newer. Throws on a non-version. */
export function compareVersions(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  if (!pa || !pb) throw new Error(`not a version: ${!pa ? a : b}`);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** True when a and b are the same version written either way (0.70 and 0.70.0); false for anything that isn't a version. */
export function sameVersion(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (!versionParts(a) || !versionParts(b)) return a === b;
  return compareVersions(a, b) === 0;
}
