import type { App } from "obsidian";
import type { ChatMessage, ChatSession } from "../types";
import { isChatSession, type StoredHistory } from "./history-schema";
import { prepareHistory, serializedSize } from "./history-storage";

const HISTORY_VERSION = 1;
const STORAGE_KEY = "ai-assistant-chat-history";
const SAVE_DELAY_MS = 250;
const NEW_CHAT_TITLE = "New chat";
const DEFAULT_MAX_HISTORY_BYTES = 4 * 1024 * 1024;

function titleFromMessage(message: ChatMessage): string {
  const text = message.text.trim().replace(/\s+/g, " ");
  const title = text || message.references?.[0]?.name || "Image";

  return title.length > 48 ? `${title.slice(0, 45)}…` : title;
}

export class ChatHistoryStore {
  private readonly app: App;
  private readonly onWarning?: (message: string) => void;
  private readonly getMaxHistoryBytes?: () => number;
  private cache: StoredHistory | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private warnedAboutImages = false;

  constructor(
    app: App,
    onWarning?: (message: string) => void,
    getMaxHistoryBytes?: () => number,
  ) {
    this.app = app;
    this.onWarning = onWarning;
    this.getMaxHistoryBytes = getMaxHistoryBytes;
  }

  private getHistory(): StoredHistory {
    if (this.cache) {
      return this.cache;
    }

    let raw: unknown = null;

    try {
      raw = this.app.loadLocalStorage(STORAGE_KEY);
    } catch (error) {
      console.error("AI Assistant: could not read chat history", error);
    }

    const history = raw as Partial<StoredHistory> | null;
    const sessions = Array.isArray(history?.sessions)
      ? history.sessions.filter(isChatSession)
      : [];
    let activeId = typeof history?.activeId === "string" ? history.activeId : null;

    if (activeId && !sessions.some((session) => session.id === activeId)) {
      activeId = null;
    }

    this.cache = {
      version: HISTORY_VERSION,
      activeId,
      sessions,
    };

    return this.cache;
  }

  getSessions(): ChatSession[] {
    return [...this.getHistory().sessions].sort(
      (left, right) => right.updatedAt - left.updatedAt,
    );
  }

  getSession(id: string): ChatSession | undefined {
    return this.getHistory().sessions.find((session) => session.id === id);
  }

  getActiveId(): string | null {
    return this.getHistory().activeId;
  }

  getActiveSession(): ChatSession | null {
    const history = this.getHistory();

    if (!history.activeId) {
      return null;
    }

    return this.getSession(history.activeId) ?? null;
  }

  setActive(id: string | null): void {
    const history = this.getHistory();

    history.activeId =
      id && history.sessions.some((session) => session.id === id) ? id : null;
    this.scheduleSave();
  }

  createSession(): ChatSession {
    const now = Date.now();
    const session: ChatSession = {
      id: `chat-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      title: NEW_CHAT_TITLE,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    const history = this.getHistory();

    history.sessions.push(session);
    history.activeId = session.id;
    this.scheduleSave();

    return session;
  }

  appendMessage(sessionId: string, message: ChatMessage): ChatSession | null {
    const session = this.getSession(sessionId);

    if (!session) {
      return null;
    }

    session.messages.push(message);
    session.updatedAt = Date.now();

    if (session.title === NEW_CHAT_TITLE && message.role === "user") {
      session.title = titleFromMessage(message);
    }

    this.scheduleSave();
    return session;
  }

  deleteSession(id: string): void {
    const history = this.getHistory();
    const index = history.sessions.findIndex((session) => session.id === id);

    if (index === -1) {
      return;
    }

    history.sessions.splice(index, 1);

    if (history.activeId === id) {
      const next = [...history.sessions].sort(
        (left, right) => right.updatedAt - left.updatedAt,
      )[0];

      history.activeId = next?.id ?? null;
    }

    this.scheduleSave();
  }

  flush(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    this.saveNow();
  }

  markDirty(): void {
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
    }

    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, SAVE_DELAY_MS);
  }

  private saveNow(): void {
    const history = this.cache;
    if (!history) return;

    const maxBytes = this.getHistoryLimitBytes();
    if (serializedSize(history) <= maxBytes) {
      try {
        this.app.saveLocalStorage(STORAGE_KEY, history);
        this.warnedAboutImages = false;
        return;
      } catch {
        // The device storage quota can be smaller than the configured limit.
      }
    }

    const { snapshot, removed, oversized, omittedImages } = prepareHistory(
      history,
      maxBytes,
    );
    try {
      this.app.saveLocalStorage(STORAGE_KEY, snapshot);
    } catch (error) {
      console.error("AI Assistant: could not save chat history", error);
      this.onWarning?.("Could not save chat history.");
      return;
    }

    // Keep live session references and attachments until persistence succeeds.
    if (removed.size) {
      history.sessions = history.sessions.filter((session) => !removed.has(session));
    }

    const reasons: string[] = [];
    if (removed.size) {
      const count = removed.size;
      reasons.push(`${count} oldest chat${count === 1 ? "" : "s"} removed`);
    }
    if (oversized) reasons.push("the current chat is larger than the limit");
    if (omittedImages && !this.warnedAboutImages) reasons.push("images were not saved");
    this.warnedAboutImages = omittedImages;

    if (reasons.length) {
      this.onWarning?.(`Chat history exceeded the size limit; ${reasons.join("; ")}.`);
    }
  }

  private getHistoryLimitBytes(): number {
    const configured = this.getMaxHistoryBytes?.();

    return configured && Number.isFinite(configured) && configured > 0
      ? Math.floor(configured)
      : DEFAULT_MAX_HISTORY_BYTES;
  }
}
