import {
  Component,
  MarkdownRenderer,
  Modal,
  Notice,
  type App,
  type Editor,
  type EditorPosition,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import {
  fileToDataUrl,
  getImageFilesFromDataTransfer,
  renderImagePreviews,
} from "../utils/images";
import { requestText } from "../providers";
import { RequestCancelledError } from "../providers/shared";

export class PromptModal extends Modal {
  private plugin: AiAssistantPlugin;
  private editor: Editor;
  private selectedText: string;
  private from: EditorPosition;
  private to: EditorPosition;
  private images: string[] = [];
  private busy = false;
  private abortController: AbortController | null = null;
  private promptInputEl: HTMLTextAreaElement | null = null;
  private attachmentsEl: HTMLElement | null = null;
  private resultEl: HTMLElement | null = null;
  private resultComponent: Component | null = null;
  private streamingResult = "";
  private streamingResultEl: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  private sendButtonEl: HTMLButtonElement | null = null;
  private attachButtonEl: HTMLButtonElement | null = null;
  private fileInputEl: HTMLInputElement | null = null;

  constructor(
    app: App,
    plugin: AiAssistantPlugin,
    editor: Editor,
    selectedText: string,
  ) {
    super(app);
    this.plugin = plugin;
    this.editor = editor;
    this.selectedText = selectedText;
    this.from = editor.getCursor("from");
    this.to = editor.getCursor("to");
  }

  onOpen(): void {
    this.modalEl.addClass("ai-assistant-modal");
    this.setTitle("AI Assistant");
    this.contentEl.empty();

    if (this.selectedText.trim()) {
      const details = this.contentEl.createEl("details", {
        cls: "ai-assistant-selected",
      });

      details.createEl("summary", {
        text: `Selected text (${this.selectedText.length} characters)`,
      });
      details.createEl("div", {
        cls: "ai-assistant-selected-body",
        text: this.selectedText,
      });
    }

    const attachments = this.contentEl.createDiv({
      cls: "ai-assistant-attachments",
    });
    this.attachmentsEl = attachments;

    const promptInput = this.contentEl.createEl("textarea", {
      cls: "ai-assistant-modal-prompt",
      attr: {
        rows: "5",
        placeholder:
          "Describe what to do. You can attach images and leave this empty.",
      },
    });
    this.promptInputEl = promptInput;

    promptInput.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void this.submit();
      }
    });

    const controls = this.contentEl.createDiv({
      cls: "ai-assistant-modal-controls",
    });

    const attachButton = controls.createEl("button", {
      text: "Attach image",
      attr: { type: "button" },
    });
    this.attachButtonEl = attachButton;
    attachButton.addEventListener("click", () => {
      this.fileInputEl?.click();
    });

    const fileInput = controls.createEl("input", {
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

    const sendButton = controls.createEl("button", {
      text: "Generate",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    this.sendButtonEl = sendButton;
    sendButton.addEventListener("click", () => {
      if (this.busy) {
        this.abortController?.abort();
        return;
      }

      void this.submit();
    });

    const result = this.contentEl.createDiv({ cls: "ai-assistant-result" });
    this.resultEl = result;
    result.style.display = "none";

    const error = this.contentEl.createDiv({ cls: "ai-assistant-error-box" });
    this.errorEl = error;
    error.style.display = "none";

    this.modalEl.addEventListener("paste", (event) => {
      this.handlePaste(event);
    });

    this.modalEl.addEventListener("dragover", (event) => {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
      }
    });

    this.modalEl.addEventListener("drop", (event) => {
      const files = getImageFilesFromDataTransfer(event.dataTransfer);

      if (!files.length) {
        return;
      }

      event.preventDefault();
      void this.addImageFiles(files);
    });

    this.updateBusyState();
    promptInput.focus();
  }

  onClose(): void {
    this.abortController?.abort();
    this.abortController = null;
    this.resultComponent?.unload();
    this.resultComponent = null;
    super.onClose();
  }

  private handlePaste(event: ClipboardEvent): void {
    const files = getImageFilesFromDataTransfer(event.clipboardData);

    if (!files.length) {
      return;
    }

    event.preventDefault();
    void this.addImageFiles(files);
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
        this.images.push(await fileToDataUrl(file));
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

    renderImagePreviews(this.attachmentsEl, this.images, (index) => {
      this.images.splice(index, 1);
      this.renderAttachments();
    });
  }

  private buildUserText(prompt: string, images: string[]): string {
    const parts: string[] = [];
    const selected = this.selectedText.trim();

    if (selected) {
      parts.push(`Selected text:\n${selected}`);
    }

    const instruction =
      prompt || (selected && !images.length ? "Improve the selected text." : "");

    if (instruction) {
      parts.push(`Instruction:\n${instruction}`);
    }

    return parts.join("\n\n");
  }

  private async submit(): Promise<void> {
    if (this.busy) {
      return;
    }

    const prompt = this.promptInputEl?.value.trim() ?? "";
    const images = [...this.images];

    if (!prompt && !images.length && !this.selectedText.trim()) {
      new Notice("Write a prompt, select text, or attach an image.");
      return;
    }

    if (images.length && !this.plugin.settings.supportsImages) {
      new Notice("Image input is disabled in the AI Assistant settings.");
      return;
    }

    this.busy = true;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    this.updateBusyState();
    this.setError(null);
    this.setResult(null);

    try {
      const text = this.buildUserText(prompt, images);
      const response = await requestText({
        settings: this.plugin.settings,
        apiKey: this.plugin.getApiKey(),
        messages: [
          {
            role: "user",
            text,
            images: images.length ? images : undefined,
          },
        ],
        signal,
        onText: (delta) => {
          this.appendStreamingResult(delta);
        },
      });

      this.setResult(response);
    } catch (error) {
      this.setResult(null);

      if (!(error instanceof RequestCancelledError)) {
        this.setError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      this.abortController = null;
      this.busy = false;
      this.updateBusyState();
    }
  }

  private updateBusyState(): void {
    if (this.sendButtonEl) {
      this.sendButtonEl.disabled = false;
      this.sendButtonEl.setText(this.busy ? "Cancel" : "Generate");
    }

    if (this.attachButtonEl) {
      this.attachButtonEl.disabled =
        this.busy || !this.plugin.settings.supportsImages;
    }
  }

  private appendStreamingResult(delta: string): void {
    if (!this.resultEl) {
      return;
    }

    if (!this.streamingResultEl) {
      this.resultEl.style.display = "";
      this.streamingResultEl = this.resultEl.createDiv({
        cls: "ai-assistant-result-body ai-assistant-result-streaming",
      });
    }

    this.streamingResult += delta;
    this.streamingResultEl.textContent = this.streamingResult;
  }

  private clearStreamingResult(): void {
    this.streamingResultEl?.remove();
    this.streamingResultEl = null;
    this.streamingResult = "";
  }

  private setResult(text: string | null): void {
    this.clearStreamingResult();

    if (this.resultComponent) {
      this.resultComponent.unload();
      this.resultComponent = null;
    }

    if (!this.resultEl) {
      return;
    }

    this.resultEl.empty();
    this.resultEl.style.display = text ? "" : "none";

    if (!text) {
      return;
    }

    const resultBody = this.resultEl.createDiv({
      cls: "ai-assistant-result-body markdown-rendered",
    });
    const component = new Component();

    component.load();
    this.resultComponent = component;
    void MarkdownRenderer.render(
      this.app,
      text,
      resultBody,
      this.app.workspace.getActiveFile()?.path ?? "",
      component,
    );

    const actions = this.resultEl.createDiv({
      cls: "ai-assistant-result-actions",
    });

    const replaceButton = actions.createEl("button", {
      text: this.selectedText.trim() ? "Replace selection" : "Insert at cursor",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    replaceButton.addEventListener("click", () => {
      this.editor.replaceRange(text, this.from, this.to);
      this.close();
    });

    const insertButton = actions.createEl("button", {
      text: "Insert below",
      attr: { type: "button" },
    });
    insertButton.addEventListener("click", () => {
      this.editor.replaceRange(`\n${text}`, this.to, this.to);
      this.close();
    });

    const copyButton = actions.createEl("button", {
      text: "Copy",
      attr: { type: "button" },
    });
    copyButton.addEventListener("click", () => {
      void navigator.clipboard
        .writeText(text)
        .then(() => new Notice("Copied to clipboard."))
        .catch(() => new Notice("Could not copy to clipboard."));
    });
  }

  private setError(error: string | null): void {
    if (!this.errorEl) {
      return;
    }

    this.errorEl.empty();
    this.errorEl.style.display = error ? "" : "none";

    if (error) {
      this.errorEl.createDiv({ cls: "ai-assistant-error", text: error });
    }
  }
}
