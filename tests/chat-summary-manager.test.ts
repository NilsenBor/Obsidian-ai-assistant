import { afterEach, describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { ChatSummaryManager } from "../src/history/chat-summary-manager";
import type { ChatMessage, ChatSession } from "../src/types";
import { createDefaultSettings } from "../src/types";
import { DONE, openAiEvent, sseResponse } from "./helpers";
import { createTestVault } from "./helpers/vault";

function createHistory(session: ChatSession) {
  return {
    getSession: (id: string) => (id === session.id ? session : undefined),
    markDirty: vi.fn(),
  } as any;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ChatSummaryManager", () => {
  it("creates a Markdown summary file for a new chat", async () => {
    const { app } = createTestVault();
    const userMessage: ChatMessage = { role: "user", text: "Hello" };
    const session: ChatSession = {
      id: "chat-abc-123",
      title: "My chat",
      createdAt: 1,
      updatedAt: 1,
      messages: [userMessage],
    };
    const history = createHistory(session);
    const calls: any[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return sseResponse([
        openAiEvent({ content: "## Summary\n- Hello" }),
        DONE,
      ]);
    });

    vi.stubGlobal("fetch", fetchMock);

    const manager = new ChatSummaryManager({
      app,
      history,
      getSettings: () => createDefaultSettings(),
      getApiKey: () => "test-key",
    });

    await manager.enqueue(session.id, userMessage);

    expect(session.summary).toContain("## Summary");
    expect(session.summaryPath).toBe("AI Assistant Chats/My chat - 123.md");

    const file = app.vault.getAbstractFileByPath(session.summaryPath as string);
    expect(file).toBeInstanceOf(TFile);
    expect(await app.vault.read(file as TFile)).toContain("# My chat");
    expect(history.markDirty).toHaveBeenCalled();

    const systemPrompt = calls[0].messages[0].content;
    expect(systemPrompt).toContain("maintain a concise Markdown summary");
    expect(JSON.stringify(calls[0].messages)).toContain("Chat so far");
    expect(JSON.stringify(calls[0].messages)).toContain("Hello");
  });

  it("updates an existing summary with the new message", async () => {
    const { app } = createTestVault();
    const session: ChatSession = {
      id: "chat-abc-123",
      title: "My chat",
      createdAt: 1,
      updatedAt: 1,
      messages: [
        { role: "user", text: "Hello" },
        { role: "assistant", text: "Answer" },
      ],
      summary: "Old summary",
      summaryPath: "AI Assistant Chats/My chat - 123.md",
    };
    const assistantMessage = session.messages[1];
    const history = createHistory(session);
    const calls: any[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return sseResponse([
        openAiEvent({ content: "New summary" }),
        DONE,
      ]);
    });

    vi.stubGlobal("fetch", fetchMock);
    await app.vault.createFolder("AI Assistant Chats");
    await app.vault.create(
      session.summaryPath as string,
      "# My chat\n\nOld summary",
    );

    const manager = new ChatSummaryManager({
      app,
      history,
      getSettings: () => createDefaultSettings(),
      getApiKey: () => "test-key",
    });

    await manager.enqueue(session.id, assistantMessage);

    expect(session.summary).toBe("New summary");
    const file = app.vault.getAbstractFileByPath(session.summaryPath as string);
    expect(await app.vault.read(file as TFile)).toContain("New summary");

    const prompt = JSON.stringify(calls[0].messages);
    expect(prompt).toContain("Current summary");
    expect(prompt).toContain("Old summary");
    expect(prompt).toContain("New message");
    expect(prompt).toContain("Answer");
  });
});
