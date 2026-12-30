import { captureEditorTarget } from "./prompt-editor-target";
import { renderPromptForm } from "./prompt-form";
import { renderPromptResult } from "./prompt-result";
import {
  type Component,
  Modal,
  Notice,
  type App,
  type Editor,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import {
  fileToDataUrl,
  getImageFilesFromDataTransfer,
  renderImagePreviews,
} from "../utils/images";
import { requestText } from "../providers";
import { RequestCancelledError } from "../providers/http";

export class PromptModal extends Modal {
  private plugin: AiAssistantPlugin;
  private selectedText: string;
  private readonly applyResult: ReturnType<typeof captureEditorTarget>;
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
    this.selectedText = selectedText;
    this.applyResult = captureEditorTarget(editor, selectedText);
  }

  onOpen(): void {
    this.modalEl.addClass("ai-assistant-modal");
    this.setTitle("AI Assistant");
    this.contentEl.empty();

    const form = renderPromptForm(this.modalEl, this.contentEl, this.selectedText, {
      submit: () => void this.submit(),
      generate: () => {
        if (this.busy) this.abortController?.abort();
        else void this.submit();
      },
      paste: (event) => this.handlePaste(event),
      attach: (files) => void this.addImageFiles(files),
    });
    this.attachmentsEl = form.attachments;
    this.promptInputEl = form.promptInput;
    this.attachButtonEl = form.attachButton;
    this.sendButtonEl = form.sendButton;
    this.resultEl = form.result;
    this.errorEl = form.error;
    this.updateBusyState();
    form.promptInput.focus();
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

    this.resultComponent = renderPromptResult(
      this.app,
      this.resultEl,
      text,
      Boolean(this.selectedText.trim()),
      () => this.writeResult(text),
      () => this.writeResult(text, true),
    );
  }

  private writeResult(text: string, below = false): void {
    if (this.applyResult(text, below)) {
      this.close();
    } else {
      this.setError("The original editor range changed. Copy the result or reopen the prompt.");
    }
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
