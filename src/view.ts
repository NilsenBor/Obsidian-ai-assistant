import { ItemView, Notice, type WorkspaceLeaf } from "obsidian";
import type AiAssistantPlugin from "./main";
import {
  fileToDataUrl,
  getImageFilesFromDataTransfer,
  renderImagePreviews,
} from "./images";
import { requestChat } from "./providers";
import type { ChatMessage } from "./types";

export const ASSISTANT_VIEW_TYPE = "ai-assistant-view";

export class AssistantView extends ItemView {
  private plugin: AiAssistantPlugin;
  private messages: ChatMessage[] = [];
  private pendingImages: string[] = [];
  private busy = false;
  private errorMessage: string | null = null;
  private messagesEl: HTMLElement | null = null;
  private attachmentsEl: HTMLElement | null = null;
  private inputEl: HTMLTextAreaElement | null = null;
  private sendButtonEl: HTMLButtonElement | null = null;
  private attachButtonEl: HTMLButtonElement | null = null;
  private fileInputEl: HTMLInputElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: AiAssistantPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return ASSISTANT_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "AI Assistant";
  }

  getIcon(): string {
    return "sparkles";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("ai-assistant-panel");

    const messages = root.createDiv({ cls: "ai-assistant-messages" });
    this.messagesEl = messages;

    const composer = root.createDiv({ cls: "ai-assistant-composer" });
    const attachments = composer.createDiv({
      cls: "ai-assistant-attachments",
    });
    this.attachmentsEl = attachments;

    const input = composer.createEl("textarea", {
      cls: "ai-assistant-input",
      attr: {
        rows: "3",
        placeholder: "Ask anything…",
      },
    });
    this.inputEl = input;

    input.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void this.send();
      }
    });

    input.addEventListener("paste", (event) => {
      const files = getImageFilesFromDataTransfer(event.clipboardData);

      if (!files.length) {
        return;
      }

      event.preventDefault();
      void this.addImageFiles(files);
    });

    const actions = composer.createDiv({ cls: "ai-assistant-actions" });

    const attachButton = actions.createEl("button", {
      text: "Attach image",
      attr: { type: "button" },
    });
    this.attachButtonEl = attachButton;
    attachButton.addEventListener("click", () => {
      this.fileInputEl?.click();
    });

    const fileInput = actions.createEl("input", {
      cls: "ai-assistant-file-input",
      attr: { type: "file", accept: "image/*" },
    });
    fileInput.multiple = true;
    fileInput.style.display = "none";
    this.fileInputEl = fileInput;
    fileInput.addEventListener("change", () => {
      const files = fileInput.files
        ? Array.from(fileInput.files).filter((file) =>
            file.type.startsWith("image/"),
          )
        : [];

      fileInput.value = "";

      if (files.length) {
        void this.addImageFiles(files);
      }
    });

    const sendButton = actions.createEl("button", {
      text: "Send",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    this.sendButtonEl = sendButton;
    sendButton.addEventListener("click", () => {
      void this.send();
    });

    composer.addEventListener("dragover", (event) => {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
      }
    });

    composer.addEventListener("drop", (event) => {
      const files = getImageFilesFromDataTransfer(event.dataTransfer);

      if (!files.length) {
        return;
      }

      event.preventDefault();
      void this.addImageFiles(files);
    });

    this.updateBusyState();
    this.renderMessages();
    this.renderAttachments();
  }

  private async addImageFiles(files: File[]): Promise<void> {
    if (!files.length) {
      return;
    }

    if (!this.plugin.settings.supportsImages) {
      new Notice("Image input is disabled in the AI Assistant settings.");
      return;
    }

    for (const file of files) {
      try {
        this.pendingImages.push(await fileToDataUrl(file));
      } catch (error) {
        new Notice(
          error instanceof Error ? error.message : "Could not read the image.",
        );
      }
    }

    this.renderAttachments();
  }

  private renderAttachments(): void {
    if (!this.attachmentsEl) {
      return;
    }

    renderImagePreviews(this.attachmentsEl, this.pendingImages, (index) => {
      this.pendingImages.splice(index, 1);
      this.renderAttachments();
    });
  }

  private renderMessages(): void {
    if (!this.messagesEl) {
      return;
    }

    this.messagesEl.empty();

    for (const message of this.messages) {
      const bubble = this.messagesEl.createDiv({
        cls: `ai-assistant-message ${message.role}`,
      });

      if (message.images?.length) {
        const images = bubble.createDiv({
          cls: "ai-assistant-message-images",
        });

        for (const src of message.images) {
          images.createEl("img", { attr: { src, alt: "Attached image" } });
        }
      }

      if (message.text) {
        bubble.createDiv({
          cls: "ai-assistant-message-text",
          text: message.text,
        });
      }
    }

    if (this.busy) {
      this.messagesEl.createDiv({
        cls: "ai-assistant-message assistant ai-assistant-pending",
        text: "Thinking…",
      });
    }

    if (this.errorMessage) {
      this.messagesEl.createDiv({
        cls: "ai-assistant-message error",
        text: this.errorMessage,
      });
    }

    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  private async send(): Promise<void> {
    if (this.busy || !this.inputEl) {
      return;
    }

    const text = this.inputEl.value.trim();
    const images = [...this.pendingImages];

    if (!text && !images.length) {
      new Notice("Write a prompt or attach an image.");
      return;
    }

    if (images.length && !this.plugin.settings.supportsImages) {
      new Notice("Image input is disabled in the AI Assistant settings.");
      return;
    }

    this.messages.push({
      role: "user",
      text,
      images: images.length ? images : undefined,
    });

    this.inputEl.value = "";
    this.pendingImages = [];
    this.errorMessage = null;
    this.busy = true;

    this.updateBusyState();
    this.renderMessages();
    this.renderAttachments();

    try {
      const response = await requestChat({
        settings: this.plugin.settings,
        apiKey: this.plugin.getApiKey(),
        messages: this.messages,
      });

      this.messages.push({ role: "assistant", text: response });
    } catch (error) {
      this.errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      this.updateBusyState();
      this.renderMessages();
    }
  }

  private updateBusyState(): void {
    if (this.sendButtonEl) {
      this.sendButtonEl.disabled = this.busy;
      this.sendButtonEl.setText(this.busy ? "Thinking…" : "Send");
    }

    if (this.attachButtonEl) {
      this.attachButtonEl.disabled =
        this.busy || !this.plugin.settings.supportsImages;
    }
  }
}
