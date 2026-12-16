/**
 * vfr-addmeta, the Mac helper that copies timed metadata tracks into conformed files, is built from
 * native/addmeta.swift by npm run build:addmeta and kept out of git, so a fresh checkout has none. The build copies
 * src/bin into dist/cep, so without it the panel says the Mac helper is missing. vite.config.ts prints this line.
 */
export const ADDMETA_PATH = "src/bin/mac/vfr-addmeta";

/** The one-line build warning when the Mac helper isn't there to copy; null when it is, or off a Mac. */
export function missingAddmetaLine(platform: string, exists: (file: string) => boolean): string | null {
  if (platform !== "darwin" || exists(ADDMETA_PATH)) return null;
  return `Warning: ${ADDMETA_PATH} is missing, so this build has no Mac helper; run npm run build:addmeta, then build again.`;
}
