import { Component, MarkdownRenderer, type App } from "obsidian";
import type { ChatMessage } from "../types";
import { getVisibleMessages } from "./message-window";
import { renderReferenceChips } from "./chat-references";

export function renderMessageContent(app: App, parent: HTMLElement, message: ChatMessage, components: Component[]): HTMLElement {
  const bubble = parent.createDiv({
    cls: `ai-assistant-message ${message.role}`,
  });

  if (message.references?.length) {
    const references = bubble.createDiv({
      cls: "ai-assistant-message-references",
    });

    renderReferenceChips(app, references, message.references);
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
      components.push(component);
      void MarkdownRenderer.render(
        app,
        message.text,
        container,
        app.workspace.getActiveFile()?.path ?? "",
        component,
      );
    } else {
      bubble.createDiv({
        cls: "ai-assistant-message-text",
        text: message.text,
      });
    }
  }

  return bubble;
}

interface MessageListOptions {
  app: App;
  container: HTMLElement;
  messages: ChatMessage[];
  components: Component[];
  limit: number;
  busy: boolean;
  error: string | null;
  preserveScroll: boolean;
  loadEarlier(): void;
  renderProposals(bubble: HTMLElement, message: ChatMessage): void;
}

export function renderMessageList(options: MessageListOptions): void {
  const {
    app, container, messages, components, limit, busy, error,
    preserveScroll, loadEarlier, renderProposals,
  } = options;
  const previousScrollHeight = preserveScroll
    ? container.scrollHeight
    : 0;
  const previousScrollTop = preserveScroll ? container.scrollTop : 0;

  container.empty();

  const visible = getVisibleMessages(
    messages,
    limit,
    (message) =>
      Boolean(
        message.changes?.some((change) => change.status === "pending"),
      ),
  );

  if (visible.hiddenCount > 0) {
    const loader = container.createDiv({
      cls: "ai-assistant-history-loader",
    });
    const loadButton = loader.createEl("button", {
      text: `Load earlier messages (${visible.hiddenCount})`,
      attr: { type: "button" },
    });

    loadButton.disabled = busy;
    loadButton.addEventListener("click", () => {
      loadEarlier();
    });
  }

  for (const message of visible.messages) {
    const bubble = renderMessageContent(app, container, message, components);

    renderProposals(bubble, message);
  }

  if (!messages.length && !busy && !error) {
    container.createDiv({
      cls: "ai-assistant-empty",
      text: "Start a conversation. Chats are saved locally on this device.",
    });
  }

  if (busy) {
    container.createDiv({
      cls: "ai-assistant-message assistant ai-assistant-pending",
      text: "Thinking…",
    });
  }

  if (error) {
    container.createDiv({
      cls: "ai-assistant-message error",
      text: error,
    });
  }

  if (preserveScroll) {
    container.scrollTop =
      previousScrollTop +
      (container.scrollHeight - previousScrollHeight);
  } else {
    container.scrollTop = container.scrollHeight;
  }
}
