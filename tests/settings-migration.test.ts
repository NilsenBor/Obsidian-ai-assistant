import { describe, expect, it } from "vitest";
import AiAssistantPlugin from "../src/main";
import { createDefaultSettings } from "../src/types";

function createPlugin(secrets: Map<string, string>) {
  const app = {
    secretStorage: {
      getSecret(id: string) {
        return secrets.get(id) ?? null;
      },
      setSecret(id: string, value: string) {
        if (value) {
          secrets.set(id, value);
        } else {
          secrets.delete(id);
        }
      },
    },
  } as any;

  return new AiAssistantPlugin(app, {} as any);
}

describe("settings migration", () => {
  it("moves legacy flat settings and single secret to provider profiles", async () => {
    const secrets = new Map<string, string>([
      ["ai-assistant-api-key", "legacy-secret"],
    ]);
    const plugin = createPlugin(secrets);
    let saved: any = null;

    plugin.loadData = async () => ({
      provider: "anthropic",
      baseUrl: "https://custom.example",
      model: "claude-custom",
      systemPrompt: "old system",
      rules: "old rules",
      supportsImages: false,
      apiKey: "plaintext-key",
    });
    plugin.saveData = async (data: any) => {
      saved = data;
    };

    await plugin.loadSettings();

    expect(plugin.settings.provider).toBe("anthropic");
    expect(plugin.settings.providers.anthropic).toMatchObject({
      baseUrl: "https://custom.example",
      model: "claude-custom",
    });
    expect(plugin.settings.providers.anthropic.models).toContain(
      "claude-custom",
    );
    expect(plugin.settings.systemPrompt).toBe("old system");
    expect(plugin.settings.rules).toBe("old rules");
    expect(plugin.settings.supportsImages).toBe(false);
    expect(plugin.getApiKey("anthropic")).toBe("legacy-secret");
    expect(secrets.has("ai-assistant-api-key")).toBe(false);
    expect(saved.providers).toBeDefined();
    expect(saved.baseUrl).toBeUndefined();
    expect(saved.model).toBeUndefined();
    expect(saved.apiKey).toBeUndefined();
    expect(plugin.settings.requestTimeoutSeconds).toBe(120);
    expect(plugin.settings.requestRetries).toBe(2);
    expect(plugin.settings.contextWindowTokens).toBe(24000);
    expect(plugin.settings.maxSnapshotSizeKb).toBe(512);
    expect(plugin.settings.maxHistorySizeMb).toBe(4);
  });

  it("keeps stored provider profiles and per-provider keys", async () => {
    const secrets = new Map<string, string>([
      ["ai-assistant-api-key-openai", "openai-key"],
      ["ai-assistant-api-key-gemini", "gemini-key"],
    ]);
    const plugin = createPlugin(secrets);
    const stored = createDefaultSettings();
    stored.provider = "gemini";
    stored.providers.gemini = {
      baseUrl: "https://gemini.example",
      model: "gemini-custom",
      models: ["gemini-a", "gemini-custom"],
    };
    stored.systemPrompt = "new system";
    stored.rules = "new rules";
    stored.supportsImages = false;
    stored.requestTimeoutSeconds = 45;
    stored.requestRetries = 4;
    stored.contextWindowTokens = 64000;
    stored.maxSnapshotSizeKb = 256;
    stored.maxHistorySizeMb = 8;

    let saved = false;
    plugin.loadData = async () => stored;
    plugin.saveData = async () => {
      saved = true;
    };

    await plugin.loadSettings();

    expect(plugin.settings.provider).toBe("gemini");
    expect(plugin.settings.providers.gemini).toEqual(stored.providers.gemini);
    expect(plugin.settings.systemPrompt).toBe("new system");
    expect(plugin.settings.rules).toBe("new rules");
    expect(plugin.settings.supportsImages).toBe(false);
    expect(plugin.settings.requestTimeoutSeconds).toBe(45);
    expect(plugin.settings.requestRetries).toBe(4);
    expect(plugin.settings.contextWindowTokens).toBe(64000);
    expect(plugin.settings.maxSnapshotSizeKb).toBe(256);
    expect(plugin.settings.maxHistorySizeMb).toBe(8);
    expect(plugin.getApiKey("openai")).toBe("openai-key");
    expect(plugin.getApiKey("gemini")).toBe("gemini-key");
    expect(plugin.getApiKey("anthropic")).toBe("");
    expect(saved).toBe(false);
  });
});
