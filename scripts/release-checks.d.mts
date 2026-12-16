export declare const TARGETS: string[];
export declare const REGENERATE_SOURCES: string;
export declare function macOnlyProblem(platform: string): string | null;
export declare function lockRows(lockText: string): Array<{ key: string; version: string; sha256: string; filename: string }>;
export declare function versionProblems(own: string, pinned: string): string[];
export declare function sourceTarProblems(own: string, pinned: string, recipeDir: string, lockText: string): string[];
export declare function notarizedProblem(
  file: string,
  run?: (cmd: string, args: string[], opts: object) => { status: number | null; stdout?: string; stderr?: string }
): string | null;
export declare function recipeFiles(recipeDir: string): string[];
export declare function parseBuildInfo(text: string): { target: string | null; binary: string | null; files: Map<string, string> };
export declare function buildInfoProblems(own: string, pinned: string, recipeDir: string): string[];
export declare function configureFlags(buildShText: string, target: string): string[] | null;
export declare function configurationProblems(own: string, buildShText: string, mode?: EncoderMode): string[];
export declare const FORBIDDEN_FLAGS: string[];
export declare const FORBIDDEN_ENCODERS: string[];
export declare const EXPECTED_LICENCE: string;
export declare function licenceOfConfiguration(configuration: string): string;
export declare function configurationLineProblems(configuration: string, target: string, mode?: EncoderMode): string[];
export declare function encoderNames(text: string): string[];
export declare function encoderListProblems(text: string, target: string, mode?: EncoderMode): string[];
export declare function encodersProblems(own: string, mode?: EncoderMode): string[];
export type EncoderMode = "software" | "hardware";
export declare const REQUIRED_FFMPEG: EncoderMode;
export declare function repoEncoderMode(repoRoot: string): EncoderMode;
export declare const SOFTWARE_REQUIRED_FLAGS: string[];
export declare const SOFTWARE_FORBIDDEN_FLAGS: string[];
export declare const SOFTWARE_REQUIRED_ENCODERS: string[];
export declare const SOFTWARE_LICENCE: string;
export declare function licenceFileFor(mode: EncoderMode): string;
export declare function addmetaSourceProblem(
  binary: string,
  sourceFile: string,
  run?: (cmd: string, args: string[], opts: object) => { status: number | null; stdout?: string; stderr?: string; error?: unknown }
): string | null;
export declare function replaceFolder(staged: string, final: string): void;
export declare function recordedMingwVersion(toolchainText: string): string | null;
export declare function noticesFor<T extends { version: string; targets: string[] }>(notices: T[], target: string, toolchainText: string | null): { entries: T[]; error?: undefined } | { error: string; entries?: undefined };
export declare function allowedBinFiles(platform: "mac" | "win", mode?: EncoderMode): { files: string[]; licenceDirs: string[] };
export declare function stagedBinProblems(stage: string, platform: "mac" | "win", mode?: EncoderMode): string[];
export declare function releaseNames(pkgVersion: string): { shown: string; folder: string; tag: string; zxp: (platform: string) => string };
export declare function manifestVersionProblems(manifestXml: string, pkgVersion: string): string[];
export declare function bundledPathProblems(stage: string, buildRoot?: string | null): string[];
export declare const SIGN_IDENTITY_EXAMPLE: string;
export declare function signingIdentity(repo: string, env?: Record<string, string | undefined>): { identity: string; team: string; problem?: undefined } | { problem: string; identity?: undefined; team?: undefined };
