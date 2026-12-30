import { Notice, setIcon, type App } from "obsidian";
import type { VaultIndex } from "../agent/vault-index";
import type { ChatMessage, ChatReference } from "../types";
import {
  fileToDataUrl,
  getImageFilesFromDataTransfer,
  renderImagePreviews,
} from "../utils/images";
import { findOpenReference, renderReferenceChips } from "./chat-references";
import { iconButton } from "./icon-button";

interface ComposerOptions {
  app: App;
  index: Pick<VaultIndex, "isReady" | "ensureBuilt" | "findReference">;
  supportsImages: () => boolean;
  send: () => void;
  stop: () => void;
}

interface Draft {
  images: string[];
  references: ChatReference[];
  loading: number;
}

export class ChatComposer {
  private draft: Draft = { images: [], references: [], loading: 0 };
  private busy = false;
  private readonly inputEl: HTMLTextAreaElement;
  private readonly attachmentsEl: HTMLElement;
  private readonly referencesEl: HTMLElement;
  private readonly sendButtonEl: HTMLButtonElement;
  private readonly attachButtonEl: HTMLButtonElement;

  constructor(root: HTMLElement, private readonly options: ComposerOptions) {
    const composer = root.createDiv({ cls: "ai-assistant-composer" });

    this.referencesEl = composer.createDiv({ cls: "ai-assistant-references" });

    this.attachmentsEl = composer.createDiv({
      cls: "ai-assistant-attachments",
    });

    const inputShell = composer.createDiv({ cls: "ai-assistant-input-shell" });
    const input = inputShell.createEl("textarea", {
      cls: "ai-assistant-input",
      attr: {
        rows: "3",
        placeholder:
          "Ask anything… Paste copied file text to attach context",
      },
    });
    this.inputEl = input;

    input.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        if (!this.busy) options.send();
      }
    });
    input.addEventListener("paste", (event) => this.paste(event));

    const actions = inputShell.createDiv({
      cls: "ai-assistant-input-actions",
    });

    this.attachButtonEl = iconButton(actions, "Attach image", "paperclip", () => {
      fileInput.click();
    });
    const fileInput = actions.createEl("input", {
      cls: "ai-assistant-file-input",
      attr: { type: "file", accept: "image/*" },
    });
    fileInput.multiple = true;
    fileInput.style.display = "none";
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
      cls: "ai-assistant-send-button",
      attr: {
        type: "button",
        "aria-label": "Send",
        title: "Send",
      },
    });
    setIcon(sendButton, "send");
    this.sendButtonEl = sendButton;
    sendButton.addEventListener("click", () => {
      if (this.busy) options.stop();
      else options.send();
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

    this.setBusy(false);
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    const label = busy ? "Stop" : "Send";
    setIcon(this.sendButtonEl, busy ? "square" : "send");
    this.sendButtonEl.setAttribute("aria-label", label);
    this.sendButtonEl.title = label;
    this.attachButtonEl.disabled = busy || !this.options.supportsImages();
  }

  reset(): void {
    // Pending reads retain their original draft, never the next chat's draft.
    this.draft = { images: [], references: [], loading: 0 };
    this.inputEl.value = "";
    this.renderAttachments();
    this.renderPendingReferences();
  }

  message(): ChatMessage | null {
    const { images, references, loading } = this.draft;
    if (loading) {
      new Notice("Wait for attachments to finish loading.");
      return null;
    }
    const text = this.inputEl.value.trim();
    if (!text && !images.length && !references.length) {
      new Notice("Write a prompt, attach an image, or paste file context.");
      return null;
    }

    if (images.length && !this.options.supportsImages()) {
      new Notice("Image input is disabled in the AI Assistant settings.");
      return null;
    }

    return {
      role: "user",
      text,
      images: images.length ? [...images] : undefined,
      references: references.length ? [...references] : undefined,
    };
  }

  private paste(event: ClipboardEvent): void {
    const files = getImageFilesFromDataTransfer(event.clipboardData);
    if (files.length) {
      event.preventDefault();
      void this.addImageFiles(files);
      return;
    }

    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;

    const { app, index } = this.options;
    const reference = findOpenReference(app, text) ??
      (index.isReady() ? index.findReference(text) : null);

    if (reference) {
      event.preventDefault();
      this.draft.references.push(reference);
      this.renderPendingReferences();
    } else if (!index.isReady()) {
      event.preventDefault();
      void this.resolvePaste(text);
    }
  }

  private async resolvePaste(text: string): Promise<void> {
    const { inputEl: input, draft } = this;
    const { selectionStart, selectionEnd, value } = input;
    draft.loading++;
    try {
      await this.options.index.ensureBuilt();
      if (draft !== this.draft) return;
      const reference = this.options.index.findReference(text);
      if (reference) {
        draft.references.push(reference);
        this.renderPendingReferences();
        return;
      }
    } catch {
      // Plain text is still usable when indexing fails.
    } finally {
      draft.loading--;
    }

    if (draft !== this.draft) return;
    if (input.value === value) {
      input.setRangeText(text, selectionStart, selectionEnd, "end");
    } else {
      input.setRangeText(text, input.selectionEnd, input.selectionEnd, "end");
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  private async addImageFiles(files: File[]): Promise<void> {
    if (!this.options.supportsImages()) {
      new Notice("Image input is disabled in the AI Assistant settings.");
      return;
    }

    const { draft } = this;
    draft.loading++;
    try {
      for (const file of files) {
        try {
          const image = await fileToDataUrl(file);
          if (draft !== this.draft) return;
          draft.images.push(image);
          this.renderAttachments();
        } catch (error) {
          if (draft !== this.draft) return;
          new Notice(error instanceof Error ? error.message : "Could not read the image.");
        }
      }
    } finally {
      draft.loading--;
    }
  }

  private renderAttachments(): void {
    renderImagePreviews(this.attachmentsEl, this.draft.images, (index) => {
      this.draft.images.splice(index, 1);
      this.renderAttachments();
    });
  }

  private renderPendingReferences(): void {
    this.referencesEl.empty();
    renderReferenceChips(
      this.options.app,
      this.referencesEl,
      this.draft.references,
      (index) => {
        this.draft.references.splice(index, 1);
        this.renderPendingReferences();
      },
    );
  }
}
