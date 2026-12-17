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
  postJson,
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
  );
  const apiMessages = [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    ...toOpenAiMessages(messages),
  ];
  const body: Record<string, unknown> = {
    model: getProviderProfile(settings).model.trim(),
    messages: apiMessages,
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

  const data = await postJson(url, headers, body);
  const message = data?.choices?.[0]?.message;
  const content = message?.content;
  let text = "";

  if (typeof content === "string") {
    text = content.trim();
  } else if (Array.isArray(content)) {
    text = content
      .filter(
        (part: any) =>
          part?.type === "text" && typeof part.text === "string",
      )
      .map((part: any) => part.text)
      .join("\n")
      .trim();
  }

  const rawToolCalls = Array.isArray(message?.tool_calls)
    ? message.tool_calls
    : [];
  const toolCalls: ToolCall[] = rawToolCalls
    .map((call: any) => ({
      id: typeof call?.id === "string" ? call.id : generateToolCallId(),
      name:
        typeof call?.function?.name === "string" ? call.function.name : "",
      arguments:
        typeof call?.function?.arguments === "string"
          ? call.function.arguments
          : JSON.stringify(call?.function?.arguments ?? {}),
    }))
    .filter((call: ToolCall) => Boolean(call.name));

  if (!text && !toolCalls.length) {
    throw new Error("The provider returned an empty response.");
  }

  return { text, toolCalls };
}
