import {
  Component,
  ItemView,
  MarkdownRenderer,
  Notice,
  setIcon,
  TFile,
  type WorkspaceLeaf,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import { runFileAgentTurn } from "../agent/file-agent";
import { RequestCancelledError } from "../providers/shared";
import {
  fileToDataUrl,
  getImageFilesFromDataTransfer,
  renderImagePreviews,
} from "../utils/images";
import type { ChatMessage, FileChange } from "../types";

export const ASSISTANT_VIEW_TYPE = "ai-assistant-view";

export class AssistantView extends ItemView {
  private plugin: AiAssistantPlugin;
  private markdownComponents: Component[] = [];
  private pendingImages: string[] = [];
  private busy = false;
  private abortController: AbortController | null = null;
  private streamingText = "";
  private streamingEl: HTMLElement | null = null;
  private errorMessage: string | null = null;
  private chatSelectEl: HTMLSelectElement | null = null;
  private newChatButtonEl: HTMLButtonElement | null = null;
  private deleteButtonEl: HTMLButtonElement | null = null;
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

    const header = root.createDiv({ cls: "ai-assistant-header" });
    const chatSelect = header.createEl("select", {
      cls: "dropdown ai-assistant-chat-select",
      attr: { "aria-label": "Chat history", title: "Chat history" },
    });
    this.chatSelectEl = chatSelect;
    chatSelect.addEventListener("change", () => {
      this.plugin.history.setActive(chatSelect.value || null);
      this.errorMessage = null;
      this.pendingImages = [];

      if (this.inputEl) {
        this.inputEl.value = "";
      }

      this.renderChatSelect();
      this.renderMessages();
      this.renderAttachments();
    });

    const newChatButton = header.createEl("button", {
      cls: "clickable-icon ai-assistant-icon-button",
      attr: {
        type: "button",
        "aria-label": "New chat",
        title: "New chat",
      },
    });
    setIcon(newChatButton, "plus");
    this.newChatButtonEl = newChatButton;
    newChatButton.addEventListener("click", () => {
      this.startNewChat();
    });

    const deleteButton = header.createEl("button", {
      cls: "clickable-icon ai-assistant-icon-button",
      attr: {
        type: "button",
        "aria-label": "Delete chat",
        title: "Delete chat",
      },
    });
    setIcon(deleteButton, "trash-2");
    this.deleteButtonEl = deleteButton;
    deleteButton.addEventListener("click", () => {
      this.deleteCurrentChat();
    });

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
      cls: "clickable-icon ai-assistant-icon-button",
      attr: {
        type: "button",
        "aria-label": "Attach image",
        title: "Attach image",
      },
    });
    setIcon(attachButton, "paperclip");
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
      if (this.busy) {
        this.abortController?.abort();
        return;
      }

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
    this.renderChatSelect();
    this.renderMessages();
    this.renderAttachments();
  }

  async onClose(): Promise<void> {
    this.abortController?.abort();
    this.abortController = null;
    this.clearStreaming();
    this.unloadMarkdownComponents();
    await super.onClose();
  }

  private unloadMarkdownComponents(): void {
    for (const component of this.markdownComponents) {
      component.unload();
    }

    this.markdownComponents = [];
  }

  private startNewChat(): void {
    if (this.busy) {
      return;
    }

    this.plugin.history.setActive(null);
    this.errorMessage = null;
    this.pendingImages = [];

    if (this.inputEl) {
      this.inputEl.value = "";
    }

    this.renderChatSelect();
    this.renderMessages();
    this.renderAttachments();
  }

  private deleteCurrentChat(): void {
    if (this.busy) {
      return;
    }

    const session = this.plugin.history.getActiveSession();

    if (!session) {
      return;
    }

    if (!window.confirm(`Delete "${session.title}"?`)) {
      return;
    }

    this.plugin.history.deleteSession(session.id);
    this.errorMessage = null;
    this.pendingImages = [];

    if (this.inputEl) {
      this.inputEl.value = "";
    }

    this.renderChatSelect();
    this.renderMessages();
    this.renderAttachments();
  }

  private renderChatSelect(): void {
    if (!this.chatSelectEl) {
      return;
    }

    const select = this.chatSelectEl;
    const activeId = this.plugin.history.getActiveId();

    select.empty();
    select.createEl("option", { text: "New chat", value: "" });

    for (const session of this.plugin.history.getSessions()) {
      select.createEl("option", { text: session.title, value: session.id });
    }

    select.value = activeId ?? "";
    this.updateBusyState();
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

    this.unloadMarkdownComponents();
    this.messagesEl.empty();

    const session = this.plugin.history.getActiveSession();
    const messages = session?.messages ?? [];

    for (const message of messages) {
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
        if (message.role === "assistant") {
          const container = bubble.createDiv({
            cls: "ai-assistant-message-text markdown-rendered",
          });
          const component = new Component();

          component.load();
          this.markdownComponents.push(component);
          void MarkdownRenderer.render(
            this.app,
            message.text,
            container,
            this.app.workspace.getActiveFile()?.path ?? "",
            component,
          );
        } else {
          bubble.createDiv({
            cls: "ai-assistant-message-text",
            text: message.text,
          });
        }
      }

      if (message.changes?.length) {
        this.renderChanges(bubble, message);
      }
    }

    if (!messages.length && !this.busy && !this.errorMessage) {
      this.messagesEl.createDiv({
        cls: "ai-assistant-empty",
        text: "Start a conversation. Chats are saved locally on this device.",
      });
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

    let session = this.plugin.history.getActiveSession();

    if (!session) {
      session = this.plugin.history.createSession();
    }

    const userMessage: ChatMessage = {
      role: "user",
      text,
      images: images.length ? images : undefined,
    };

    this.plugin.history.appendMessage(session.id, userMessage);

    this.inputEl.value = "";
    this.pendingImages = [];
    this.errorMessage = null;
    this.busy = true;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    this.updateBusyState();
    this.renderChatSelect();
    this.renderMessages();
    this.renderAttachments();

    try {
      const result = await runFileAgentTurn({
        app: this.app,
        settings: this.plugin.settings,
        apiKey: this.plugin.getApiKey(),
        messages: session.messages,
        activeFilePath: this.app.workspace.getActiveFile()?.path,
        signal,
        onText: (delta) => {
          this.appendStreamingText(delta);
        },
      });

      this.plugin.history.appendMessage(session.id, {
        role: "assistant",
        text: result.text,
        changes: result.changes.length ? result.changes : undefined,
      });
    } catch (error) {
      if (error instanceof RequestCancelledError) {
        this.errorMessage = null;
      } else {
        this.errorMessage =
          error instanceof Error ? error.message : String(error);
      }
    } finally {
      this.abortController = null;
      this.clearStreaming();
      this.busy = false;
      this.updateBusyState();
      this.renderChatSelect();
      this.renderMessages();
    }
  }

  private appendStreamingText(delta: string): void {
    if (!this.messagesEl) {
      return;
    }

    if (!this.streamingEl) {
      this.messagesEl.querySelector(".ai-assistant-pending")?.remove();
      this.streamingEl = this.messagesEl.createDiv({
        cls: "ai-assistant-message assistant ai-assistant-streaming",
      });
      this.streamingEl.textContent = "";
    }

    this.streamingText += delta;
    this.streamingEl.textContent = this.streamingText;
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  private clearStreaming(): void {
    this.streamingEl?.remove();
    this.streamingEl = null;
    this.streamingText = "";
  }

  private renderChanges(bubble: HTMLElement, message: ChatMessage): void {
    if (!message.changes?.length) {
      return;
    }

    const container = bubble.createDiv({ cls: "ai-assistant-changes" });
    const header = container.createDiv({
      cls: "ai-assistant-changes-header",
    });

    header.createDiv({
      cls: "ai-assistant-changes-title",
      text: "Changed files",
    });

    const pendingChanges = message.changes.filter(
      (change) => change.status === "pending",
    );

    if (pendingChanges.length) {
      const bulkActions = header.createDiv({
        cls: "ai-assistant-changes-actions",
      });
      const acceptAll = bulkActions.createEl("button", {
        text: "Accept all",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      acceptAll.addEventListener("click", () => {
        void this.acceptAllChanges(message);
      });

      const rejectAll = bulkActions.createEl("button", {
        text: "Reject all",
        attr: { type: "button" },
      });
      rejectAll.addEventListener("click", () => {
        this.rejectAllChanges(message);
      });
    }

    for (const change of message.changes) {
      const details = container.createEl("details", {
        cls: "ai-assistant-change",
      });

      if (change.status === "pending") {
        details.open = true;
      }

      const summary = details.createEl("summary", {
        cls: "ai-assistant-change-summary",
      });

      summary.createSpan({
        cls: "ai-assistant-change-path",
        text: change.path,
      });

      const stats = summary.createSpan({
        cls: "ai-assistant-change-stats",
      });

      stats.createSpan({
        cls: "ai-assistant-change-stat added",
        text: `+${change.additions}`,
      });
      stats.createSpan({
        cls: "ai-assistant-change-stat removed",
        text: `-${change.deletions}`,
      });

      if (change.status !== "pending") {
        summary.createSpan({
          cls: `ai-assistant-change-status ${change.status}`,
          text: change.status === "accepted" ? "Accepted" : "Rejected",
        });
      }

      const body = details.createDiv({ cls: "ai-assistant-change-body" });
      this.renderDiff(body, change.diff);

      const canReview =
        change.status === "pending" &&
        change.before !== undefined &&
        change.after !== undefined;
      const canUndo =
        change.status === "accepted" &&
        change.before !== undefined &&
        change.after !== undefined;

      if (canReview || canUndo) {
        const actions = details.createDiv({
          cls: "ai-assistant-change-actions",
        });

        if (canReview) {
          const accept = actions.createEl("button", {
            text: "Accept",
            cls: "mod-cta",
            attr: { type: "button" },
          });
          accept.addEventListener("click", () => {
            void this.acceptChange(change);
          });

          const reject = actions.createEl("button", {
            text: "Reject",
            attr: { type: "button" },
          });
          reject.addEventListener("click", () => {
            this.rejectChange(change);
          });
        }

        if (canUndo) {
          const undo = actions.createEl("button", {
            text: "Undo",
            attr: { type: "button" },
          });
          undo.addEventListener("click", () => {
            void this.undoChange(change);
          });
        }
      }
    }
  }

  private renderDiff(container: HTMLElement, diff: string): void {
    let inHunk = false;

    for (const line of diff.split("\n")) {
      if (!inHunk) {
        if (!line.startsWith("@@")) {
          continue;
        }

        inHunk = true;
      }

      let cls = "context";

      if (line.startsWith("@@")) {
        cls = "hunk";
      } else if (line.startsWith("+")) {
        cls = "added";
      } else if (line.startsWith("-")) {
        cls = "removed";
      }

      container.createDiv({
        cls: `ai-assistant-diff-line ${cls}`,
        text: line || " ",
      });
    }
  }

  private async applyChange(change: FileChange): Promise<boolean> {
    if (
      change.status !== "pending" ||
      change.before === undefined ||
      change.after === undefined
    ) {
      return false;
    }

    const before = change.before;
    const after = change.after;
    const file = this.app.vault.getAbstractFileByPath(change.path);

    if (!(file instanceof TFile)) {
      new Notice(`File not found: ${change.path}`);
      return false;
    }

    try {
      const current = await this.app.vault.read(file);

      if (current !== before) {
        new Notice(`The file changed since this proposal: ${change.path}`);
        return false;
      }

      await this.app.vault.modify(file, after);
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Could not update the file.",
      );
      return false;
    }

    change.status = "accepted";
    return true;
  }

  private async acceptChange(change: FileChange): Promise<void> {
    if (this.busy) {
      return;
    }

    if (await this.applyChange(change)) {
      this.plugin.history.markDirty();
      new Notice(`Updated ${change.path}`);
      this.renderMessages();
    }
  }

  private async acceptAllChanges(message: ChatMessage): Promise<void> {
    if (this.busy) {
      return;
    }

    const pending =
      message.changes?.filter((change) => change.status === "pending") ?? [];

    if (!pending.length) {
      return;
    }

    let applied = 0;

    for (const change of pending) {
      if (await this.applyChange(change)) {
        applied += 1;
      }
    }

    if (applied) {
      this.plugin.history.markDirty();
      new Notice(`Updated ${applied} file${applied === 1 ? "" : "s"}.`);
    }

    this.renderMessages();
  }

  private rejectChange(change: FileChange): void {
    if (this.busy || change.status !== "pending") {
      return;
    }

    change.status = "rejected";
    delete change.before;
    delete change.after;
    this.plugin.history.markDirty();
    this.renderMessages();
  }

  private rejectAllChanges(message: ChatMessage): void {
    if (this.busy) {
      return;
    }

    const pending =
      message.changes?.filter((change) => change.status === "pending") ?? [];

    if (!pending.length) {
      return;
    }

    for (const change of pending) {
      change.status = "rejected";
      delete change.before;
      delete change.after;
    }

    this.plugin.history.markDirty();
    this.renderMessages();
  }

  private async undoChange(change: FileChange): Promise<void> {
    if (this.busy) {
      return;
    }

    if (
      change.status !== "accepted" ||
      change.before === undefined ||
      change.after === undefined
    ) {
      return;
    }

    const before = change.before;
    const after = change.after;
    const file = this.app.vault.getAbstractFileByPath(change.path);

    if (!(file instanceof TFile)) {
      new Notice(`File not found: ${change.path}`);
      return;
    }

    try {
      const current = await this.app.vault.read(file);

      if (current !== after) {
        new Notice(`The file changed since this was applied: ${change.path}`);
        return;
      }

      await this.app.vault.modify(file, before);
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : "Could not revert the file.",
      );
      return;
    }

    change.status = "pending";
    this.plugin.history.markDirty();
    new Notice(`Reverted ${change.path}`);
    this.renderMessages();
  }

  private updateBusyState(): void {
    if (this.chatSelectEl) {
      this.chatSelectEl.disabled = this.busy;
    }

    if (this.sendButtonEl) {
      this.sendButtonEl.disabled = false;
      setIcon(this.sendButtonEl, this.busy ? "square" : "send");
      this.sendButtonEl.classList.remove("is-loading");
      this.sendButtonEl.setAttribute(
        "aria-label",
        this.busy ? "Stop" : "Send",
      );
      this.sendButtonEl.setAttribute("title", this.busy ? "Stop" : "Send");
    }

    if (this.attachButtonEl) {
      this.attachButtonEl.disabled =
        this.busy || !this.plugin.settings.supportsImages;
    }

    if (this.newChatButtonEl) {
      this.newChatButtonEl.disabled = this.busy;
    }

    if (this.deleteButtonEl) {
      this.deleteButtonEl.disabled =
        this.busy || !this.plugin.history.getActiveSession();
    }
  }
}
