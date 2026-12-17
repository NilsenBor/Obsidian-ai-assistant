import { PROVIDER_DEFAULTS, type ProviderType } from "./provider";

export interface AiAssistantSettings {
  provider: ProviderType;
  baseUrl: string;
  model: string;
  systemPrompt: string;
  rules: string;
  supportsImages: boolean;
}

export const DEFAULT_SETTINGS: AiAssistantSettings = {
  provider: "openai",
  baseUrl: PROVIDER_DEFAULTS.openai.baseUrl,
  model: PROVIDER_DEFAULTS.openai.model,
  systemPrompt:
    "You are a writing assistant embedded in Obsidian. Improve the user's text while preserving its meaning, language, and Markdown formatting.",
  rules:
    "Return only the resulting text unless the user asks for an explanation. Keep the user's language unless they ask for a translation.",
  supportsImages: true,
};
