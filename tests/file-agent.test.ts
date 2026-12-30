import { afterEach, describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { formatUserMessageText } from "../src/agent/context-window";
import { runFileAgentTurn } from "../src/agent/file-agent";
import { VaultIndex } from "../src/agent/vault-index";
import { createDefaultSettings } from "../src/types";
import { DONE, openAiEvent, sseResponse, textResponse } from "./helpers";
import { createTestVault } from "./helpers/vault";

function createApp(files: Record<string, string>) {
  return {
    vault: {
      getAbstractFileByPath(path: string) {
        return path in files ? new TFile(path) : null;
      },
      async read(file: TFile) {
        return files[file.path];
      },
      async modify(file: TFile, content: string) {
        files[file.path] = content;
      },
    },
  } as any;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("file agent", () => {
  it("keeps the original endpoint, model and credential across a tool turn", async () => {
    const settings = createDefaultSettings();
    const profile = settings.providers.openai;
    profile.baseUrl = "https://original.example/v1";
    profile.model = "original";
    const fetchMock = vi.fn().mockImplementationOnce(async () => {
      settings.provider = "anthropic";
      profile.baseUrl = "https://changed.example";
      profile.model = "changed";
      return sseResponse([openAiEvent({
        tool_calls: [{
          index: 0,
          id: "one",
          type: "function",
          function: { name: "read_file", arguments: '{"path":"A.md"}' },
        }],
      }), DONE]);
    });
    fetchMock.mockResolvedValue(sseResponse([openAiEvent({ content: "Ok" }), DONE]));
    vi.stubGlobal("fetch", fetchMock);
    const result = await runFileAgentTurn({
      app: createApp({ "A.md": "note" }),
      settings,
      apiKey: "original-key",
      messages: [{ role: "user", text: "Read A" }],
    });

    expect(result.text).toBe("Ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://original.example/v1/chat/completions",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer original-key" }),
        body: expect.stringContaining('"model":"original"'),
      }),
    );
  });

  it("rebalances tool results on successive requests without losing call IDs", async () => {
    const settings = createDefaultSettings();
    settings.contextWindowTokens = 6000;
    const { app } = createTestVault({ "A.md": "x".repeat(50000) });
    const requests: Array<Array<{ role: string; tool_call_id: string; content: string }>> = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)).messages);
      if (requests.length === 3) return sseResponse([openAiEvent({ content: "Ok" }), DONE]);
      return sseResponse([openAiEvent({
        tool_calls: [{
          index: 0,
          id: `read-${requests.length}`,
          type: "function",
          function: { name: "read_file", arguments: '{"path":"A.md"}' },
        }],
      }), DONE]);
    });
    await runFileAgentTurn({
      app, settings, apiKey: "test-key", messages: [{ role: "user", text: "Read" }],
    });
    const first = requests[1].filter((m) => m.role === "tool");
    const second = requests[2].filter((m) => m.role === "tool");
    expect(second.map((m) => m.tool_call_id)).toEqual(["read-1", "read-2"]);
    expect(second[0].content.length).toBeLessThan(first[0].content.length);
    expect(second.every((m) => m.content.includes("truncated"))).toBe(true);
  });

  it("keeps staged changes for review if tool arguments exhaust the context", async () => {
    const { app, files } = createTestVault();
    const content = "x".repeat(30000);
    const fetchMock = vi.fn(async () => sseResponse([
      openAiEvent({
        tool_calls: [{
          index: 0,
          id: "create",
          type: "function",
          function: {
            name: "create_file",
            arguments: JSON.stringify({ path: "Draft.md", content }),
          },
        }],
      }),
      DONE,
    ]));
    vi.stubGlobal("fetch", fetchMock);
    const result = await runFileAgentTurn({
      app,
      settings: { ...createDefaultSettings(), contextWindowTokens: 6000 },
      apiKey: "test-key",
      messages: [{ role: "user", text: "Create a draft" }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.text).toContain("Context limit");
    expect(result.changes[0]).toMatchObject({ after: content, status: "pending" });
    expect(files.has("Draft.md")).toBe(false);
  });

  it("does not send an oversized user message", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(runFileAgentTurn({
      app: createApp({}),
      settings: createDefaultSettings(),
      apiKey: "test-key",
      messages: [{ role: "user", text: "x".repeat(100000) }],
    })).rejects.toThrow("Context limit reached");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("streams tool calls and stages proposed changes", async () => {
    const files = {
      "Notes/A.md": "Hello world\nSecond line",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sseResponse([
          openAiEvent({
            tool_calls: [
              {
                index: 0,
                id: "call1",
                type: "function",
                function: {
                  name: "read_file",
                  arguments: '{"path":"Notes/A.md"}',
                },
              },
              {
                index: 1,
                id: "call2",
                type: "function",
                function: {
                  name: "edit_file",
                  arguments:
                    '{"path":"Notes/A.md","old_string":"world","new_string":"agent"}',
                },
              },
            ],
          }),
          DONE,
        ]),
      )
      .mockResolvedValueOnce(
        sseResponse([
          openAiEvent({ content: "Proposed " }),
          openAiEvent({ content: "one edit." }),
          DONE,
        ]),
      );
    const deltas: string[] = [];

    vi.stubGlobal("fetch", fetchMock);

    const result = await runFileAgentTurn({
      app: createApp(files),
      settings: createDefaultSettings(),
      apiKey: "test-key",
      messages: [{ role: "user", text: "Change world to agent" }],
      activeFilePath: "Notes/A.md",
      onText: (delta) => deltas.push(delta),
    });

    expect(result.text).toBe("Proposed one edit.");
    expect(deltas).toEqual(["Proposed ", "one edit."]);
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]).toMatchObject({
      path: "Notes/A.md",
      status: "pending",
      additions: 1,
      deletions: 1,
    });
    expect(files["Notes/A.md"]).toBe("Hello world\nSecond line");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, "Invalid API key"],
    [400, "Invalid model"],
    [429, "Rate limit exceeded"],
  ] as const)("does not retry HTTP %i as plain chat", async (status, message) => {
    const fetchMock = vi.fn(async () => textResponse(message, status));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runFileAgentTurn({
      app: createApp({}),
      settings: { ...createDefaultSettings(), requestRetries: 0 },
      apiKey: "test-key",
      messages: [{ role: "user", text: "Hello" }],
    })).rejects.toThrow(message);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to plain chat when tools are not supported", async () => {
    const files = {};
    const calls: any[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push(body);

      if (body.tools) {
        return textResponse("tools are not supported", 400);
      }

      return sseResponse([
        openAiEvent({ content: "Plain answer" }),
        DONE,
      ]);
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await runFileAgentTurn({
      app: createApp(files),
      settings: createDefaultSettings(),
      apiKey: "test-key",
      messages: [{ role: "user", text: "Hello" }],
    });

    expect(result.text).toBe("Plain answer");
    expect(result.changes).toEqual([]);
    expect(calls).toHaveLength(2);
    expect(calls[0].tools).toBeDefined();
    expect(calls[1].tools).toBeUndefined();
  });

  it("proposes file creation through the agent", async () => {
    const { app } = createTestVault();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sseResponse([
          openAiEvent({
            tool_calls: [
              {
                index: 0,
                id: "call1",
                type: "function",
                function: {
                  name: "create_file",
                  arguments: JSON.stringify({
                    path: "Projects/Plan.md",
                    content: "Plan",
                  }),
                },
              },
            ],
          }),
          DONE,
        ]),
      )
      .mockResolvedValueOnce(
        sseResponse([openAiEvent({ content: "Proposed." }), DONE]),
      );

    vi.stubGlobal("fetch", fetchMock);

    const result = await runFileAgentTurn({
      app,
      settings: createDefaultSettings(),
      apiKey: "test-key",
      messages: [{ role: "user", text: "Create Projects/Plan.md" }],
    });

    expect(result.text).toBe("Proposed.");
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]).toMatchObject({
      kind: "create",
      path: "Projects/Plan.md",
      after: "Plan",
    });
    expect(app.vault.getAbstractFileByPath("Projects/Plan.md")).toBeNull();
  });

  it("searches the vault through the agent", async () => {
    const { app } = createTestVault({
      "Notes/Project.md": "Project plan details.",
    });
    const index = new VaultIndex(app);
    const calls: any[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        calls.push(JSON.parse(String(init.body)));
        return sseResponse([
          openAiEvent({
            tool_calls: [
              {
                index: 0,
                id: "call1",
                type: "function",
                function: {
                  name: "search_vault",
                  arguments: JSON.stringify({ query: "project plan" }),
                },
              },
            ],
          }),
          DONE,
        ]);
      })
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        calls.push(JSON.parse(String(init.body)));
        return sseResponse([
          openAiEvent({ content: "Found it." }),
          DONE,
        ]);
      });

    vi.stubGlobal("fetch", fetchMock);

    const result = await runFileAgentTurn({
      app,
      settings: createDefaultSettings(),
      apiKey: "test-key",
      messages: [{ role: "user", text: "Find the project plan" }],
      vaultIndex: index,
    });

    expect(result.text).toBe("Found it.");
    expect(result.changes).toEqual([]);
    expect(JSON.stringify(calls[1].messages)).toContain("Notes/Project.md");
  });

  it("compresses older history and passes it as a summary", async () => {
    const { app } = createTestVault();
    const settings = createDefaultSettings();
    settings.contextWindowTokens = 4500;
    const calls: any[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return sseResponse([
        openAiEvent({ content: "Ok" }),
        DONE,
      ]);
    });

    vi.stubGlobal("fetch", fetchMock);

    const result = await runFileAgentTurn({
      app,
      settings,
      apiKey: "test-key",
      messages: [
        { role: "user", text: "old question ".repeat(200) },
        { role: "assistant", text: "old answer ".repeat(200) },
        { role: "user", text: "recent question" },
      ],
    });

    const requestMessages = calls[0].messages;
    const systemPrompt = requestMessages[0].content;

    expect(result.text).toBe("Ok");
    expect(systemPrompt).toContain("Earlier conversation summary");
    expect(systemPrompt).toContain("old answer");
    expect(
      requestMessages
        .slice(1)
        .some(
          (message: any) =>
            message.role === "user" &&
            String(message.content).includes("old question"),
        ),
    ).toBe(false);
    expect(
      requestMessages.some(
        (message: any) =>
          message.role === "user" && message.content === "recent question",
      ),
    ).toBe(true);
  });

  it("formats pasted file references as context for the model", () => {
    const text = formatUserMessageText({
      role: "user",
      text: "Explain this",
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
    expect(text.endsWith("Explain this")).toBe(true);
  });
});
