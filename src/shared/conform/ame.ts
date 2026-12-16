/**
 * Send to Media Encoder (the free path the developer offers but doesn't support).
 * Media Encoder 2026 and 2027 conform correctly with a
 * preset at the clip's own rate and size, all source matching off; its stock
 * match-source presets pick the average rate (seen in testing).
 *
 * The preset is made per clip from Premiere's own system preset (it ships the
 * same .epr files Media Encoder does), the way a preset script did in testing:
 * matching off (the mask pair copied from Adobe's own presets), width,
 * height, rate in ticks, progressive, square pixels.
 */
import type { TraditionalRate } from "./rates";
import { ticksPerFrame } from "./rates";

export const PRORES_PRESET_DIR = "3F3F3F3F_4D6F6F56";
export const PRORES_PRESET = "Apple ProRes 422.epr";

export interface PresetSpec {
  name: string;
  width: number;
  height: number;
  rate: TraditionalRate;
}

/** Media Encoder's "match nothing" source-matching mask and its checksum. */
const MATCH_NOTHING = { checksum: "2374864269", data: "AAAAAA==" };

function setParam(xml: string, ident: string, value: string | number | null, arb?: { checksum: string; data: string }): { xml: string; hit: boolean } {
  let hit = false;
  const out = xml.replace(/<ExporterParam [^>]*>[\s\S]*?<\/ExporterParam>/g, (b) => {
    if (b.indexOf(`<ParamIdentifier>${ident}</ParamIdentifier>`) < 0) return b;
    hit = true;
    let r = b;
    if (value !== null) {
      r = r.indexOf("<ParamValue>") >= 0
        ? r.replace(/<ParamValue>[^<]*<\/ParamValue>/, `<ParamValue>${value}</ParamValue>`)
        : r.replace("<ParamIdentifier>", `<ParamValue>${value}</ParamValue>\n\t\t<ParamIdentifier>`);
    }
    if (arb) {
      r = r.replace(/<ParamArbData Encoding="base64" Checksum="\d+">[^<]*<\/ParamArbData>/,
        `<ParamArbData Encoding="base64" Checksum="${arb.checksum}">${arb.data}</ParamArbData>`);
    }
    return r;
  });
  return { xml: out, hit };
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A preset for one clip, from a system preset's text. Throws if the base doesn't have every field. */
export function makePreset(base: string, spec: PresetSpec, presetId: string): string {
  let x = base;
  const steps: Array<[string, string | number | null, { checksum: string; data: string } | undefined]> = [
    ["ADBEVideoMatchSource", null, MATCH_NOTHING],
    ["ADBEVideoWidth", spec.width, undefined],
    ["ADBEVideoHeight", spec.height, undefined],
    ["ADBEVideoFPS", ticksPerFrame(spec.rate), undefined],
    ["ADBEVideoFieldType", 0, undefined],
    ["ADBEVideoAspect", "1,1", undefined],
  ];
  for (const [id, v, arb] of steps) {
    const r = setParam(x, id, v, arb);
    if (!r.hit) throw new Error(`The Media Encoder preset has no ${id}.`);
    x = r.xml;
  }
  x = x.replace(/<PresetName>[\s\S]*?<\/PresetName>/, `<PresetName>${xmlEscape(spec.name)}</PresetName>`);
  x = x.replace(/<PresetComments>[\s\S]*?<\/PresetComments>/, "<PresetComments>VFR Fixer: constant frame rate conform</PresetComments>");
  x = x.replace(/<PresetID>[^<]*<\/PresetID>/, `<PresetID>${presetId}</PresetID>`);
  x = x.replace(/<FolderDisplayPath>[^<]*<\/FolderDisplayPath>/, "<FolderDisplayPath></FolderDisplayPath>");
  return x;
}

export function presetName(spec: Omit<PresetSpec, "name">): string {
  return `VFR Fixer ProRes 422 ${spec.rate.label}p ${spec.width}x${spec.height}`;
}
