import type {
  ChatRequest,
  ChatResponse,
  ProviderMessage,
  ToolCall,
} from "../types";
import {
  generateToolCallId,
  getBaseUrl,
  getProviderProfile,
  getSystemPrompt,
  parseDataUrl,
  parseToolArguments,
  postSse,
} from "./shared";

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | unknown[];
}

function toAnthropicUserContent(
  message: Extract<ProviderMessage, { role: "user" }>,
): string | unknown[] {
  if (!message.images?.length) {
    return message.text;
  }

  return [
    ...message.images.map((image) => {
      const { mediaType, data } = parseDataUrl(image);
      return {
        type: "image",
        source: {
          type: "base64",
          media_type: mediaType,
          data,
        },
      };
    }),
    ...(message.text.trim() ? [{ type: "text", text: message.text }] : []),
  ];
}

function toAnthropicMessages(
  messages: ProviderMessage[],
): AnthropicMessage[] {
  const result: AnthropicMessage[] = [];

  for (const message of messages) {
    if (message.role === "user") {
      result.push({
        role: "user",
        content: toAnthropicUserContent(message),
      });
      continue;
    }

    if (message.role === "assistant") {
      const content: unknown[] = [];

      if (message.text.trim()) {
        content.push({ type: "text", text: message.text });
      }

      for (const call of message.toolCalls ?? []) {
        content.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: parseToolArguments(call.arguments),
        });
      }

      if (content.length) {
        result.push({ role: "assistant", content });
      }

      continue;
    }

    const block = {
      type: "tool_result",
      tool_use_id: message.toolCallId,
      content: message.content,
    };
    const last = result[result.length - 1];

    if (last && last.role === "user") {
      if (Array.isArray(last.content)) {
        last.content.push(block);
      } else {
        last.content = [{ type: "text", text: last.content }, block];
      }
    } else {
      result.push({ role: "user", content: [block] });
    }
  }

  return result;
}

export async function requestAnthropic({
  settings,
  apiKey,
  messages,
  tools,
  activeFilePath,
  contextSummary,
  signal,
  onText,
}: ChatRequest): Promise<ChatResponse> {
  const key = apiKey.trim();

  if (!key) {
    throw new Error("Set an API key in Settings → AI Assistant.");
  }

  const baseUrl = getBaseUrl(settings, "https://api.anthropic.com");
  let url: string;

  if (baseUrl.endsWith("/messages")) {
    url = baseUrl;
  } else if (baseUrl.endsWith("/v1")) {
    url = `${baseUrl}/messages`;
  } else {
    url = `${baseUrl}/v1/messages`;
  }

  const systemPrompt = getSystemPrompt(
    settings,
    Boolean(tools?.length),
    activeFilePath,
    contextSummary,
  );
  const body: Record<string, unknown> = {
    model: getProviderProfile(settings).model.trim(),
    max_tokens: 4096,
    messages: toAnthropicMessages(messages),
    stream: true,
  };

  if (systemPrompt) {
    body.system = systemPrompt;
  }

  if (tools?.length) {
    body.tools = tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }

  let text = "";
  const toolUses = new Map<
    number,
    { id: string; name: string; json: string }
  >();

  await postSse(
    url,
    {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body,
    settings,
    signal,
    (data) => {
      if (data?.type === "error") {
        const message = data.error?.message ?? data.error;

        throw new Error(
          typeof message === "string"
            ? message
            : "The provider returned an error.",
        );
      }

      if (data?.type === "content_block_start") {
        const block = data.content_block;

        if (block?.type === "tool_use") {
          toolUses.set(data.index, {
            id:
              typeof block.id === "string"
                ? block.id
                : generateToolCallId(),
            name: typeof block.name === "string" ? block.name : "",
            json: "",
          });
        }

        return;
      }

      if (data?.type !== "content_block_delta") {
        return;
      }

      const delta = data.delta;

      if (delta?.type === "text_delta" && typeof delta.text === "string") {
        text += delta.text;
        onText?.(delta.text);
      } else if (
        delta?.type === "input_json_delta" &&
        typeof delta.partial_json === "string"
      ) {
        const tool = toolUses.get(data.index);

        if (tool) {
          tool.json += delta.partial_json;
        }
      }
    },
  );

  const toolCalls: ToolCall[] = [...toolUses.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, tool]) => ({
      id: tool.id || generateToolCallId(),
      name: tool.name,
      arguments: tool.json || "{}",
    }))
    .filter((call) => Boolean(call.name));
  const finalText = text.trim();

  if (!finalText && !toolCalls.length) {
    throw new Error("The provider returned an empty response.");
  }

  return { text: finalText, toolCalls };
}
