export type ProviderType = "openai" | "anthropic" | "gemini";

export interface ProviderDefaults {
  baseUrl: string;
  model: string;
}

export const PROVIDER_LABELS: Record<ProviderType, string> = {
  openai: "OpenAI-compatible",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};

export const PROVIDER_DEFAULTS: Record<ProviderType, ProviderDefaults> = {
  openai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    model: "claude-3-5-sonnet-latest",
  },
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.0-flash",
  },
};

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

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  images?: string[];
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface ChatRequest {
  settings: AiAssistantSettings;
  apiKey: string;
  messages: ChatMessage[];
}
