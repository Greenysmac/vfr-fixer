/**
 * MediaInfo engine for VFR detection.
 * Runs in CEP's Node.js runtime using mediainfo.js WASM module.
 */

import { MediaInfoResult } from "../../shared/types";
import { classifyMediaInfo, normalizeTracks } from "../../shared/utils";

/**
 * Get the Node.js require function in CEP's environment.
 * vite-cep-plugin copies node_modules to dist/cep/node_modules and injects
 * a require polyfill. For package requires, we need cep_node.require which
 * resolves from the extension's node_modules directory.
 */
function getNodeRequire(): ((module: string) => any) | null {
  const w = typeof window !== "undefined" ? (window as any) : null;
  if (!w) return null;
  
  // cep_node.require is the Node.js require that resolves from the extension folder
  if (typeof w.cep_node !== "undefined" && typeof w.cep_node.require === "function") {
    return w.cep_node.require;
  }
  // Fallback: window.require set up by the polyfill
  if (typeof w.require === "function") {
    return w.require;
  }
  return null;
}

export interface MediaInfoEngine {
  initialize(): Promise<void>;
  analyzePath(filePath: string): Promise<MediaInfoResult>;
  scanPaths(
    paths: string[],
    onProgress?: (done: number, total: number) => void
  ): Promise<Map<string, MediaInfoResult>>;
  dispose(): void;
}

/**
 * Create a MediaInfo engine instance.
 * Uses Node.js require() to load mediainfo.js WASM module.
 */
export function createMediaInfoEngine(): MediaInfoEngine {
  let mediainfo: any = null;
  const nodeRequire = getNodeRequire();
  // The one MediaInfo instance can run one analysis at a time: an overlapping call is rejected and can reset the
  // parser that is still running. Every analysis (a scan, a refresh, the hardware probe) waits its turn here.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job);
    tail = run.then(() => undefined, () => undefined);
    return run;
  };

  return {
    async initialize(): Promise<void> {
      if (!nodeRequire) {
        throw new Error("Node.js require not available in this environment");
      }
      // mediainfo.js 0.3 exports { default, mediaInfoFactory } from its CJS
      // build; older builds exported the factory itself.
      const mod = nodeRequire("mediainfo.js");
      const factory =
        typeof mod === "function" ? mod : mod.mediaInfoFactory || mod.default;
      if (typeof factory !== "function") {
        throw new Error("mediainfo.js factory not found");
      }
      mediainfo = await factory({ format: "JSON" });
    },

    analyzePath(filePath: string): Promise<MediaInfoResult> {
      return inTurn(() => analyzeNow(filePath));
    },

    async scanPaths(
      paths: string[],
      onProgress?: (done: number, total: number) => void
    ): Promise<Map<string, MediaInfoResult>> {
      const results = new Map<string, MediaInfoResult>();

      for (let i = 0; i < paths.length; i++) {
        const result = await this.analyzePath(paths[i]);
        results.set(paths[i], result);
        if (onProgress) onProgress(i + 1, paths.length);
      }

      return results;
    },

    dispose(): void {
      if (mediainfo && typeof mediainfo.close === "function") {
        mediainfo.close();
      }
      mediainfo = null;
    },
  };

  async function analyzeNow(filePath: string): Promise<MediaInfoResult> {
    {
      if (!mediainfo) {
        return {
          path: filePath,
          isTargetType: false,
          mediaKind: "other",
          isVfr: false,
          vfrReasons: [],
          videoTrackCount: 0,
          audioTrackCount: 0,
          frameRate: null,
          error: "MediaInfo engine not initialized",
        };
      }

      let fd: number | null = null;
      try {
        // Read only the chunks MediaInfo asks for, so a multi-GB camera or
        // screen recording never has to fit in the panel's memory.
        const fs = nodeRequire!("fs");
        fd = fs.openSync(filePath, "r");
        const fileSize: number = fs.fstatSync(fd).size;

        const result = await mediainfo.analyzeData(
          () => fileSize,
          (chunkSize: number, offset: number) => {
            const length = Math.max(0, Math.min(chunkSize, fileSize - offset));
            const chunk = new Uint8Array(length);
            if (length > 0) fs.readSync(fd, chunk, 0, length, offset);
            return chunk;
          }
        );

        const parsed = JSON.parse(result);
        const tracks = normalizeTracks(parsed);
        const classification = classifyMediaInfo(tracks);

        return {
          ...classification,
          path: filePath,
        };
      } catch (e: any) {
        return {
          path: filePath,
          isTargetType: false,
          mediaKind: "other",
          isVfr: false,
          vfrReasons: [],
          videoTrackCount: 0,
          audioTrackCount: 0,
          frameRate: null,
          error: e.message || String(e),
        };
      } finally {
        if (fd !== null) {
          try { nodeRequire!("fs").closeSync(fd); } catch (_) {}
        }
      }
    }
  }
}
