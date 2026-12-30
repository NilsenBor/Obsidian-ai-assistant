import type { ChatSession } from "../types";
import type { StoredHistory } from "./history-schema";

const encoder = new TextEncoder();

export function serializedSize(value: StoredHistory | ChatSession): number {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

export function prepareHistory(history: StoredHistory, maxBytes: number) {
  let omittedImages = false;
  const sessions = history.sessions.map((session) => ({
    ...session,
    messages: session.messages.map((message) => {
      if (!message.images?.length) return message;
      omittedImages = true;
      const copy = { ...message };
      delete copy.images;
      return copy;
    }),
  }));

  const snapshot = { ...history, sessions };
  const removed = new Set<ChatSession>();
  let size = serializedSize(snapshot);

  if (size > maxBytes) {
    const candidates = history.sessions
      .map((session, index) => ({ session, index }))
      .filter(({ session }) => session.id !== history.activeId)
      .sort((a, b) => a.session.updatedAt - b.session.updatedAt);

    // Each removed JSON array entry also removes one comma, except the last.
    for (const { session, index } of candidates) {
      const comma = sessions.length - removed.size > 1 ? 1 : 0;
      size -= serializedSize(sessions[index]) + comma;
      removed.add(session);
      if (size <= maxBytes) break;
    }
    snapshot.sessions = sessions.filter(
      (_, index) => !removed.has(history.sessions[index]),
    );
  }

  return { snapshot, removed, omittedImages, oversized: size > maxBytes };
}
