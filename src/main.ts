import { Plugin } from "obsidian";
import { AiAssistantSettingTab } from "./settings";
import { DEFAULT_SETTINGS, type AiAssistantSettings } from "./types";

export default class AiAssistantPlugin extends Plugin {
  settings: AiAssistantSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new AiAssistantSettingTab(this.app, this));
  }

  onunload(): void {
    // Cleanup goes here.
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as Partial<AiAssistantSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(data ?? {}) };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
