import { TFile, TFolder, type App } from "obsidian";
import { requestText } from "../providers";
import type {
  AiAssistantSettings,
  ChatMessage,
  ChatSession,
} from "../types";
import { formatUserMessageText } from "../agent/context-window";
import type { ChatHistoryStore } from "./chat-history-store";

const SUMMARY_FOLDER = "AI Assistant Chats";
const SUMMARY_SYSTEM_PROMPT =
  "You maintain a concise Markdown summary of an Obsidian chat. Update the existing summary based on the new message. Preserve important facts, decisions, requested and proposed file changes, open questions, and conclusions. Use short headings and bullet points when useful. Do not invent details. Return only the Markdown summary body; do not include a chat title, timestamps, or code fences.";

export interface ChatSummaryManagerOptions {
  app: App;
  history: ChatHistoryStore;
  getSettings: () => AiAssistantSettings;
  getApiKey: () => string;
  onError?: (message: string) => void;
}

export class ChatSummaryManager {
  private app: App;
  private history: ChatHistoryStore;
  private getSettings: () => AiAssistantSettings;
  private getApiKey: () => string;
  private onError?: (message: string) => void;
  private queues = new Map<string, Promise<void>>();

  constructor(options: ChatSummaryManagerOptions) {
    this.app = options.app;
    this.history = options.history;
    this.getSettings = options.getSettings;
    this.getApiKey = options.getApiKey;
    this.onError = options.onError;
  }

  enqueue(sessionId: string, message: ChatMessage): Promise<void> {
    const previous = this.queues.get(sessionId) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(() => this.update(sessionId, message))
      .catch((error) => {
        this.onError?.(
          error instanceof Error
            ? error.message
            : "Could not update chat summary.",
        );
      })
      .finally(() => {
        if (this.queues.get(sessionId) === next) {
          this.queues.delete(sessionId);
        }
      });

    this.queues.set(sessionId, next);
    return next;
  }

  async flush(): Promise<void> {
    await Promise.all([...this.queues.values()]);
  }

  private async update(sessionId: string, message: ChatMessage): Promise<void> {
    const session = this.history.getSession(sessionId);

    if (!session) {
      return;
    }

    const messageIndex = session.messages.indexOf(message);

    if (messageIndex === -1) {
      return;
    }

    const settings = this.getSettings();
    const apiKey = this.getApiKey();
    const currentSummary = session.summary?.trim() ?? "";
    const prompt = currentSummary
      ? buildIncrementalPrompt(session, currentSummary, message)
      : buildInitialPrompt(
          session,
          session.messages.slice(0, messageIndex + 1),
        );
    const summarySettings: AiAssistantSettings = {
      ...settings,
      systemPrompt: SUMMARY_SYSTEM_PROMPT,
      rules: "",
    };
    const summary = stripOuterCodeFence(
      (
        await requestText({
          settings: summarySettings,
          apiKey,
          messages: [{ role: "user", text: prompt }],
        })
      ).trim(),
    );

    if (!summary) {
      throw new Error("The provider returned an empty chat summary.");
    }

    if (!this.history.getSession(sessionId)) {
      return;
    }

    const filePath = session.summaryPath ?? getSummaryPath(session);
    const content = renderSummaryFile(session.title, summary);

    await writeSummaryFile(this.app, filePath, content);
    session.summary = summary;
    session.summaryPath = filePath;
    this.history.markDirty();
  }
}

function buildInitialPrompt(
  session: ChatSession,
  messages: ChatMessage[],
): string {
  const transcript = messages
    .map(formatMessageForSummary)
    .join("\n\n");

  return [
    `Chat title: ${session.title}`,
    "",
    "Chat so far:",
    transcript,
    "",
    "Create a concise Markdown summary of this chat. Return only the summary body.",
  ].join("\n");
}

function buildIncrementalPrompt(
  session: ChatSession,
  currentSummary: string,
  message: ChatMessage,
): string {
  return [
    `Chat title: ${session.title}`,
    "",
    "Current summary:",
    currentSummary,
    "",
    "New message:",
    formatMessageForSummary(message),
    "",
    "Update the summary to include this message. Return only the updated summary body.",
  ].join("\n");
}

function formatMessageForSummary(message: ChatMessage): string {
  const role = message.role === "user" ? "User" : "Assistant";
  const text =
    message.role === "user"
      ? formatUserMessageText(message)
      : message.text;
  const parts: string[] = [];

  if (text.trim()) {
    parts.push(text.trim());
  }

  if (message.images?.length) {
    parts.push(
      `[${message.images.length} image${message.images.length === 1 ? "" : "s"} attached]`,
    );
  }

  if (message.changes?.length) {
    parts.push(
      message.changes
        .map((change) => {
          const kind = change.kind ?? "edit";
          const from = change.fromPath ? `${change.fromPath} -> ` : "";
          return `[file change: ${kind} ${from}${change.path} (${change.status})]`;
        })
        .join("\n"),
    );
  }

  return `${role}:\n${parts.join("\n") || "(empty message)"}`;
}

function renderSummaryFile(title: string, summary: string): string {
  return [
    `# ${title || "Chat"}`,
    "",
    `_Updated: ${new Date().toISOString()}_`,
    "",
    summary.trim(),
    "",
  ].join("\n");
}

function getSummaryPath(session: ChatSession): string {
  if (session.summaryPath) {
    return session.summaryPath;
  }

  const title = sanitizeFileName(session.title || "Chat");
  const suffix = session.id.split("-").pop() || session.id;
  return `${SUMMARY_FOLDER}/${title} - ${suffix}.md`;
}

function sanitizeFileName(value: string): string {
  const sanitized = value
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 80);

  return sanitized || "Chat";
}

async function writeSummaryFile(
  app: App,
  path: string,
  content: string,
): Promise<void> {
  await ensureSummaryFolder(app);

  const existing = app.vault.getAbstractFileByPath(path);

  if (existing instanceof TFile) {
    await app.vault.modify(existing, content);
    return;
  }

  if (existing) {
    throw new Error(`Summary path is not a file: ${path}`);
  }

  await app.vault.create(path, content);
}

async function ensureSummaryFolder(app: App): Promise<void> {
  const parts = SUMMARY_FOLDER.split("/");
  let current = "";

  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const existing = app.vault.getAbstractFileByPath(current);

    if (!existing) {
      await app.vault.createFolder(current);
    } else if (!(existing instanceof TFolder)) {
      throw new Error(`Cannot create summary folder: ${current}`);
    }
  }
}

function stripOuterCodeFence(text: string): string {
  const match = text.match(
    /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i,
  );
  return (match ? match[1] : text).trim();
}
