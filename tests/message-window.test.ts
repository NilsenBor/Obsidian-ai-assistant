import { describe, expect, it } from "vitest";
import { getVisibleMessages } from "../src/ui/message-window";
import type { ChatMessage } from "../src/types";

function message(
  role: "user" | "assistant",
  text: string,
): ChatMessage {
  return { role, text };
}

describe("message window", () => {
  it("shows the last two assistant responses with their prompts", () => {
    const messages = [
      message("user", "u1"),
      message("assistant", "a1"),
      message("user", "u2"),
      message("assistant", "a2"),
      message("user", "u3"),
      message("assistant", "a3"),
    ];

    const visible = getVisibleMessages(messages, 2);

    expect(visible.startIndex).toBe(2);
    expect(visible.hiddenCount).toBe(2);
    expect(visible.messages.map((item) => item.text)).toEqual([
      "u2",
      "a2",
      "u3",
      "a3",
    ]);
  });

  it("shows all messages when there are fewer assistant responses than the limit", () => {
    const messages = [
      message("user", "u1"),
      message("assistant", "a1"),
    ];

    const visible = getVisibleMessages(messages, 2);

    expect(visible.hiddenCount).toBe(0);
    expect(visible.messages).toEqual(messages);
  });

  it("keeps a message with a required pending change visible", () => {
    const messages = [
      message("user", "u1"),
      message("assistant", "a1"),
      message("user", "u2"),
      message("assistant", "a2"),
      message("user", "u3"),
      message("assistant", "a3"),
    ];

    const visible = getVisibleMessages(
      messages,
      2,
      (item) => item.text === "a1",
    );

    expect(visible.startIndex).toBe(0);
    expect(visible.hiddenCount).toBe(0);
  });
});
