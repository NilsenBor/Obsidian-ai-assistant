import { runFileAgentTurn } from "../agent/file-agent";
import type AiAssistantPlugin from "../main";
import { RequestCancelledError } from "../providers/http";
import type { ChatMessage } from "../types";
import type { ChatComposer } from "./chat-composer";

export class ChatRequest {
  private abortController: AbortController | null = null;
  private streamingText = "";
  private streamingEl: HTMLElement | null = null;
  errorMessage: string | null = null;

  constructor(
    private readonly plugin: AiAssistantPlugin,
    private readonly getMessages: () => HTMLElement | null,
    private readonly onChange: () => void,
  ) {}

  get busy(): boolean {
    return this.abortController !== null;
  }

  stop(): void {
    this.abortController?.abort();
  }

  close(): void {
    this.stop();
    this.abortController = null;
    this.clearStreaming();
  }

  async send(composer: ChatComposer | null): Promise<void> {
    if (this.busy || !composer) return;
    const userMessage = composer.message();
    if (!userMessage) return;

    let session = this.plugin.history.getActiveSession();

    if (!session) {
      session = this.plugin.history.createSession();
    }

    this.plugin.history.appendMessage(session.id, userMessage);
    void this.plugin.chatSummaries.enqueue(session.id, userMessage);

    composer.reset();
    this.errorMessage = null;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    this.onChange();

    try {
      const result = await runFileAgentTurn({
        app: this.plugin.app,
        settings: this.plugin.settings,
        apiKey: this.plugin.getApiKey(),
        messages: session.messages,
        activeFilePath: this.plugin.app.workspace.getActiveFile()?.path,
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
        this.onChange();
      }
    }
  }

  private appendStreamingText(delta: string): void {
    const messagesEl = this.getMessages();
    if (!messagesEl) {
      return;
    }

    if (!this.streamingEl) {
      messagesEl.querySelector(".ai-assistant-pending")?.remove();
      this.streamingEl = messagesEl.createDiv({
        cls: "ai-assistant-message assistant ai-assistant-streaming",
      });
      this.streamingEl.textContent = "";
    }

    this.streamingText += delta;
    this.streamingEl.textContent = this.streamingText;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  private clearStreaming(): void {
    this.streamingEl?.remove();
    this.streamingEl = null;
    this.streamingText = "";
  }
}
