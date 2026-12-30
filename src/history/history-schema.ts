import type {
  ChatMessage,
  ChatReference,
  ChatSession,
  FileChange,
} from "../types";

export interface StoredHistory {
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

export function isChatSession(value: unknown): value is ChatSession {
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
