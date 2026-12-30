import type {
  ChatRequest,
  ChatResponse,
  ProviderMessage,
  ToolCall,
} from "../types";
import {
  getBaseUrl,
  getProviderProfile,
  getSystemPrompt,
} from "./shared";
import { postSse } from "./http";
import {
  checkProviderError,
  finishResponse,
  isRecord,
  orderedToolCalls,
} from "./response";

function openAiUserContent(
  message: Extract<ProviderMessage, { role: "user" }>,
): unknown {
  if (!message.images?.length) {
    return message.text;
  }

  return [
    ...(message.text.trim() ? [{ type: "text", text: message.text }] : []),
    ...message.images.map((image) => ({
      type: "image_url",
      image_url: { url: image },
    })),
  ];
}

function toOpenAiMessages(messages: ProviderMessage[]): unknown[] {
  return messages.map((message) => {
    if (message.role === "user") {
      return {
        role: "user",
        content: openAiUserContent(message),
      };
    }

    if (message.role === "assistant") {
      if (message.toolCalls?.length) {
        return {
          role: "assistant",
          content: message.text,
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: {
              name: call.name,
              arguments: call.arguments,
            },
          })),
        };
      }

      return {
        role: "assistant",
        content: message.text,
      };
    }

    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      content: message.content,
    };
  });
}

export async function requestOpenAi({
  settings,
  apiKey,
  messages,
  tools,
  activeFilePath,
  contextSummary,
  signal,
  onText,
}: ChatRequest): Promise<ChatResponse> {
  const baseUrl = getBaseUrl(settings, "https://api.openai.com/v1");
  const url = baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {};
  const key = apiKey.trim();

  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }

  const systemPrompt = getSystemPrompt(
    settings,
    Boolean(tools?.length),
    activeFilePath,
    contextSummary,
  );
  const apiMessages = [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    ...toOpenAiMessages(messages),
  ];
  const body: Record<string, unknown> = {
    model: getProviderProfile(settings).model.trim(),
    messages: apiMessages,
    stream: true,
  };

  if (tools?.length) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }

  let text = "";
  const toolCallsByIndex = new Map<number, ToolCall>();

  await postSse(url, headers, body, settings, signal, (data) => {
    checkProviderError(data);

    const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
    const delta = isRecord(choice) ? choice.delta : undefined;

    if (!isRecord(delta)) {
      return;
    }

    if (typeof delta.content === "string" && delta.content) {
      text += delta.content;
      onText?.(delta.content);
    }

    if (!Array.isArray(delta.tool_calls)) {
      return;
    }

    for (const part of delta.tool_calls) {
      if (!isRecord(part)) {
        continue;
      }

      const index = typeof part.index === "number" ? part.index : 0;
      const existing = toolCallsByIndex.get(index) ?? {
        id: "",
        name: "",
        arguments: "",
      };

      if (typeof part.id === "string" && part.id) {
        existing.id = part.id;
      }

      const fn = part.function;
      if (isRecord(fn) && typeof fn.name === "string") {
        existing.name += fn.name;
      }

      if (isRecord(fn) && typeof fn.arguments === "string") {
        existing.arguments += fn.arguments;
      }

      toolCallsByIndex.set(index, existing);
    }
  });

  return finishResponse(text, orderedToolCalls(toolCallsByIndex));
}
