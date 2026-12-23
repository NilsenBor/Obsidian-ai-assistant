import type { App } from "obsidian";
import type {
  ChatMessage,
  ChatReference,
  ChatSession,
  FileChange,
} from "../types";

const HISTORY_VERSION = 1;
const STORAGE_KEY = "ai-assistant-chat-history";
const SAVE_DELAY_MS = 250;
const NEW_CHAT_TITLE = "New chat";
const DEFAULT_MAX_HISTORY_BYTES = 4 * 1024 * 1024;

interface StoredHistory {
  version: number;
  activeId: string | null;
  sessions: ChatSession[];
}

function isFileChange(value: unknown): value is FileChange {
  if (!value || typeof value !== "object") {
    return false;
  }

  const change = value as Partial<FileChange>;

  return (
    typeof change.path === "string" &&
    typeof change.diff === "string" &&
    typeof change.additions === "number" &&
    Number.isFinite(change.additions) &&
    typeof change.deletions === "number" &&
    Number.isFinite(change.deletions) &&
    (change.kind === undefined ||
      change.kind === "edit" ||
      change.kind === "create" ||
      change.kind === "delete" ||
      change.kind === "create-folder" ||
      change.kind === "delete-folder" ||
      change.kind === "move-file" ||
      change.kind === "move-folder" ||
      change.kind === "duplicate-file" ||
      change.kind === "duplicate-folder") &&
    (change.fromPath === undefined || typeof change.fromPath === "string") &&
    (change.status === "pending" ||
      change.status === "accepted" ||
      change.status === "rejected" ||
      change.status === "reverted") &&
    (change.before === undefined || typeof change.before === "string") &&
    (change.after === undefined || typeof change.after === "string") &&
    (change.binary === undefined || typeof change.binary === "boolean") &&
    (change.files === undefined ||
      (Array.isArray(change.files) &&
        change.files.every(
          (file) =>
            file &&
            typeof file === "object" &&
            typeof (file as { path?: unknown }).path === "string" &&
            typeof (file as { content?: unknown }).content === "string" &&
            ((file as { binary?: unknown }).binary === undefined ||
              typeof (file as { binary?: unknown }).binary === "boolean"),
        ))) &&
    (change.folders === undefined ||
      (Array.isArray(change.folders) &&
        change.folders.every((folder) => typeof folder === "string")))
  );
}

function isChatReference(value: unknown): value is ChatReference {
  if (!value || typeof value !== "object") {
    return false;
  }

  const reference = value as Partial<ChatReference>;

  return (
    typeof reference.path === "string" &&
    typeof reference.name === "string" &&
    typeof reference.startLine === "number" &&
    Number.isFinite(reference.startLine) &&
    reference.startLine >= 1 &&
    typeof reference.endLine === "number" &&
    Number.isFinite(reference.endLine) &&
    reference.endLine >= reference.startLine &&
    typeof reference.text === "string"
  );
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") {
    return false;
  }

  const message = value as Partial<ChatMessage>;

  return (
    (message.role === "user" || message.role === "assistant") &&
    typeof message.text === "string" &&
    (message.images === undefined ||
      (Array.isArray(message.images) &&
        message.images.every((image) => typeof image === "string"))) &&
    (message.references === undefined ||
      (Array.isArray(message.references) &&
        message.references.every(isChatReference))) &&
    (message.changes === undefined ||
      (Array.isArray(message.changes) &&
        message.changes.every(isFileChange)))
  );
}

function isChatSession(value: unknown): value is ChatSession {
  if (!value || typeof value !== "object") {
    return false;
  }

  const session = value as Partial<ChatSession>;

  return (
    typeof session.id === "string" &&
    typeof session.title === "string" &&
    typeof session.createdAt === "number" &&
    Number.isFinite(session.createdAt) &&
    typeof session.updatedAt === "number" &&
    Number.isFinite(session.updatedAt) &&
    Array.isArray(session.messages) &&
    session.messages.every(isChatMessage) &&
    (session.summary === undefined || typeof session.summary === "string") &&
    (session.summaryPath === undefined ||
      typeof session.summaryPath === "string")
  );
}

