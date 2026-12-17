import type { ChatRequest } from "../types";
import {
  getBaseUrl,
  getProviderProfile,
  getSystemPrompt,
  parseDataUrl,
  postJson,
} from "./shared";

export async function requestAnthropic({
  settings,
  apiKey,
  messages,
}: ChatRequest): Promise<string> {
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

  const apiMessages = messages.map((message) => ({
    role: message.role,
    content: message.images?.length
      ? [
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
        ]
      : message.text,
  }));
  const systemPrompt = getSystemPrompt(settings);
  const body: Record<string, unknown> = {
    model: getProviderProfile(settings).model.trim(),
    max_tokens: 4096,
    messages: apiMessages,
  };

  if (systemPrompt) {
    body.system = systemPrompt;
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
