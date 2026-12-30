import {
  App,
  PluginSettingTab,
  Setting,
  type DropdownComponent,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import {
  PROVIDER_LABELS,
  PROVIDER_TYPES,
  type ProviderProfile,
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

    const profile =
      this.plugin.settings.providers[this.plugin.settings.provider];
    let modelDropdown: DropdownComponent | null = null;

    new Setting(containerEl).setName("Provider").setHeading();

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
            this.plugin.settings.provider = value as ProviderType;
            await this.plugin.saveSettings();
            this.display();
          });
      });

    new Setting(containerEl).setName("API keys").setHeading();

    for (const provider of PROVIDER_TYPES) {
      new Setting(containerEl)
        .setName(`${PROVIDER_LABELS[provider]} API key`)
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
          .setPlaceholder("https://api.openai.com/v1")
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
          .setPlaceholder("gpt-4o-mini\ngpt-4o")
          .setValue(profile.models.join("\n"))
          .onChange(async (value) => {
            const models = parseModelList(value);
            profile.models = models;

            if (!models.includes(profile.model)) {
              profile.model = models[0] ?? "";
            }

            await this.plugin.saveSettings();
            this.fillModelDropdown(modelDropdown, profile);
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

    new Setting(containerEl)
      .setName("Request timeout (seconds)")
      .setDesc("How long to wait for a provider response before timing out.")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.inputEl.step = "1";
        text
          .setValue(String(this.plugin.settings.requestTimeoutSeconds))
          .onChange(async (value) => {
            if (!value.trim()) {
              return;
            }

            const timeout = Number(value);

            if (!Number.isFinite(timeout)) {
              return;
            }

            this.plugin.settings.requestTimeoutSeconds = Math.max(
              1,
              Math.round(timeout),
            );
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Retries")
      .setDesc("How many times to retry a failed request before giving up.")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.step = "1";
        text
          .setValue(String(this.plugin.settings.requestRetries))
          .onChange(async (value) => {
            if (!value.trim()) {
              return;
            }

            const retries = Number(value);

            if (!Number.isFinite(retries)) {
              return;
            }

            this.plugin.settings.requestRetries = Math.max(
              0,
              Math.round(retries),
            );
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl).setName("Context").setHeading();

    new Setting(containerEl)
      .setName("Context window (tokens)")
      .setDesc(
        "Estimated chat budget including instructions, tools, attachments and space for the reply. Older messages may be summarized and long tool results shortened. If the latest request cannot fit, increase this limit.",
      )
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1000";
        text.inputEl.step = "1000";
        text
          .setValue(String(this.plugin.settings.contextWindowTokens))
          .onChange(async (value) => {
            if (!value.trim()) {
              return;
            }

            const tokens = Number(value);

            if (!Number.isFinite(tokens)) {
              return;
            }

            this.plugin.settings.contextWindowTokens = Math.max(
              1000,
              Math.round(tokens),
            );
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl).setName("Storage").setHeading();

    new Setting(containerEl)
      .setName("Max snapshot size (KB)")
      .setDesc(
        "Maximum content snapshot stored for a file change. Operations whose snapshot would be larger are rejected so Undo and checkpoints remain reliable.",
      )
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "64";
        text.inputEl.step = "64";
        text
          .setValue(String(this.plugin.settings.maxSnapshotSizeKb))
          .onChange(async (value) => {
            if (!value.trim()) {
              return;
            }

            const size = Number(value);

            if (!Number.isFinite(size)) {
              return;
            }

            this.plugin.settings.maxSnapshotSizeKb = Math.max(
              64,
              Math.round(size),
            );
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Max history size (MB)")
      .setDesc(
        "Maximum saved chat history size. When exceeded, images are dropped first and the oldest chats are removed while keeping the active chat.",
      )
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "1";
        text.inputEl.step = "1";
        text
          .setValue(String(this.plugin.settings.maxHistorySizeMb))
          .onChange(async (value) => {
            if (!value.trim()) {
              return;
            }

            const size = Number(value);

            if (!Number.isFinite(size)) {
              return;
            }

            this.plugin.settings.maxHistorySizeMb = Math.max(
              1,
              Math.round(size),
            );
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

    if (!profile.models.includes(profile.model)) {
      profile.model = profile.models[0];
    }

    dropdown.setDisabled(false);

    for (const model of profile.models) {
      dropdown.addOption(model, model);
    }

    dropdown.setValue(profile.model);
  }
}

function parseModelList(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/\r?\n/)
        .map((model) => model.trim())
        .filter(Boolean),
    ),
  ];
}
