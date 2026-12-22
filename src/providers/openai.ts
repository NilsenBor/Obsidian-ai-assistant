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
  postSse,
} from "./shared";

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
  const toolCallsByIndex = new Map<
    number,
    { id: string; name: string; arguments: string }
  >();

  await postSse(url, headers, body, settings, signal, (data) => {
    if (data?.error) {
      const message = data.error?.message ?? data.error;

      throw new Error(
        typeof message === "string"
          ? message
          : "The provider returned an error.",
      );
    }

    const delta = data?.choices?.[0]?.delta;

    if (!delta) {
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
      if (!part || typeof part !== "object") {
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

      if (typeof part.function?.name === "string" && part.function.name) {
        existing.name += part.function.name;
      }

      if (typeof part.function?.arguments === "string") {
        existing.arguments += part.function.arguments;
      }

      toolCallsByIndex.set(index, existing);
    }
  });

  const toolCalls: ToolCall[] = [...toolCallsByIndex.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, call]) => ({
      id: call.id || generateToolCallId(),
      name: call.name,
      arguments: call.arguments || "{}",
    }))
    .filter((call) => Boolean(call.name));
  const finalText = text.trim();

  if (!finalText && !toolCalls.length) {
    throw new Error("The provider returned an empty response.");
  }

  return { text: finalText, toolCalls };
}
