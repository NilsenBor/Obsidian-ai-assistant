import {
  createDefaultSettings,
  isProviderType,
  PROVIDER_TYPES,
  type AiAssistantSettings,
  type ProviderProfile,
} from "../types";

export const NUMBER_LIMITS = {
  requestTimeoutSeconds: { min: 1, step: 1 },
  requestRetries: { min: 0, step: 1 },
  contextWindowTokens: { min: 1000, step: 1000 },
  maxSnapshotSizeKb: { min: 64, step: 64 },
  maxHistorySizeMb: { min: 1, step: 1 },
};

export type NumberSetting = keyof typeof NUMBER_LIMITS;

export function normalizeNumber(key: NumberSetting, value: number): number {
  return Math.max(NUMBER_LIMITS[key].min, Math.round(value));
}

export function normalizeModels(values: unknown[]): string[] {
  const models = values
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set(models)];
}

export function updateModels(profile: ProviderProfile, value: string): void {
  profile.models = normalizeModels(value.split(/\r?\n/));
  if (!profile.models.includes(profile.model)) {
    profile.model = profile.models[0] ?? "";
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function readProfile(raw: unknown, defaults: ProviderProfile): ProviderProfile {
  const data = record(raw);
  const models = Array.isArray(data.models)
    ? normalizeModels(data.models)
    : defaults.models;
  const selected = typeof data.model === "string" ? data.model.trim() : "";
  if (selected && !models.includes(selected)) models.unshift(selected);

  return {
    baseUrl: typeof data.baseUrl === "string" ? data.baseUrl.trim() : defaults.baseUrl,
    model: selected || models[0] || "",
    models,
  };
}

export function readSettings(raw: unknown) {
  const data = record(raw);
  const settings: AiAssistantSettings = createDefaultSettings();
  if (isProviderType(data.provider)) settings.provider = data.provider;
  const profiles = record(data.providers);

  for (const provider of PROVIDER_TYPES) {
    const legacy = !data.providers && settings.provider === provider;
    settings.providers[provider] = readProfile(
      legacy ? data : profiles[provider],
      settings.providers[provider],
    );
  }

  if (typeof data.systemPrompt === "string") settings.systemPrompt = data.systemPrompt;
  if (typeof data.rules === "string") settings.rules = data.rules;
  if (typeof data.supportsImages === "boolean") settings.supportsImages = data.supportsImages;

  for (const key of Object.keys(NUMBER_LIMITS) as NumberSetting[]) {
    const value = data[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (value < 0 || (value === 0 && NUMBER_LIMITS[key].min > 0)) continue;
    settings[key] = normalizeNumber(key, value);
  }

  return {
    settings,
    legacyKey: typeof data.apiKey === "string" ? data.apiKey.trim() : "",
    needsMigration: Boolean(raw) &&
      (!data.providers || "apiKey" in data || "baseUrl" in data || "model" in data),
  };
}