function titleFromMessage(message: ChatMessage): string {
  const text = message.text.trim().replace(/\s+/g, " ");
  const title = text || message.references?.[0]?.name || "Image";

  return title.length > 48 ? `${title.slice(0, 45)}…` : title;
}

export class ChatHistoryStore {
  private app: App;
  private onWarning?: (message: string) => void;
  private getMaxHistoryBytes?: () => number;
  private cache: StoredHistory | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private imagesDropped = false;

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
    if (!this.cache) {
      return;
    }

    const maxBytes = this.getHistoryLimitBytes();
    const imagesWereDropped = this.imagesDropped;
    const fullSize = this.serializedSize(this.cache);
    const withoutImagesSize = this.serializedSize(
      this.getHistoryWithoutImages(this.cache),
    );

    if (this.imagesDropped || fullSize > maxBytes) {
      let droppedChats = 0;

      if (withoutImagesSize > maxBytes) {
        droppedChats = this.dropOldestChatsToFit(maxBytes);
      }

      this.imagesDropped = true;
      const finalSize = this.serializedSize(
        this.getHistoryWithoutImages(this.cache),
      );
      const reasons: string[] = [];

      if (droppedChats > 0) {
        reasons.push(
          `${droppedChats} oldest chat${droppedChats === 1 ? "" : "s"} removed`,
        );
      }

      if (finalSize > maxBytes) {
        reasons.push("the current chat is larger than the limit");
      }

      if (reasons.length) {
        this.onWarning?.(
          `Chat history exceeded the size limit; ${reasons.join("; ")}.`,
        );
      } else if (!imagesWereDropped && fullSize > maxBytes) {
        this.onWarning?.(
          "Chat history is too large, so images were not saved. Text history is saved.",
        );
      }

      this.saveWithoutImagesSafely();
      return;
    }

    try {
      this.app.saveLocalStorage(STORAGE_KEY, this.cache);
    } catch {
      this.imagesDropped = true;
      try {
        this.persistWithoutImages();
        this.onWarning?.(
          "Chat history is too large, so images were not saved. Text history is saved.",
        );
      } catch (error) {
        console.error("AI Assistant: could not save chat history", error);
        this.onWarning?.("Could not save chat history.");
      }
    }
  }

  private getHistoryLimitBytes(): number {
    const configured = this.getMaxHistoryBytes?.();

    return configured && Number.isFinite(configured) && configured > 0
      ? Math.floor(configured)
      : DEFAULT_MAX_HISTORY_BYTES;
  }

  private serializedSize(history: StoredHistory): number {
    return new TextEncoder().encode(JSON.stringify(history)).byteLength;
  }

  private getHistoryWithoutImages(history: StoredHistory): StoredHistory {
    return {
      version: history.version,
      activeId: history.activeId,
      sessions: history.sessions.map((session) => ({
        ...session,
        messages: session.messages.map((message) => {
          if (!message.images?.length) {
            return message;
          }

          const copy = { ...message };
          delete copy.images;
          return copy;
        }),
      })),
    };
  }

  private dropOldestChatsToFit(maxBytes: number): number {
    if (!this.cache) {
      return 0;
    }

    const history = this.cache;

    if (
      this.serializedSize(this.getHistoryWithoutImages(history)) <= maxBytes
    ) {
      return 0;
    }

    let dropped = 0;
    const candidates = [...history.sessions]
      .filter((session) => session.id !== history.activeId)
      .sort((left, right) => left.updatedAt - right.updatedAt);

    for (const session of candidates) {
      history.sessions = history.sessions.filter(
        (item) => item.id !== session.id,
      );
      dropped += 1;

      if (
        this.serializedSize(this.getHistoryWithoutImages(history)) <=
        maxBytes
      ) {
        break;
      }
    }

    return dropped;
  }

  private saveWithoutImagesSafely(): void {
    try {
      this.persistWithoutImages();
    } catch (error) {
      console.error("AI Assistant: could not save chat history", error);
      this.onWarning?.("Could not save chat history.");
    }
  }

  private persistWithoutImages(): void {
    if (!this.cache) {
      return;
    }

    this.app.saveLocalStorage(
      STORAGE_KEY,
      this.getHistoryWithoutImages(this.cache),
    );
  }
}
