import { ChatChangeActions } from "./chat-change-actions";
import { ChatRequest } from "./chat-request";
import { openChatSummary } from "./chat-summary-link";
import { renderMessageList } from "./message-content";
import {
  type Component,
  ItemView,
  type WorkspaceLeaf,
} from "obsidian";
import type AiAssistantPlugin from "../main";
import { isWriting } from "../agent/change-actions";
import { canRestoreCheckpoint } from "../agent/checkpoints";
import { renderChanges } from "./change-list";
import { ChatComposer } from "./chat-composer";
import { iconButton } from "./icon-button";

export const ASSISTANT_VIEW_TYPE = "ai-assistant-view";

export class AssistantView extends ItemView {
  private readonly request: ChatRequest;
  private readonly changes: ChatChangeActions;
  private readonly plugin: AiAssistantPlugin;
  private markdownComponents: Component[] = [];
  private composer: ChatComposer | null = null;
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
    this.request = new ChatRequest(plugin, () => this.messagesEl, () => {
      this.renderChatSelect();
      this.renderMessages();
    });
    this.changes = new ChatChangeActions(
      this.app, plugin.history, () => this.busy, () => this.renderMessages(),
    );
  }

  private get busy(): boolean {
    return this.request.busy;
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
      header, "Open chat summary", "file-text", () => void openChatSummary(this.app, this.plugin.history.getActiveSession()?.summaryPath),
    );
    this.acceptAllButtonEl = iconButton(
      header, "Accept all pending changes", "check-check",
      () => void this.changes.acceptAllPendingChanges(),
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
      send: () => void this.request.send(this.composer),
      stop: () => this.request.stop(),
    });
    this.renderChatSelect();
    this.renderMessages();
    void this.plugin.vaultIndex.ensureBuilt().catch((error) => {
      console.error("AI Assistant: could not build the vault index", error);
    });
  }

  async onClose(): Promise<void> {
    this.request.close();
    this.composer?.reset();
    this.composer = null;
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
    this.request.errorMessage = null;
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

    this.unloadMarkdownComponents();
    const session = this.plugin.history.getActiveSession();
    renderMessageList({
      app: this.app,
      container: this.messagesEl,
      messages: session?.messages ?? [],
      components: this.markdownComponents,
      limit: this.assistantHistoryLimit,
      busy: this.busy,
      error: this.request.errorMessage,
      preserveScroll,
      loadEarlier: () => this.loadEarlierMessages(),
      renderProposals: (bubble, message) => {
        if (!message.changes?.length) return;
        renderChanges(bubble, message, {
          canRestore: !!session && canRestoreCheckpoint(session, message),
          acceptAll: () => this.changes.acceptAllChanges(message),
          rejectAll: () => this.changes.rejectAllChanges(message),
          restore: () => this.changes.restoreMessageCheckpoint(message),
          accept: (change) => this.changes.acceptChange(change),
          reject: (change) => this.changes.rejectChange(change),
          undo: (change) => this.changes.undoChange(change),
        });
      },
    });
    this.updateGlobalAcceptState();
  }

  private loadEarlierMessages(): void {
    if (this.busy) {
      return;
    }

    this.assistantHistoryLimit += 2;
    this.renderMessages(true);
  }

  private updateGlobalAcceptState(): void {
    if (this.acceptAllButtonEl) {
      const pending = this.changes.getPendingChanges().length;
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
