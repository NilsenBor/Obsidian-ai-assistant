import { Notice, Plugin, type Editor } from "obsidian";
import { ChatHistoryStore } from "./history/chat-history-store";
import { ChatSummaryManager } from "./history/chat-summary-manager";
import { VaultIndex } from "./agent/vault-index";
import { readSettings } from "./settings/configuration";
import { AiAssistantSettingTab } from "./settings/settings-tab";
import {
  createDefaultSettings,
  type AiAssistantSettings,
  type ProviderType,
} from "./types";
import { PromptModal } from "./ui/prompt-modal";
import { ASSISTANT_VIEW_TYPE, AssistantView } from "./ui/assistant-view";

const API_KEY_SECRET_PREFIX = "ai-assistant-api-key";
const LEGACY_API_KEY_SECRET_ID = "ai-assistant-api-key";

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
    const { settings, legacyKey, needsMigration } = readSettings(await this.loadData());
    this.settings = settings;
    const { provider } = settings;

    const legacySecret =
      this.app.secretStorage.getSecret(LEGACY_API_KEY_SECRET_ID) ?? "";

    if (legacySecret.trim() && !this.getApiKey(provider)) {
      this.setApiKey(legacySecret, provider);
    }

    if (legacySecret) {
      this.app.secretStorage.setSecret(LEGACY_API_KEY_SECRET_ID, "");
    }

    if (legacyKey && !this.getApiKey(provider)) {
      this.setApiKey(legacyKey, provider);
    }

    if (needsMigration) await this.saveSettings();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
