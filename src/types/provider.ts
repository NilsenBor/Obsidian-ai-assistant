export interface ProviderProfile {
  baseUrl: string;
  model: string;
  models: string[];
}

export const PROVIDERS = {
  openai: {
    requiresKey: false,
    label: "OpenAI-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  anthropic: {
    requiresKey: true,
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-3-5-sonnet-latest",
  },
  gemini: {
    requiresKey: true,
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.0-flash",
  },
} as const;

export type ProviderType = keyof typeof PROVIDERS;
export const PROVIDER_TYPES = Object.keys(PROVIDERS) as ProviderType[];

export function isProviderType(value: unknown): value is ProviderType {
  return typeof value === "string" && Object.hasOwn(PROVIDERS, value);
}

export function mapProfiles(
  create: (provider: ProviderType) => ProviderProfile,
): Record<ProviderType, ProviderProfile> {
  const profiles = {} as Record<ProviderType, ProviderProfile>;
  for (const provider of PROVIDER_TYPES) profiles[provider] = create(provider);
  return profiles;
}
