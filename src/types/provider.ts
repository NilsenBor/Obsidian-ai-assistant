export type ProviderType = "openai" | "anthropic" | "gemini";

export const PROVIDER_TYPES: ProviderType[] = [
  "openai",
  "anthropic",
  "gemini",
];

export interface ProviderProfile {
  baseUrl: string;
  model: string;
  models: string[];
}

export const PROVIDER_LABELS: Record<ProviderType, string> = {
  openai: "OpenAI-compatible",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};

export const PROVIDER_DEFAULTS: Record<ProviderType, ProviderProfile> = {
  openai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    models: ["gpt-4o-mini"],
  },
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    model: "claude-3-5-sonnet-latest",
    models: ["claude-3-5-sonnet-latest"],
  },
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.0-flash",
    models: ["gemini-2.0-flash"],
  },
};
