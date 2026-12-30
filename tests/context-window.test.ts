import { describe, expect, it } from "vitest";
import {
  formatUserMessageText,
  prepareContextWindow,
  prepareAgentContext,
  ContextLimitError,
} from "../src/agent/context-window";
import type { ChatMessage, ProviderMessage } from "../src/types";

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

describe("agent context", () => {
  const latest: ChatMessage = { role: "user", text: "Read both notes" };
  const calls = ["a", "b"].map((id) => ({
    id, name: "read_file", arguments: JSON.stringify({ path: id }),
  }));
  const turn: ProviderMessage[] = [
    { role: "assistant", text: "", toolCalls: calls },
    { role: "tool", toolCallId: "a", name: "read_file", content: "x".repeat(20000) },
    { role: "tool", toolCallId: "b", name: "read_file", content: "short result" },
  ];

  it("preserves calls, IDs and short results while limiting large results", () => {
    const history: ChatMessage[] = [{ role: "assistant", text: "old" }, latest];
    const { messages } = prepareAgentContext(history, turn, 5000, "prompt", 2000);
    expect(messages).toHaveLength(4);
    expect(messages[0]).toMatchObject(latest);
    expect(messages[1]).toEqual(turn[0]);
    expect(messages[2]).toMatchObject({
      toolCallId: "a", content: expect.stringContaining("[Tool result truncated"),
    });
    expect(messages[3]).toEqual(turn[2]);
    expect(JSON.stringify(messages).length).toBeLessThan(6000);
    expect(turn[1]).toMatchObject({ content: "x".repeat(20000) });
  });

  it("refuses oversized arguments without breaking a tool call", () => {
    const oversized: ProviderMessage = {
      role: "assistant",
      text: "",
      toolCalls: [{ ...calls[0], arguments: "a".repeat(20000) }],
    };
    expect(() => prepareAgentContext([latest], [oversized], 5000, "", 1000))
      .toThrow(ContextLimitError);
  });

  it("accounts for images, instructions and schemas before sending", () => {
    const image = { ...latest, images: ["data:image/png;base64,AAAA"] };
    expect(() => prepareAgentContext([image], [], 5000, "a".repeat(3100), 2000))
      .toThrow(ContextLimitError);
    expect(prepareAgentContext([latest], [], 5000, "a".repeat(3100), 2000)
      .messages[0]).toMatchObject(latest);
  });
});
