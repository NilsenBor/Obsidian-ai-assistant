import {
  App,
  PluginSettingTab,
  Setting,
  type DropdownComponent,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import {
  PROVIDERS,
  isProviderType,
  PROVIDER_TYPES,
  type ProviderProfile,
} from "../types";
import {
  normalizeNumber,
  NUMBER_LIMITS,
  updateModels,
  type NumberSetting,
} from "./configuration";

export class AiAssistantSettingTab extends PluginSettingTab {
  plugin: AiAssistantPlugin;

  constructor(app: App, plugin: AiAssistantPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const { provider } = this.plugin.settings;
    const profile = this.plugin.settings.providers[provider];
    const defaults = PROVIDERS[provider];
    let modelDropdown: DropdownComponent | null = null;

    new Setting(containerEl).setName("Provider").setHeading();

    new Setting(containerEl)
      .setName("API provider")
      .setDesc("The request format used by the API.")
      .addDropdown((dropdown) => {
        for (const value of PROVIDER_TYPES) {
          dropdown.addOption(value, PROVIDERS[value].label);
        }

        dropdown
          .setValue(this.plugin.settings.provider)
          .onChange(async (value) => {
            if (!isProviderType(value)) return;
            this.plugin.settings.provider = value;
            await this.plugin.saveSettings();
            this.display();
          });
      });

    new Setting(containerEl).setName("API keys").setHeading();

    for (const provider of PROVIDER_TYPES) {
      new Setting(containerEl)
        .setName(`${PROVIDERS[provider].label} API key`)
        .setDesc("Stored in Obsidian's encrypted secret storage.")
        .addText((text) => {
          text.inputEl.type = "password";
          text
            .setPlaceholder("API key")
            .setValue(this.plugin.getApiKey(provider))
            .onChange((value) => {
              this.plugin.setApiKey(value, provider);
            });
        });
    }

    new Setting(containerEl).setName("Provider settings").setHeading();

    new Setting(containerEl)
      .setName("Base URL")
      .setDesc("The API endpoint for the selected provider.")
      .addText((text) => {
        text
          .setPlaceholder(defaults.baseUrl)
          .setValue(profile.baseUrl)
          .onChange(async (value) => {
            profile.baseUrl = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Models")
      .setDesc(
        "One model per line. This list populates the model selector below.",
      )
      .setClass("ai-assistant-setting-full")
      .addTextArea((text) => {
        text.inputEl.rows = 4;
        text.inputEl.addClass("ai-assistant-setting-textarea");
        text
          .setPlaceholder(defaults.model)
          .setValue(profile.models.join("\n"))
          .onChange(async (value) => {
            updateModels(profile, value);
            this.fillModelDropdown(modelDropdown, profile);
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Model")
      .setDesc("The model used for the selected provider.")
      .addDropdown((dropdown) => {
        modelDropdown = dropdown;
        this.fillModelDropdown(dropdown, profile);
        dropdown.onChange(async (value) => {
          profile.model = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl).setName("Requests").setHeading();

    this.addNumberSetting(
      "requestTimeoutSeconds",
      "Request timeout (seconds)",
      "How long to wait for a provider response before timing out.",
    );

    this.addNumberSetting(
      "requestRetries",
      "Retries",
      "How many times to retry a failed request before giving up.",
    );

    new Setting(containerEl).setName("Context").setHeading();

    this.addNumberSetting(
      "contextWindowTokens",
      "Context window (tokens)",
      "Estimated chat budget including instructions, tools, attachments and space for the reply. Older messages may be summarized and long tool results shortened. If the latest request cannot fit, increase this limit.",
    );

    new Setting(containerEl).setName("Storage").setHeading();

    this.addNumberSetting(
      "maxSnapshotSizeKb",
      "Max snapshot size (KB)",
      "Maximum content snapshot stored for a file change. Operations whose snapshot would be larger are rejected so Undo and checkpoints remain reliable.",
    );

    this.addNumberSetting(
      "maxHistorySizeMb",
      "Max history size (MB)",
      "Maximum saved chat history size. When exceeded, images are dropped first and the oldest chats are removed while keeping the active chat.",
    );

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

  private addNumberSetting(key: NumberSetting, name: string, description: string): void {
    const { min, step } = NUMBER_LIMITS[key];
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(description)
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = String(min);
        text.inputEl.step = String(step);
        text.setValue(String(this.plugin.settings[key])).onChange(async (raw) => {
          if (!raw.trim() || !Number.isFinite(Number(raw))) return;
          this.plugin.settings[key] = normalizeNumber(key, Number(raw));
          await this.plugin.saveSettings();
        });
      });
  }

  private fillModelDropdown(
    dropdown: DropdownComponent | null,
    profile: ProviderProfile,
  ): void {
    if (!dropdown) {
      return;
    }

    dropdown.selectEl.empty();

    if (!profile.models.length) {
      dropdown.addOption("", "No models configured");
      dropdown.setValue("");
      dropdown.setDisabled(true);
      return;
    }

    dropdown.setDisabled(false);

    for (const model of profile.models) {
      dropdown.addOption(model, model);
    }

    dropdown.setValue(profile.model);
  }
}
