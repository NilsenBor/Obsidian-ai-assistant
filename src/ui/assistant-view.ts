import {
  Component,
  ItemView,
  MarkdownRenderer,
  MarkdownView,
  Notice,
  TFile,
  type WorkspaceLeaf,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import {
  applyFileChange,
  applyPendingChanges,
  isWriting,
  undoFileChange,
} from "../agent/change-actions";
import {
  canRestoreCheckpoint,
  restoreCheckpoint,
} from "../agent/checkpoints";
import { runFileAgentTurn } from "../agent/file-agent";
import { RequestCancelledError } from "../providers/http";
import { renderChanges } from "./change-list";
import { ChatComposer } from "./chat-composer";
import { renderReferenceChips } from "./chat-references";
import { iconButton } from "./icon-button";
import { getVisibleMessages } from "./message-window";
import type { ChatMessage, FileChange } from "../types";

export const ASSISTANT_VIEW_TYPE = "ai-assistant-view";

export class AssistantView extends ItemView {
  private readonly plugin: AiAssistantPlugin;
  private markdownComponents: Component[] = [];
  private composer: ChatComposer | null = null;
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

  constructor(leaf: WorkspaceLeaf, plugin: AiAssistantPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  private get busy(): boolean {
    return this.abortController !== null;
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
      this.selectChat(chatSelect.value || null);
    });
    this.summaryButtonEl = iconButton(
      header, "Open chat summary", "file-text", () => void this.openChatSummary(),
    );
    this.acceptAllButtonEl = iconButton(
      header, "Accept all pending changes", "check-check",
      () => void this.acceptAllPendingChanges(),
    );
    this.newChatButtonEl = iconButton(
      header, "New chat", "plus", () => this.selectChat(null),
    );
    this.deleteButtonEl = iconButton(
      header, "Delete chat", "trash-2", () => this.deleteCurrentChat(),
    );

    this.messagesEl = root.createDiv({ cls: "ai-assistant-messages" });
    this.composer = new ChatComposer(root, {
      app: this.app,
      index: this.plugin.vaultIndex,
      supportsImages: () => this.plugin.settings.supportsImages,
      send: () => void this.send(),
      stop: () => this.abortController?.abort(),
    });
    this.renderChatSelect();
    this.renderMessages();
    void this.plugin.vaultIndex.ensureBuilt().catch((error) => {
      console.error("AI Assistant: could not build the vault index", error);
    });
  }

  async onClose(): Promise<void> {
    this.abortController?.abort();
    this.abortController = null;
    this.composer?.reset();
    this.composer = null;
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

  private selectChat(id: string | null): void {
    if (this.busy) return;
    this.plugin.history.setActive(id);
    this.resetChat();
  }

  private resetChat(): void {
    this.errorMessage = null;
    this.assistantHistoryLimit = 2;
    this.composer?.reset();
    this.renderChatSelect();
    this.renderMessages();
  }

  private deleteCurrentChat(): void {
    if (isWriting(this.app) || this.busy) {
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
    this.resetChat();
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

        renderReferenceChips(this.app, references, message.references);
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
        const session = this.plugin.history.getActiveSession();
        renderChanges(bubble, message, {
          canRestore: !!session && canRestoreCheckpoint(session, message),
          acceptAll: () => this.acceptAllChanges(message),
          rejectAll: () => this.rejectAllChanges(message),
          restore: () => this.restoreMessageCheckpoint(message),
          accept: (change) => this.acceptChange(change),
          reject: (change) => this.rejectChange(change),
          undo: (change) => this.undoChange(change),
        });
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
    if (this.busy || !this.composer) return;
    const userMessage = this.composer.message();
    if (!userMessage) return;

    let session = this.plugin.history.getActiveSession();

    if (!session) {
      session = this.plugin.history.createSession();
    }

    this.plugin.history.appendMessage(session.id, userMessage);
    void this.plugin.chatSummaries.enqueue(session.id, userMessage);

    this.composer.reset();
    this.errorMessage = null;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    this.renderChatSelect();
    this.renderMessages();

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
          if (!signal.aborted) this.appendStreamingText(delta);
        },
      });

      if (signal.aborted) return;
      const assistantMessage: ChatMessage = {
        role: "assistant",
        text: result.text,
        changes: result.changes.length ? result.changes : undefined,
      };

      this.plugin.history.appendMessage(session.id, assistantMessage);
      void this.plugin.chatSummaries.enqueue(session.id, assistantMessage);
    } catch (error) {
      if (this.abortController?.signal !== signal) return;
      if (signal.aborted || error instanceof RequestCancelledError) {
        this.errorMessage = null;
      } else {
        this.errorMessage =
          error instanceof Error ? error.message : String(error);
      }
    } finally {
      // A closed or reopened view no longer owns this response.
      if (this.abortController?.signal === signal) {
        this.abortController = null;
        this.clearStreaming();
        this.renderChatSelect();
        this.renderMessages();
      }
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

    await this.applyBatch(pending);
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

    await this.applyBatch(pending);
  }

  private async applyBatch(pending: FileChange[]): Promise<void> {
    const result = await applyPendingChanges(this.app, pending);
    this.plugin.history.markDirty();
    if (result.firstError) {
      new Notice(result.firstError);
    } else {
      new Notice(`Applied ${result.applied} change${result.applied === 1 ? "" : "s"}.`);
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
    if (isWriting(this.app) || this.busy || change.status !== "pending") {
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
    if (isWriting(this.app) || this.busy) {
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

    this.composer?.setBusy(this.busy);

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
