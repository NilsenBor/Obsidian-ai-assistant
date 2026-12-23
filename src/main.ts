import { Notice, Plugin, type Editor } from "obsidian";
import { ChatHistoryStore } from "./history/chat-history-store";
import { ChatSummaryManager } from "./history/chat-summary-manager";
import { VaultIndex } from "./agent/vault-index";
import { AiAssistantSettingTab } from "./settings/settings-tab";
import {
  PROVIDER_TYPES,
  createDefaultSettings,
  type AiAssistantSettings,
  type ProviderProfile,
  type ProviderType,
} from "./types";
import { PromptModal } from "./ui/prompt-modal";
import { ASSISTANT_VIEW_TYPE, AssistantView } from "./ui/assistant-view";

const API_KEY_SECRET_PREFIX = "ai-assistant-api-key";
const LEGACY_API_KEY_SECRET_ID = "ai-assistant-api-key";

type StoredSettings = Partial<Omit<AiAssistantSettings, "providers">> & {
  providers?: Partial<Record<ProviderType, Partial<ProviderProfile>>>;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
};

export default class AiAssistantPlugin extends Plugin {
  settings: AiAssistantSettings = createDefaultSettings();
  history: ChatHistoryStore = new ChatHistoryStore(
    this.app,
    (message) => {
      new Notice(message);
    },
    () => this.settings.maxHistorySizeMb * 1024 * 1024,
  );
  chatSummaries: ChatSummaryManager = new ChatSummaryManager({
    app: this.app,
    history: this.history,
    getSettings: () => this.settings,
    getApiKey: () => this.getApiKey(),
    onError: (message) => {
      new Notice(message);
    },
  });
  vaultIndex: VaultIndex = new VaultIndex(this.app);

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new AiAssistantSettingTab(this.app, this));

    this.registerEvent(
      this.app.vault.on("create", (file) => {
        void this.vaultIndex.onFileChanged(file);
      }),
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        void this.vaultIndex.onFileChanged(file);
      }),
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.vaultIndex.onFileDeleted(file);
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        void this.vaultIndex.onFileRenamed(file, oldPath);
      }),
    );

    this.registerView(
      ASSISTANT_VIEW_TYPE,
      (leaf) => new AssistantView(leaf, this),
    );

    this.addRibbonIcon("sparkles", "Open AI Assistant", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open-assistant",
      name: "Open assistant",
      callback: () => {
        void this.activateView();
      },
    });

    this.addCommand({
      id: "prompt-about-selection",
      name: "Prompt about selection…",
      editorCallback: (editor: Editor) => {
        new PromptModal(this.app, this, editor, editor.getSelection()).open();
      },
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        if (!editor.getSelection().trim()) {
          return;
        }

        menu.addItem((item) => {
          item
            .setTitle("AI: improve text…")
            .setIcon("sparkles")
            .onClick(() => {
              new PromptModal(
                this.app,
                this,
                editor,
                editor.getSelection(),
              ).open();
            });
        });
      }),
    );
  }

  onunload(): void {
    this.history.flush();
    this.app.workspace.detachLeavesOfType(ASSISTANT_VIEW_TYPE);
  }

  getApiKey(provider: ProviderType = this.settings.provider): string {
    return (
      this.app.secretStorage.getSecret(this.getApiKeySecretId(provider)) ?? ""
    );
  }

  setApiKey(
    value: string,
    provider: ProviderType = this.settings.provider,
  ): void {
    this.app.secretStorage.setSecret(
      this.getApiKeySecretId(provider),
      value.trim(),
    );
  }

  private getApiKeySecretId(provider: ProviderType): string {
    return `${API_KEY_SECRET_PREFIX}-${provider}`;
  }

  private async activateView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(ASSISTANT_VIEW_TYPE);
    let leaf = existing[0];

    if (!leaf) {
      const rightLeaf = this.app.workspace.getRightLeaf(false);

      if (!rightLeaf) {
        new Notice("Could not open the right sidebar.");
        return;
      }

      leaf = rightLeaf;
      await leaf.setViewState({ type: ASSISTANT_VIEW_TYPE, active: true });
    }

    await this.app.workspace.revealLeaf(leaf);
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as StoredSettings | null;
    const defaults = createDefaultSettings();
    const provider = this.isProviderType(data?.provider)
      ? data.provider
      : defaults.provider;
    const providers = this.buildProviderProfiles(data, defaults, provider);

    this.settings = {
      provider,
      providers,
      systemPrompt:
        typeof data?.systemPrompt === "string"
          ? data.systemPrompt
          : defaults.systemPrompt,
      rules: typeof data?.rules === "string" ? data.rules : defaults.rules,
      supportsImages:
        typeof data?.supportsImages === "boolean"
          ? data.supportsImages
          : defaults.supportsImages,
      requestTimeoutSeconds:
        typeof data?.requestTimeoutSeconds === "number" &&
        Number.isFinite(data.requestTimeoutSeconds) &&
        data.requestTimeoutSeconds > 0
          ? Math.max(1, data.requestTimeoutSeconds)
          : defaults.requestTimeoutSeconds,
      requestRetries:
        typeof data?.requestRetries === "number" &&
        Number.isFinite(data.requestRetries) &&
        data.requestRetries >= 0
          ? Math.floor(data.requestRetries)
          : defaults.requestRetries,
      contextWindowTokens:
        typeof data?.contextWindowTokens === "number" &&
        Number.isFinite(data.contextWindowTokens) &&
        data.contextWindowTokens > 0
          ? Math.max(1000, Math.floor(data.contextWindowTokens))
          : defaults.contextWindowTokens,
      maxSnapshotSizeKb:
        typeof data?.maxSnapshotSizeKb === "number" &&
        Number.isFinite(data.maxSnapshotSizeKb) &&
        data.maxSnapshotSizeKb > 0
          ? Math.max(64, Math.floor(data.maxSnapshotSizeKb))
          : defaults.maxSnapshotSizeKb,
      maxHistorySizeMb:
        typeof data?.maxHistorySizeMb === "number" &&
        Number.isFinite(data.maxHistorySizeMb) &&
        data.maxHistorySizeMb > 0
          ? Math.max(1, Math.floor(data.maxHistorySizeMb))
          : defaults.maxHistorySizeMb,
    };

    const legacySecret =
      this.app.secretStorage.getSecret(LEGACY_API_KEY_SECRET_ID) ?? "";

    if (legacySecret.trim() && !this.getApiKey(provider)) {
      this.setApiKey(legacySecret, provider);
    }

    if (legacySecret) {
      this.app.secretStorage.setSecret(LEGACY_API_KEY_SECRET_ID, "");
    }

    const legacyPlaintextKey =
      typeof data?.apiKey === "string" ? data.apiKey.trim() : "";

    if (legacyPlaintextKey && !this.getApiKey(provider)) {
      this.setApiKey(legacyPlaintextKey, provider);
    }

    if (data && this.needsSettingsMigration(data)) {
      await this.saveSettings();
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private isProviderType(value: unknown): value is ProviderType {
    return (
      typeof value === "string" &&
      (PROVIDER_TYPES as string[]).includes(value)
    );
  }

  private buildProviderProfiles(
    data: StoredSettings | null,
    defaults: AiAssistantSettings,
    activeProvider: ProviderType,
  ): Record<ProviderType, ProviderProfile> {
    const providers = { ...defaults.providers };

    if (!data?.providers) {
      if (
        typeof data?.baseUrl === "string" ||
        typeof data?.model === "string"
      ) {
        const base = defaults.providers[activeProvider];
        const model =
          typeof data.model === "string" && data.model.trim()
            ? data.model.trim()
            : base.model;
        let models = [...base.models];

        if (model && !models.includes(model)) {
          models = [model, ...models];
        }

        providers[activeProvider] = {
          baseUrl:
            typeof data.baseUrl === "string" && data.baseUrl.trim()
              ? data.baseUrl
              : base.baseUrl,
          model,
          models,
        };
      }

      return providers;
    }

    for (const provider of PROVIDER_TYPES) {
      const stored = data.providers[provider];

      if (!stored) {
        continue;
      }

      const base = defaults.providers[provider];
      const baseUrl =
        typeof stored.baseUrl === "string" ? stored.baseUrl : base.baseUrl;
      const model =
        typeof stored.model === "string" ? stored.model : base.model;
      const rawModels = Array.isArray(stored.models)
        ? stored.models
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
        : base.models;
      let models = [...new Set(rawModels)];

      if (!models.length) {
        models = [...base.models];
      }

      if (model && !models.includes(model)) {
        models = [model, ...models];
      }

      providers[provider] = {
        baseUrl,
        model,
        models,
      };
    }

    return providers;
  }

  private needsSettingsMigration(data: StoredSettings): boolean {
    return (
      !data.providers ||
      "apiKey" in data ||
      "baseUrl" in data ||
      "model" in data
    );
  }
}
