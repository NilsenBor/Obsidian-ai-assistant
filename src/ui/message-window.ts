import type { ChatMessage } from "../types";

export interface MessageWindow {
  messages: ChatMessage[];
  startIndex: number;
  hiddenCount: number;
}

export function getVisibleMessages(
  messages: ChatMessage[],
  assistantLimit: number,
  mustInclude?: (message: ChatMessage) => boolean,
): MessageWindow {
  if (!messages.length) {
    return { messages: [], startIndex: 0, hiddenCount: 0 };
  }

  const limit = Math.max(1, Math.floor(assistantLimit));
  let assistants = 0;
  let startIndex = messages.length;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    startIndex = index;

    if (messages[index].role === "assistant") {
      assistants += 1;

      if (assistants >= limit) {
        break;
      }
    }
  }

  if (
    assistants >= limit &&
    startIndex > 0 &&
    messages[startIndex - 1].role === "user"
  ) {
    startIndex -= 1;
  }

  if (mustInclude) {
    const requiredIndex = messages.findIndex(mustInclude);

    if (requiredIndex !== -1 && requiredIndex < startIndex) {
      startIndex = requiredIndex;

      if (startIndex > 0 && messages[startIndex - 1].role === "user") {
        startIndex -= 1;
      }
    }
  }

  return {
    messages: messages.slice(startIndex),
    startIndex,
    hiddenCount: startIndex,
  };
}
