const STORAGE_PREFIX = "premiere-vfr-scanner:";

export interface LabelPreferences {
  enabled: boolean;
  labelIndex: number;
}

export function loadLabelPreferences(): LabelPreferences {
  try {
    const enabled = localStorage.getItem(STORAGE_PREFIX + "color-label-enabled");
    const index = localStorage.getItem(STORAGE_PREFIX + "selected-label-index");
    return {
      enabled: enabled === "true",
      labelIndex: index !== null ? parseInt(index, 10) : 15,
    };
  } catch {
    return { enabled: false, labelIndex: 15 };
  }
}

export function saveLabelPreferences(prefs: LabelPreferences): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + "color-label-enabled", String(prefs.enabled));
    localStorage.setItem(STORAGE_PREFIX + "selected-label-index", String(prefs.labelIndex));
  } catch {
    // Storage unavailable — silently ignore
  }
}
