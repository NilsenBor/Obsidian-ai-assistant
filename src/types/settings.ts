import {
  PROVIDERS,
  mapProfiles,
  type ProviderProfile,
  type ProviderType,
} from "./provider";

export interface AiAssistantSettings {
  provider: ProviderType;
  providers: Record<ProviderType, ProviderProfile>;
  systemPrompt: string;
  rules: string;
  supportsImages: boolean;
  requestTimeoutSeconds: number;
  requestRetries: number;
  contextWindowTokens: number;
  maxSnapshotSizeKb: number;
  maxHistorySizeMb: number;
}

const DEFAULT_SYSTEM_PROMPT =
  "You are a writing assistant embedded in Obsidian. Improve the user's text while preserving its meaning, language, and Markdown formatting.";
const DEFAULT_RULES =
  "Return only the resulting text unless the user asks for an explanation. Keep the user's language unless they ask for a translation.";

export function snapshotSettings(settings: AiAssistantSettings): AiAssistantSettings {
  return {
    ...settings,
    providers: mapProfiles((provider) => {
      const profile = settings.providers[provider];
      return { ...profile, models: [...profile.models] };
    }),
  };
}

export function createDefaultSettings(): AiAssistantSettings {
  return {
    provider: "openai",
    providers: mapProfiles((provider) => {
      const { baseUrl, model } = PROVIDERS[provider];
      return { baseUrl, model, models: [model] };
    }),
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    rules: DEFAULT_RULES,
    supportsImages: true,
    requestTimeoutSeconds: 120,
    requestRetries: 2,
    contextWindowTokens: 24000,
    maxSnapshotSizeKb: 512,
    maxHistorySizeMb: 4,
  };
}
