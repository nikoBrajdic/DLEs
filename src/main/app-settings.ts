/**
 * User preferences under Electron userData (survives restarts).
 * Packaged games.json stays the full catalog; this only disables entries.
 */
import fs from "fs";
import path from "path";
import { app } from "electron";

export type AppSettings = {
  disabledGameIds: string[];
};

const DEFAULTS: AppSettings = {
  disabledGameIds: [],
};

function settingsPath(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

export function loadAppSettings(): AppSettings {
  try {
    const file = settingsPath();
    if (!fs.existsSync(file)) return { ...DEFAULTS, disabledGameIds: [] };
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<AppSettings>;
    const ids = Array.isArray(raw.disabledGameIds)
      ? raw.disabledGameIds.filter((id): id is string => typeof id === "string")
      : [];
    return { disabledGameIds: [...new Set(ids)] };
  } catch {
    return { ...DEFAULTS, disabledGameIds: [] };
  }
}

export function saveAppSettings(settings: AppSettings): AppSettings {
  const cleaned: AppSettings = {
    disabledGameIds: [...new Set(settings.disabledGameIds.filter(Boolean))],
  };
  const file = settingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cleaned, null, 2), "utf8");
  return cleaned;
}

export function setDisabledGameIds(ids: string[]): AppSettings {
  return saveAppSettings({ disabledGameIds: ids });
}
