import { describe, expect, it } from "vitest";
import { readSettings, updateModels } from "../src/settings/configuration";
import { resolveProviderRequest } from "../src/providers/endpoint";
import { createDefaultSettings, type ProviderType } from "../src/types";

function endpoint(provider: ProviderType, baseUrl: string, apiKey = "test") {
  const settings = createDefaultSettings();
  settings.provider = provider;
  settings.providers[provider].baseUrl = baseUrl;
  return resolveProviderRequest({ settings, apiKey, messages: [] }).url;
}

describe("provider profiles", () => {
  it("keeps a selected custom model and deduplicates malformed lists", () => {
    const { settings } = readSettings({
      provider: "gemini",
      providers: {
        gemini: {
          model: " custom ",
          models: [" one ", "one", null, 42, ""],
          baseUrl: " https://example.test/ ",
        },
      },
    });
    expect(settings.providers.gemini).toEqual({
      model: "custom",
      models: ["custom", "one"],
      baseUrl: "https://example.test/",
    });
  });

  it("retains the selection until removed and respects an explicitly cleared list", () => {
    const settings = createDefaultSettings();
    const profile = settings.providers.openai;
    updateModels(profile, "first\r\n second \nfirst");
    expect(profile.models).toEqual(["first", "second"]);
    profile.model = "second";
    updateModels(profile, "first\nsecond");
    expect(profile.model).toBe("second");
    updateModels(profile, "third");
    expect(profile.model).toBe("third");
    updateModels(profile, "");
    expect(readSettings(settings).settings.providers.openai.models).toEqual([]);
    expect(() => resolveProviderRequest({ settings, apiKey: "", messages: [] }))
      .toThrow("Set a model");
  });

  it("ignores invalid provider names and isolates default arrays", () => {
    const { settings } = readSettings({ provider: "constructor", requestRetries: -1 });
    expect(settings.provider).toBe("openai");
    expect(settings.requestRetries).toBe(2);
    settings.providers.openai.models.push("custom");
    expect(createDefaultSettings().providers.openai.models).not.toContain("custom");
  });

  it("accepts local OpenAI endpoints without a key and keeps query parameters", () => {
    expect(endpoint("openai", "http://localhost:8080/v1/?version=1", ""))
      .toBe("http://localhost:8080/v1/chat/completions?version=1");
  });

  it("handles full endpoints and versioned paths", () => {
    expect(endpoint("anthropic", "https://example.test/v1/messages/?x=2"))
      .toBe("https://example.test/v1/messages?x=2");
    expect(endpoint("anthropic", "https://example.test/proxy/v1/"))
      .toBe("https://example.test/proxy/v1/messages");
    expect(endpoint("gemini", "https://example.test/models/custom:generateContent?x=2"))
      .toBe("https://example.test/models/custom:streamGenerateContent?x=2&alt=sse");
  });

  it("uses the selected provider's default URL and key policy", () => {
    expect(endpoint("gemini", "")).toContain("https://generativelanguage.googleapis.com/");
    expect(() => endpoint("anthropic", "", " ")).toThrow("Set an API key");
    expect(() => endpoint("gemini", "", "")).toThrow("Set an API key");
    expect(() => endpoint("openai", "file:///invalid")).toThrow("base URL");
  });
});
