import { PROVIDERS, type ChatRequest } from "../types";

export interface ProviderRequest extends ChatRequest {
  url: string;
  model: string;
}

export function resolveProviderRequest(request: ChatRequest): ProviderRequest {
  const { provider, providers } = request.settings;
  const defaults = PROVIDERS[provider];
  const profile = providers[provider];
  const model = profile.model.trim();
  const apiKey = request.apiKey.trim();
  if (!model) throw new Error("Set a model in Settings → AI Assistant.");
  if (!apiKey && defaults.requiresKey) {
    throw new Error("Set an API key in Settings → AI Assistant.");
  }

  const base = profile.baseUrl.trim() || defaults.baseUrl;
  let url: URL;
  try {
    url = new URL(base);
  } catch (cause) {
    throw new Error("Set a valid base URL in Settings → AI Assistant.", { cause });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Set an HTTP or HTTPS base URL in Settings → AI Assistant.");
  }
  const path = url.pathname.replace(/\/+$/, "");
  switch (provider) {
    case "openai":
      url.pathname = path.endsWith("/chat/completions")
        ? path
        : `${path}/chat/completions`;
      break;
    case "anthropic":
      url.pathname = path.endsWith("/messages")
        ? path
        : `${path}${path.endsWith("/v1") ? "" : "/v1"}/messages`;
      break;
    case "gemini": {
      if (/:(streamGenerateContent|generateContent)$/.test(path)) {
        url.pathname = path.replace(/:generateContent$/, ":streamGenerateContent");
      } else {
        const version = /\/v1(beta)?$/.test(path) ? "" : "/v1beta";
        const name = model.replace(/^models\//, "");
        url.pathname = `${path}${version}/models/${name}:streamGenerateContent`;
      }
      url.searchParams.set("alt", "sse");
      break;
    }
  }
  return { ...request, model, apiKey, url: url.href };
}
