import {
  Component,
  ItemView,
  MarkdownRenderer,
  MarkdownView,
  Notice,
  setIcon,
  TFile,
  type WorkspaceLeaf,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import {
  applyFileChange,
  applyPendingChanges,
  canApplyChange,
  canUndoChange,
  undoFileChange,
} from "../agent/change-actions";
import {
  canRestoreCheckpoint,
  restoreCheckpoint,
} from "../agent/checkpoints";
import { runFileAgentTurn } from "../agent/file-agent";
import { RequestCancelledError } from "../providers/shared";
import {
  fileToDataUrl,
  getImageFilesFromDataTransfer,
  renderImagePreviews,
} from "../utils/images";
import {
  createReferenceFromEditor,
  createReferenceFromReadingContent,
  formatReferenceLines,
} from "../utils/chat-reference";
import { getVisibleMessages } from "./message-window";
import type {
  ChatMessage,
  ChatReference,
  FileChange,
  FileChangeKind,
} from "../types";

export const ASSISTANT_VIEW_TYPE = "ai-assistant-view";

function getChangeKindLabel(kind: FileChangeKind): string | null {
  switch (kind) {
    case "create":
      return "new file";
    case "delete":
      return "deleted";
    case "create-folder":
      return "new folder";
    case "delete-folder":
      return "delete folder";
    case "move-file":
      return "move/rename";
    case "move-folder":
      return "move/rename folder";
    case "duplicate-file":
      return "duplicate";
    case "duplicate-folder":
      return "duplicate folder";
    default:
      return null;
  }
}

export class AssistantView extends ItemView {
  private plugin: AiAssistantPlugin;
  private markdownComponents: Component[] = [];
  private pendingImages: string[] = [];
  private pendingReferences: ChatReference[] = [];
  private busy = false;
  private abortController: AbortController | null = null;
  private streamingText = "";
  private streamingEl: HTMLElement | null = null;
  private errorMessage: string | null = null;
  private assistantHistoryLimit = 2;
  private chatSelectEl: HTMLSelectElement | null = null;
  private newChatButtonEl: HTMLButtonElement | null = null;
  private deleteButtonEl: HTMLButtonElement | null = null;
  private acceptAllButtonEl: HTMLButtonElement | null = null;
  private summaryButtonEl: HTMLButtonElement | null = null;
  private messagesEl: HTMLElement | null = null;
  private referencesEl: HTMLElement | null = null;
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
    this.assistantHistoryLimit = 2;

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
      this.pendingReferences = [];
      this.assistantHistoryLimit = 2;

      if (this.inputEl) {
        this.inputEl.value = "";
      }

      this.renderChatSelect();
      this.renderMessages();
      this.renderAttachments();
      this.renderPendingReferences();
    });

    const summaryButton = header.createEl("button", {
      cls: "clickable-icon ai-assistant-icon-button",
      attr: {
        type: "button",
        "aria-label": "Open chat summary",
        title: "Open chat summary",
      },
    });
    setIcon(summaryButton, "file-text");
    this.summaryButtonEl = summaryButton;
    summaryButton.addEventListener("click", () => {
      void this.openChatSummary();
    });

    const acceptAllButton = header.createEl("button", {
      cls: "clickable-icon ai-assistant-icon-button",
      attr: {
        type: "button",
        "aria-label": "Accept all pending changes",
        title: "Accept all pending changes",
      },
    });
    setIcon(acceptAllButton, "check-check");
    this.acceptAllButtonEl = acceptAllButton;
    acceptAllButton.addEventListener("click", () => {
      void this.acceptAllPendingChanges();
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

    const references = composer.createDiv({ cls: "ai-assistant-references" });
    this.referencesEl = references;

    const attachments = composer.createDiv({
      cls: "ai-assistant-attachments",
    });
    this.attachmentsEl = attachments;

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
        void this.send();
      }
    });

    input.addEventListener("paste", (event) => {
      const files = getImageFilesFromDataTransfer(event.clipboardData);

      if (files.length) {
        event.preventDefault();
        void this.addImageFiles(files);
        return;
      }

      const text = event.clipboardData?.getData("text/plain") ?? "";

      if (!text) {
        return;
      }

      const reference = this.findReferenceForPastedText(text);

      if (reference) {
        event.preventDefault();
        this.pendingReferences.push(reference);
        this.renderPendingReferences();
        return;
      }

      if (this.plugin.vaultIndex.isReady()) {
        const vaultReference = this.plugin.vaultIndex.findReference(text);

        if (!vaultReference) {
          return;
        }

        event.preventDefault();
        this.pendingReferences.push(vaultReference);
        this.renderPendingReferences();
        return;
      }

      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      event.preventDefault();
      void this.handlePastedTextWithVaultIndex(text, start, end);
    });

    const actions = inputShell.createDiv({
      cls: "ai-assistant-input-actions",
    });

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
    this.renderPendingReferences();
    void this.plugin.vaultIndex.ensureBuilt();
  }

  async onClose(): Promise<void> {
    this.abortController?.abort();
    this.abortController = null;
    this.pendingImages = [];
    this.pendingReferences = [];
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
    this.pendingReferences = [];
    this.assistantHistoryLimit = 2;

    if (this.inputEl) {
      this.inputEl.value = "";
    }

    this.renderChatSelect();
    this.renderMessages();
    this.renderAttachments();
    this.renderPendingReferences();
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
    this.pendingReferences = [];
    this.assistantHistoryLimit = 2;

    if (this.inputEl) {
      this.inputEl.value = "";
    }

    this.renderChatSelect();
    this.renderMessages();
    this.renderAttachments();
    this.renderPendingReferences();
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

  private renderPendingReferences(): void {
    if (!this.referencesEl) {
      return;
    }

    this.referencesEl.empty();

    if (!this.pendingReferences.length) {
      return;
    }

    this.renderReferenceChips(
      this.referencesEl,
      this.pendingReferences,
      (index) => {
        this.pendingReferences.splice(index, 1);
        this.renderPendingReferences();
      },
    );
  }

  private renderReferenceChips(
    container: HTMLElement,
    references: ChatReference[],
    onRemove?: (index: number) => void,
  ): void {
    references.forEach((reference, index) => {
      const chip = container.createDiv({
        cls: "ai-assistant-reference-chip",
      });
      const open = chip.createEl("button", {
        cls: "ai-assistant-reference-open",
        attr: {
          type: "button",
          title: reference.path,
        },
      });
      const icon = open.createSpan({
        cls: "ai-assistant-reference-icon",
      });

      setIcon(icon, "file-text");
      open.createSpan({
        text: `${reference.name}:${formatReferenceLines(reference)}`,
      });
      open.addEventListener("click", () => {
        void this.openReference(reference);
      });

      if (onRemove) {
        const remove = chip.createEl("button", {
          cls: "clickable-icon ai-assistant-reference-remove",
          attr: {
            type: "button",
            "aria-label": "Remove context",
            title: "Remove context",
          },
        });

        setIcon(remove, "x");
        remove.addEventListener("click", (event) => {
          event.stopPropagation();
          onRemove(index);
        });
      }
    });
  }

  private findReferenceForPastedText(text: string): ChatReference | null {
    if (!text.trim()) {
      return null;
    }

    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;

      if (!(view instanceof MarkdownView) || !view.file) {
        continue;
      }

      const reference = createReferenceFromEditor(
        view.file,
        view.editor,
        text,
      );

      if (reference) {
        return reference;
      }

      if (view.getMode() === "preview") {
        const readingReference = createReferenceFromReadingContent(
          view.file,
          view.getViewData(),
          text,
        );

        if (readingReference) {
          return readingReference;
        }
      }
    }

    return null;
  }

  private async handlePastedTextWithVaultIndex(
    text: string,
    start: number,
    end: number,
  ): Promise<void> {
    await this.plugin.vaultIndex.ensureBuilt();

    if (!this.inputEl?.isConnected) {
      return;
    }

    const reference = this.plugin.vaultIndex.findReference(text);

    if (reference) {
      this.pendingReferences.push(reference);
      this.renderPendingReferences();
      return;
    }

    this.insertTextAtSelection(text, start, end);
  }

  private insertTextAtSelection(
    text: string,
    start: number,
    end: number,
  ): void {
    if (!this.inputEl?.isConnected) {
      return;
    }

    const length = this.inputEl.value.length;
    const safeStart = Math.min(Math.max(0, start), length);
    const safeEnd = Math.min(Math.max(safeStart, end), length);

    this.inputEl.setRangeText(text, safeStart, safeEnd, "end");
    this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    this.inputEl.focus();
  }

  private async openReference(reference: ChatReference): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(reference.path);

    if (!(file instanceof TFile)) {
      new Notice(`File not found: ${reference.path}`);
      return;
    }

    try {
      const existing = this.app.workspace
        .getLeavesOfType("markdown")
        .find(
          (leaf) =>
            leaf.view instanceof MarkdownView &&
            leaf.view.file?.path === reference.path,
        );
      const leaf = existing ?? this.app.workspace.getLeaf("tab");

      await leaf.openFile(file, {
        active: true,
        eState: { line: Math.max(0, reference.startLine - 1) },
      });
      await this.app.workspace.revealLeaf(leaf);

      if (leaf.view instanceof MarkdownView) {
        const editor = leaf.view.editor;
        const lineCount = editor.lineCount();

        if (lineCount > 0) {
          const start = Math.min(
            Math.max(0, reference.startLine - 1),
            lineCount - 1,
          );
          const end = Math.min(
            Math.max(start, reference.endLine - 1),
            lineCount - 1,
          );
          const from = { line: start, ch: 0 };
          const to = { line: end, ch: editor.getLine(end).length };

          editor.setSelection(from, to);
          editor.scrollIntoView({ from, to }, true);
        }
      }
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private renderMessages(preserveScroll = false): void {
    if (!this.messagesEl) {
      return;
    }

    const previousScrollHeight = preserveScroll
      ? this.messagesEl.scrollHeight
      : 0;
    const previousScrollTop = preserveScroll ? this.messagesEl.scrollTop : 0;

    this.unloadMarkdownComponents();
    this.messagesEl.empty();

    const session = this.plugin.history.getActiveSession();
    const messages = session?.messages ?? [];
    const visible = getVisibleMessages(
      messages,
      this.assistantHistoryLimit,
      (message) =>
        Boolean(
          message.changes?.some((change) => change.status === "pending"),
        ),
    );

    if (visible.hiddenCount > 0) {
      const loader = this.messagesEl.createDiv({
        cls: "ai-assistant-history-loader",
      });
      const loadButton = loader.createEl("button", {
        text: `Load earlier messages (${visible.hiddenCount})`,
        attr: { type: "button" },
      });

      loadButton.disabled = this.busy;
      loadButton.addEventListener("click", () => {
        this.loadEarlierMessages();
      });
    }

    for (const message of visible.messages) {
      const bubble = this.messagesEl.createDiv({
        cls: `ai-assistant-message ${message.role}`,
      });

      if (message.references?.length) {
        const references = bubble.createDiv({
          cls: "ai-assistant-message-references",
        });

        this.renderReferenceChips(references, message.references);
      }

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

    if (preserveScroll) {
      this.messagesEl.scrollTop =
        previousScrollTop +
        (this.messagesEl.scrollHeight - previousScrollHeight);
    } else {
      this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    }

    this.updateGlobalAcceptState();
  }

  private loadEarlierMessages(): void {
    if (this.busy) {
      return;
    }

    this.assistantHistoryLimit += 2;
    this.renderMessages(true);
  }

  private async send(): Promise<void> {
    if (this.busy || !this.inputEl) {
      return;
    }

    const text = this.inputEl.value.trim();
    const images = [...this.pendingImages];
    const references = [...this.pendingReferences];

    if (!text && !images.length && !references.length) {
      new Notice("Write a prompt, attach an image, or paste file context.");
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
      references: references.length ? references : undefined,
    };

    this.plugin.history.appendMessage(session.id, userMessage);
    void this.plugin.chatSummaries.enqueue(session.id, userMessage);

    this.inputEl.value = "";
    this.pendingImages = [];
    this.pendingReferences = [];
    this.errorMessage = null;
    this.busy = true;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    this.updateBusyState();
    this.renderChatSelect();
    this.renderMessages();
    this.renderAttachments();
    this.renderPendingReferences();

    try {
      const result = await runFileAgentTurn({
        app: this.app,
        settings: this.plugin.settings,
        apiKey: this.plugin.getApiKey(),
        messages: session.messages,
        activeFilePath: this.app.workspace.getActiveFile()?.path,
        vaultIndex: this.plugin.vaultIndex,
        signal,
        onText: (delta) => {
          this.appendStreamingText(delta);
        },
      });

      const assistantMessage: ChatMessage = {
        role: "assistant",
        text: result.text,
        changes: result.changes.length ? result.changes : undefined,
      };

      this.plugin.history.appendMessage(session.id, assistantMessage);
      void this.plugin.chatSummaries.enqueue(session.id, assistantMessage);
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
      text: "Changes",
    });

    const pendingChanges = message.changes.filter(
      (change) => change.status === "pending",
    );
    const session = this.plugin.history.getActiveSession();
    const canRestore = session ? canRestoreCheckpoint(session, message) : false;

    if (pendingChanges.length || canRestore) {
      const bulkActions = header.createDiv({
        cls: "ai-assistant-changes-actions",
      });

      if (pendingChanges.length) {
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

      if (canRestore) {
        const restore = bulkActions.createEl("button", {
          text: "Restore",
          attr: {
            type: "button",
            title: "Restore files to the state before this message",
          },
        });
        restore.addEventListener("click", () => {
          void this.restoreMessageCheckpoint(message);
        });
      }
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

      const kind = change.kind ?? "edit";

      summary.createSpan({
        cls: "ai-assistant-change-path",
        text: change.fromPath
          ? `${change.fromPath} → ${change.path}`
          : change.path,
      });

      const kindLabel = getChangeKindLabel(kind);

      if (kindLabel) {
        summary.createSpan({
          cls: "ai-assistant-change-kind",
          text: kindLabel,
        });
      }

      if (change.binary || change.files?.some((file) => file.binary)) {
        summary.createSpan({
          cls: "ai-assistant-change-kind",
          text: "binary",
        });
      }

      if (kind === "delete-folder" || kind === "duplicate-folder") {
        const fileCount = change.files?.length ?? 0;

        if (fileCount > 0) {
          const stats = summary.createSpan({
            cls: "ai-assistant-change-stats",
          });

          stats.createSpan({
            cls: `ai-assistant-change-stat ${kind === "delete-folder" ? "removed" : "added"}`,
            text: `${fileCount} file${fileCount === 1 ? "" : "s"}`,
          });
        }
      } else if (
        kind !== "create-folder" &&
        kind !== "move-file" &&
        kind !== "move-folder" &&
        !change.binary
      ) {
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
      }

      if (change.status !== "pending") {
        const statusLabel =
          change.status === "accepted"
            ? "Accepted"
            : change.status === "reverted"
              ? "Reverted"
              : "Rejected";

        summary.createSpan({
          cls: `ai-assistant-change-status ${change.status}`,
          text: statusLabel,
        });
      }

      if (change.diff) {
        const body = details.createDiv({ cls: "ai-assistant-change-body" });
        this.renderDiff(body, change.diff);
      }

      const canReview = canApplyChange(change);
      const canUndo = canUndoChange(change);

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

  private async acceptChange(change: FileChange): Promise<void> {
    if (this.busy) {
      return;
    }

    const result = await applyFileChange(this.app, change);

    if (!result.ok) {
      new Notice(result.message);
      return;
    }

    this.plugin.history.markDirty();
    new Notice(result.message);
    this.renderMessages();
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

    const result = await applyPendingChanges(this.app, pending);

    if (result.applied) {
      this.plugin.history.markDirty();
      new Notice(
        `Applied ${result.applied} change${result.applied === 1 ? "" : "s"}.`,
      );
    }

    if (result.firstError) {
      new Notice(result.firstError);
    }

    this.renderMessages();
  }

  private async acceptAllPendingChanges(): Promise<void> {
    if (this.busy) {
      return;
    }

    const pending = this.getPendingChanges();

    if (!pending.length) {
      return;
    }

    const confirmed = window.confirm(
      `Accept ${pending.length} pending change${pending.length === 1 ? "" : "s"} across all chats?`,
    );

    if (!confirmed) {
      return;
    }

    const result = await applyPendingChanges(this.app, pending);

    if (result.applied) {
      this.plugin.history.markDirty();
      new Notice(
        `Accepted ${result.applied} pending change${result.applied === 1 ? "" : "s"}.`,
      );
    }

    if (result.firstError) {
      new Notice(result.firstError);
    }

    this.renderMessages();
  }

  private getPendingChanges(): FileChange[] {
    const changes: FileChange[] = [];
    const sessions = [...this.plugin.history.getSessions()].sort(
      (left, right) => left.createdAt - right.createdAt,
    );

    for (const session of sessions) {
      for (const message of session.messages) {
        for (const change of message.changes ?? []) {
          if (change.status === "pending") {
            changes.push(change);
          }
        }
      }
    }

    return changes;
  }

  private updateGlobalAcceptState(): void {
    if (this.acceptAllButtonEl) {
      const pending = this.getPendingChanges().length;
      this.acceptAllButtonEl.disabled = this.busy || pending === 0;
      this.acceptAllButtonEl.setAttribute(
        "aria-label",
        pending
          ? `Accept all pending changes (${pending})`
          : "Accept all pending changes",
      );
      this.acceptAllButtonEl.setAttribute(
        "title",
        pending
          ? `Accept all ${pending} pending change${pending === 1 ? "" : "s"} across all chats`
          : "No pending changes",
      );
    }

    this.updateSummaryButtonState();
  }

  private updateSummaryButtonState(): void {
    if (!this.summaryButtonEl) {
      return;
    }

    const session = this.plugin.history.getActiveSession();
    const hasSummary = Boolean(session?.summaryPath);
    this.summaryButtonEl.disabled = !hasSummary;
    this.summaryButtonEl.setAttribute(
      "title",
      hasSummary ? "Open chat summary" : "Chat summary is not ready yet",
    );
  }

  private async openChatSummary(): Promise<void> {
    const session = this.plugin.history.getActiveSession();
    const path = session?.summaryPath;

    if (!path) {
      new Notice("Chat summary is not ready yet.");
      return;
    }

    const file = this.app.vault.getAbstractFileByPath(path);

    if (!(file instanceof TFile)) {
      new Notice("Chat summary file not found.");
      return;
    }

    try {
      const existing = this.app.workspace
        .getLeavesOfType("markdown")
        .find(
          (leaf) =>
            leaf.view instanceof MarkdownView &&
            leaf.view.file?.path === path,
        );
      const leaf = existing ?? this.app.workspace.getLeaf("tab");

      await leaf.openFile(file, { active: true });
      await this.app.workspace.revealLeaf(leaf);
    } catch (error) {
      new Notice(
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async restoreMessageCheckpoint(
    message: ChatMessage,
  ): Promise<void> {
    if (this.busy) {
      return;
    }

    const session = this.plugin.history.getActiveSession();

    if (!session) {
      return;
    }

    const confirmed = window.confirm(
      "Restore files to the state before this message? Changes from this and later AI messages will be reverted.",
    );

    if (!confirmed) {
      return;
    }

    const result = await restoreCheckpoint(this.app, session, message);

    if (!result.ok) {
      this.plugin.history.markDirty();
      new Notice(result.error ?? "Could not restore the checkpoint.");
      this.renderMessages();
      return;
    }

    this.plugin.history.markDirty();
    const parts = [
      `${result.reverted} change${result.reverted === 1 ? "" : "s"} reverted`,
    ];

    if (result.cleared) {
      parts.push(
        `${result.cleared} pending change${result.cleared === 1 ? "" : "s"} rejected`,
      );
    }

    new Notice(`Checkpoint restored: ${parts.join(", ")}.`);
    this.renderMessages();
  }

  private rejectChange(change: FileChange): void {
    if (this.busy || change.status !== "pending") {
      return;
    }

    change.status = "rejected";
    delete change.before;
    delete change.after;
    delete change.files;
    delete change.folders;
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
      delete change.files;
      delete change.folders;
    }

    this.plugin.history.markDirty();
    this.renderMessages();
  }

  private async undoChange(change: FileChange): Promise<void> {
    if (this.busy) {
      return;
    }

    const result = await undoFileChange(this.app, change);

    if (!result.ok) {
      new Notice(result.message);
      return;
    }

    this.plugin.history.markDirty();
    new Notice(result.message);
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

    this.updateGlobalAcceptState();
  }
}
