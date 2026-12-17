import { Notice, Plugin, type Editor } from "obsidian";
import { ChatHistoryStore } from "./history/chat-history-store";
import { AiAssistantSettingTab } from "./settings/settings-tab";
import { DEFAULT_SETTINGS, type AiAssistantSettings } from "./types";
import { PromptModal } from "./ui/prompt-modal";
import { ASSISTANT_VIEW_TYPE, AssistantView } from "./ui/assistant-view";

const API_KEY_SECRET_ID = "ai-assistant-api-key";

type StoredSettings = Partial<AiAssistantSettings> & { apiKey?: string };

export default class AiAssistantPlugin extends Plugin {
  settings: AiAssistantSettings = { ...DEFAULT_SETTINGS };
  history: ChatHistoryStore = new ChatHistoryStore(this.app, (message) => {
    new Notice(message);
  });

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new AiAssistantSettingTab(this.app, this));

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

  getApiKey(): string {
    return this.app.secretStorage.getSecret(API_KEY_SECRET_ID) ?? "";
  }

  setApiKey(value: string): void {
    this.app.secretStorage.setSecret(API_KEY_SECRET_ID, value.trim());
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
    const { apiKey: legacyApiKey, ...rest } = data ?? {};
    this.settings = { ...DEFAULT_SETTINGS, ...rest };

    if (
      typeof legacyApiKey === "string" &&
      legacyApiKey.trim() &&
      !this.getApiKey()
    ) {
      this.setApiKey(legacyApiKey);
    }

    if (data && "apiKey" in data) {
      await this.saveSettings();
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
