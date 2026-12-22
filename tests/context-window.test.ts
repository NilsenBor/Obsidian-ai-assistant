import { describe, expect, it } from "vitest";
import {
  formatUserMessageText,
  prepareContextWindow,
} from "../src/agent/context-window";
import type { ChatMessage } from "../src/types";

describe("context window", () => {
  it("keeps recent messages and summarizes older ones", () => {
    const messages: ChatMessage[] = [
      {
        role: "user",
        text: "old question ".repeat(200),
      },
      {
        role: "assistant",
        text: "old answer ".repeat(200),
      },
      {
        role: "user",
        text: "recent question",
      },
    ];

    const prepared = prepareContextWindow(messages, 4500);

    expect(prepared.messages).toHaveLength(1);
    expect(prepared.messages[0].text).toBe("recent question");
    expect(prepared.omittedCount).toBe(2);
    expect(prepared.summary).toContain("User:");
    expect(prepared.summary).toContain("old question");
    expect(prepared.summary).toContain("Assistant:");
    expect(prepared.summary).toContain("old answer");
  });

  it("always keeps the latest message even when it exceeds the budget", () => {
    const messages: ChatMessage[] = [
      {
        role: "user",
        text: "latest ".repeat(2000),
      },
    ];

    const prepared = prepareContextWindow(messages, 4000);

    expect(prepared.messages).toEqual(messages);
    expect(prepared.omittedCount).toBe(0);
    expect(prepared.summary).toBeUndefined();
  });

  it("includes file references in the context text", () => {
    const text = formatUserMessageText({
      role: "user",
      text: "Explain",
      references: [
        {
          path: "Notes/A.md",
          name: "A.md",
          startLine: 2,
          endLine: 4,
          text: "alpha\nbeta",
        },
      ],
    });

    expect(text).toContain('<context file="Notes/A.md" lines="2-4">');
    expect(text).toContain("alpha\nbeta");
    expect(text.endsWith("Explain")).toBe(true);
  });
});
