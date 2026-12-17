import type { ChatMessage, ChatRequest } from "../types";
import {
  getBaseUrl,
  getProviderProfile,
  getSystemPrompt,
  postJson,
} from "./shared";

function openAiContent(message: ChatMessage): unknown {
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

export async function requestOpenAi({
  settings,
  apiKey,
  messages,
}: ChatRequest): Promise<string> {
  const baseUrl = getBaseUrl(settings, "https://api.openai.com/v1");
  const url = baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {};
  const key = apiKey.trim();

  if (key) {
    headers.Authorization = `Bearer ${key}`;
  }

  const systemPrompt = getSystemPrompt(settings);
  const apiMessages = [
    ...(systemPrompt
      ? [{ role: "system", content: systemPrompt }]
      : []),
    ...messages.map((message) => ({
      role: message.role,
      content: openAiContent(message),
    })),
  ];

  const data = await postJson(url, headers, {
    model: getProviderProfile(settings).model.trim(),
    messages: apiMessages,
  });
  const content = data?.choices?.[0]?.message?.content;

  if (typeof content === "string") {
    return content.trim();
  }

  if (Array.isArray(content)) {
    const text = content
      .filter((part: any) => part?.type === "text" && typeof part.text === "string")
      .map((part: any) => part.text)
      .join("\n")
      .trim();

    if (text) {
      return text;
    }
  }

  throw new Error("The provider returned an empty response.");
}
