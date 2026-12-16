import type { ProbeResult } from "./encode";

/** What the probe found on an Apple M1 Max (encoders only; see M1_MAX_PLAYBACK for the playback part of the test). */
export const M1_MAX: ProbeResult = {
  platform: "mac",
  machine: "Apple M1 Max",
  hardware: {
    prores: { encoder: "prores_videotoolbox", formats: ["10bit422"], maxWidth: 8192, maxHeight: 8192 },
    hevc: { encoder: "hevc_videotoolbox", formats: ["8bit420", "10bit420", "10bit422"], maxWidth: 8192, maxHeight: 8192 },
  },
  software: { prores: "prores_ks" },
};

/** The M1 Max as its stored test reads: every HEVC format the hardware made also played back in hardware. */
export const M1_MAX_PLAYBACK: ProbeResult = {
  ...M1_MAX,
  playback: { prores: { "10bit422": "hardware" }, hevc: { "8bit420": "hardware", "10bit420": "hardware", "10bit422": "hardware" } },
};
