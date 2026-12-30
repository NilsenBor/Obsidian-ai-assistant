import { afterEach, describe, expect, it, vi } from "vitest";
import { requestChat } from "../src/providers";
import { createDefaultSettings } from "../src/types";
import type {
  ProviderMessage,
  ProviderType,
  ToolDefinition,
} from "../src/types";
import {
  DONE,
  anthropicEvent,
  geminiEvent,
  openAiEvent,
  sseResponse,
} from "./helpers";

const tools: ToolDefinition[] = [
  {
    name: "read_file",
    description: "Read a file.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Vault-relative path." },
      },
      required: ["path"],
    },
  },
];

function toolStream(provider: ProviderType): Response {
  if (provider === "openai") {
    return sseResponse([
      openAiEvent({
        tool_calls: [
          {
            index: 0,
            id: "call1",
            type: "function",
            function: { name: "read_file", arguments: '{"path":' },
          },
        ],
      }),
      openAiEvent({
        tool_calls: [
          {
            index: 0,
            function: { arguments: '"Notes/A.md"}' },
          },
        ],
      }),
      DONE,
    ]);
  }

  if (provider === "anthropic") {
    return sseResponse([
      anthropicEvent({
        type: "content_block_start",
        index: 0,
        content_block: {
          type: "tool_use",
          id: "tool1",
          name: "read_file",
          input: {},
        },
      }),
      anthropicEvent({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: '{"path":' },
      }),
      anthropicEvent({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: '"Notes/A.md"}' },
      }),
      anthropicEvent({ type: "content_block_stop", index: 0 }),
      anthropicEvent({ type: "message_stop" }),
    ]);
  }

  return sseResponse([
    geminiEvent([
      {
        functionCall: {
          name: "read_file",
          args: { path: "Notes/A.md" },
        },
      },
    ]),
  ]);
}

function finalStream(provider: ProviderType): Response {
  if (provider === "openai") {
    return sseResponse([
      openAiEvent({ content: "Hello " }),
      openAiEvent({ content: "world" }),
      DONE,
    ]);
  }

  if (provider === "anthropic") {
    return sseResponse([
      anthropicEvent({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "Hello " },
      }),
      anthropicEvent({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "world" },
      }),
      anthropicEvent({ type: "message_stop" }),
    ]);
  }

  return sseResponse([
    geminiEvent([{ text: "Hello " }]),
    geminiEvent([{ text: "world" }]),
  ]);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("streaming providers", () => {
  for (const provider of ["openai", "anthropic", "gemini"] as const) {
    it(`${provider} preserves errors reported in the stream`, async () => {
      const settings = createDefaultSettings();
      settings.provider = provider;
      const event = { type: "error", error: { message: "Model unavailable" } };
      vi.stubGlobal("fetch", async () =>
        sseResponse([`data: ${JSON.stringify(event)}\n\n`]),
      );

      await expect(requestChat({
        settings,
        apiKey: "test-key",
        messages: [{ role: "user", text: "Hello" }],
      })).rejects.toThrow("Model unavailable");
    });

    it(`${provider} streams tool calls and then text`, async () => {
      const requests: Array<{ url: string; body: any }> = [];
      const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
        requests.push({
          url,
          body: JSON.parse(String(init.body)),
        });

        if (requests.length === 1) {
          return toolStream(provider);
        }

        return finalStream(provider);
      });
      const settings = createDefaultSettings();
      settings.provider = provider;

      vi.stubGlobal("fetch", fetchMock);

      const first = await requestChat({
        settings,
        apiKey: "test-key",
        messages: [{ role: "user", text: "Read A" }],
        tools,
        activeFilePath: "Notes/A.md",
      });

      expect(first.toolCalls).toHaveLength(1);
      expect(first.toolCalls[0].name).toBe("read_file");
      expect(JSON.parse(first.toolCalls[0].arguments)).toEqual({
        path: "Notes/A.md",
      });

      const messages: ProviderMessage[] = [
        { role: "user", text: "Read A" },
        {
          role: "assistant",
          text: "",
          toolCalls: [first.toolCalls[0]],
        },
        {
          role: "tool",
          toolCallId: first.toolCalls[0].id,
          name: "read_file",
          content: "Hello file",
        },
      ];
      const deltas: string[] = [];
      const second = await requestChat({
        settings,
        apiKey: "test-key",
        messages,
        tools,
        activeFilePath: "Notes/A.md",
        onText: (delta) => deltas.push(delta),
      });

      expect(second.text).toBe("Hello world");
      expect(deltas).toEqual(["Hello ", "world"]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(requests[1].body)).toContain("Hello file");

      if (provider === "gemini") {
        expect(requests[1].url).toContain(":streamGenerateContent");
        expect(requests[1].url).toContain("alt=sse");
      } else {
        expect(requests[1].body.stream).toBe(true);
      }

      expect(requests[1].body.tools).toBeDefined();
    });
  }
});
