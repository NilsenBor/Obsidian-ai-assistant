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
  postJson,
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
  );
  const body: Record<string, unknown> = {
    model: getProviderProfile(settings).model.trim(),
    max_tokens: 4096,
    messages: toAnthropicMessages(messages),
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

  const data = await postJson(
    url,
    {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    },
    body,
  );
  const content = data?.content;
  let text = "";
  const toolCalls: ToolCall[] = [];

  if (Array.isArray(content)) {
    for (const block of content) {
      if (block?.type === "text" && typeof block.text === "string") {
        text += (text ? "\n" : "") + block.text;
      } else if (
        block?.type === "tool_use" &&
        typeof block.name === "string"
      ) {
        toolCalls.push({
          id: typeof block.id === "string" ? block.id : generateToolCallId(),
          name: block.name,
          arguments: JSON.stringify(block.input ?? {}),
        });
      }
    }
  }

  text = text.trim();

  if (!text && !toolCalls.length) {
    throw new Error("The provider returned an empty response.");
  }

  return { text, toolCalls };
}
