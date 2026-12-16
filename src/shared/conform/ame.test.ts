import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { makePreset, presetName, PRORES_PRESET_DIR, PRORES_PRESET } from "./ame";
import { rateByLabel } from "./rates";

const req = createRequire(import.meta.url);
const fs = req("fs");
const BASE = `/Applications/Adobe Premiere Pro 2026/Adobe Premiere Pro 2026.app/Contents/MediaIO/systempresets/${PRORES_PRESET_DIR}/${PRORES_PRESET}`;

describe.skipIf(!fs.existsSync(BASE))("Media Encoder preset from Premiere 2026's own ProRes 422 preset", () => {
  it("sets rate, size, progressive, square pixels and matching off", () => {
    const spec = { width: 1090, height: 852, rate: rateByLabel("60")! };
    const x = makePreset(fs.readFileSync(BASE, "utf8"), { ...spec, name: presetName(spec) }, "11111111-2222-3333-4444-555555555555");
    expect(x).toContain("<PresetName>VFR Fixer ProRes 422 60p 1090x852</PresetName>");
    const block = (id: string) => x.match(new RegExp(`<ExporterParam [^>]*>(?:(?!</ExporterParam>)[\\s\\S])*<ParamIdentifier>${id}</ParamIdentifier>[\\s\\S]*?</ExporterParam>`))![0];
    expect(block("ADBEVideoFPS")).toContain("<ParamValue>4233600000</ParamValue>");
    expect(block("ADBEVideoWidth")).toContain("<ParamValue>1090</ParamValue>");
    expect(block("ADBEVideoHeight")).toContain("<ParamValue>852</ParamValue>");
    expect(x).toContain('Checksum="2374864269">AAAAAA==');
    expect(x).toContain("<PresetID>11111111-2222-3333-4444-555555555555</PresetID>");
  });
});

describe("Media Encoder preset errors", () => {
  it("refuses a base without the fields", () => {
    expect(() => makePreset("<x/>", { name: "n", width: 1, height: 1, rate: rateByLabel("30")! }, "id")).toThrow(/ADBEVideoMatchSource/);
  });
});
