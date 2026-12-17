import { App, PluginSettingTab, Setting } from "obsidian";
import type AiAssistantPlugin from "../main";
import {
  PROVIDER_DEFAULTS,
  PROVIDER_LABELS,
  type ProviderType,
} from "../types";

export class AiAssistantSettingTab extends PluginSettingTab {
  plugin: AiAssistantPlugin;

  constructor(app: App, plugin: AiAssistantPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Connection").setHeading();

    new Setting(containerEl)
      .setName("API provider")
      .setDesc("The request format used by the API.")
      .addDropdown((dropdown) => {
        for (const [value, label] of Object.entries(PROVIDER_LABELS)) {
          dropdown.addOption(value, label);
        }

        dropdown
          .setValue(this.plugin.settings.provider)
          .onChange(async (value) => {
            const previous = this.plugin.settings.provider;
            this.plugin.settings.provider = value as ProviderType;
            this.applyProviderDefaults(previous);
            await this.plugin.saveSettings();
            this.display();
          });
      });

    new Setting(containerEl)
      .setName("API key")
      .setDesc(
        "Stored in Obsidian's encrypted secret storage, not in the plugin data file. Leave empty for local models that do not require a key.",
      )
      .addText((text) => {
        text.inputEl.type = "password";
        text
          .setPlaceholder("sk-...")
          .setValue(this.plugin.getApiKey())
          .onChange((value) => {
            this.plugin.setApiKey(value);
          });
      });

    new Setting(containerEl)
      .setName("Base URL")
      .setDesc("The API endpoint. Switching providers fills in the default URL.")
      .addText((text) => {
        text
          .setPlaceholder("https://api.openai.com/v1")
          .setValue(this.plugin.settings.baseUrl)
          .onChange(async (value) => {
            this.plugin.settings.baseUrl = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Model")
      .setDesc("The model name sent to the API.")
      .addText((text) => {
        text
          .setPlaceholder("gpt-4o-mini")
          .setValue(this.plugin.settings.model)
          .onChange(async (value) => {
            this.plugin.settings.model = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl).setName("Instructions").setHeading();

    new Setting(containerEl)
      .setName("System prompt")
      .setDesc("The assistant's role and default behavior.")
      .setClass("ai-assistant-setting-full")
      .addTextArea((text) => {
        text.inputEl.rows = 5;
        text.inputEl.addClass("ai-assistant-setting-textarea");
        text
          .setPlaceholder("You are a writing assistant...")
          .setValue(this.plugin.settings.systemPrompt)
          .onChange(async (value) => {
            this.plugin.settings.systemPrompt = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Rules")
      .setDesc(
        "Extra constraints appended to the system prompt. For example: return only the edited text and keep the original language.",
      )
      .setClass("ai-assistant-setting-full")
      .addTextArea((text) => {
        text.inputEl.rows = 4;
        text.inputEl.addClass("ai-assistant-setting-textarea");
        text
          .setPlaceholder("Return only the resulting text...")
          .setValue(this.plugin.settings.rules)
          .onChange(async (value) => {
            this.plugin.settings.rules = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Image input")
      .setDesc("Enable if the selected model accepts images.")
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.supportsImages)
          .onChange(async (value) => {
            this.plugin.settings.supportsImages = value;
            await this.plugin.saveSettings();
          });
      });
  }

  private applyProviderDefaults(previous: ProviderType): void {
    const previousDefaults = PROVIDER_DEFAULTS[previous];
    const nextDefaults = PROVIDER_DEFAULTS[this.plugin.settings.provider];

    if (
      !this.plugin.settings.baseUrl ||
      this.plugin.settings.baseUrl === previousDefaults.baseUrl
    ) {
      this.plugin.settings.baseUrl = nextDefaults.baseUrl;
    }

    if (
      !this.plugin.settings.model ||
      this.plugin.settings.model === previousDefaults.model
    ) {
      this.plugin.settings.model = nextDefaults.model;
    }
  }
}
