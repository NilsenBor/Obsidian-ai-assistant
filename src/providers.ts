import { requestUrl } from "obsidian";
import type {
  AiAssistantSettings,
  ChatMessage,
  ChatRequest,
} from "./types";

function getSystemPrompt(settings: AiAssistantSettings): string {
  const parts = [settings.systemPrompt.trim()];
  const rules = settings.rules.trim();

  if (rules) {
    parts.push(`Rules:\n${rules}`);
  }

  return parts.filter(Boolean).join("\n\n");
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function getBaseUrl(settings: AiAssistantSettings, fallback: string): string {
  const baseUrl = settings.baseUrl.trim() || fallback;
  return trimTrailingSlash(baseUrl);
}

function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);

  if (!match) {
    throw new Error("The attached image is not a valid data URL.");
  }

  return {
    mediaType: match[1],
    data: match[2],
  };
}

function extractError(response: {
  status: number;
  text: string;
  json: any;
}): string {
  try {
    const data = response.json;
    const message = data?.error?.message ?? data?.error ?? data?.message;

    if (typeof message === "string" && message.trim()) {
      return message.trim();
    }
  } catch {
    // The response body was not valid JSON.
  }

  const text = response.text.trim();
  return text
    ? text.slice(0, 500)
    : `The provider returned HTTP ${response.status}.`;
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<any> {
  const response = await requestUrl({
    url,
    method: "POST",
    contentType: "application/json",
    headers,
    body: JSON.stringify(body),
    throw: false,
  });

  if (response.status >= 400) {
    throw new Error(extractError(response));
  }

  return response.json;
}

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

async function requestOpenAi({ settings, messages }: ChatRequest): Promise<string> {
  const baseUrl = getBaseUrl(settings, "https://api.openai.com/v1");
  const url = baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {};

  if (settings.apiKey.trim()) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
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
    model: settings.model.trim(),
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

async function requestAnthropic({ settings, messages }: ChatRequest): Promise<string> {
  const apiKey = settings.apiKey.trim();

  if (!apiKey) {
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
    model: settings.model.trim(),
    max_tokens: 4096,
    messages: apiMessages,
  };

  if (systemPrompt) {
    body.system = systemPrompt;
  }

  const data = await postJson(
    url,
    {
      "x-api-key": apiKey,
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

async function requestGemini({ settings, messages }: ChatRequest): Promise<string> {
  const apiKey = settings.apiKey.trim();

  if (!apiKey) {
    throw new Error("Set an API key in Settings → AI Assistant.");
  }

  const model = settings.model.trim().replace(/^models\//, "");
  const baseUrl = getBaseUrl(
    settings,
    "https://generativelanguage.googleapis.com/v1beta",
  );
  let url: string;

  if (baseUrl.endsWith(":generateContent")) {
    url = baseUrl;
  } else if (/\/v1(beta)?$/.test(baseUrl)) {
    url = `${baseUrl}/models/${model}:generateContent`;
  } else {
    url = `${baseUrl}/v1beta/models/${model}:generateContent`;
  }

  const systemPrompt = getSystemPrompt(settings);
  const contents = messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [
      ...(message.images?.length
        ? message.images.map((image) => {
            const { mediaType, data } = parseDataUrl(image);
            return {
              inlineData: {
                mimeType: mediaType,
                data,
              },
            };
          })
        : []),
      ...(message.text.trim() ? [{ text: message.text }] : []),
    ],
  }));
  const body: Record<string, unknown> = { contents };

  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const data = await postJson(
    url,
    {
      "x-goog-api-key": apiKey,
    },
    body,
  );
  const parts = data?.candidates?.[0]?.content?.parts;

  if (Array.isArray(parts)) {
    const text = parts
      .filter((part: any) => typeof part?.text === "string")
      .map((part: any) => part.text)
      .join("")
      .trim();

    if (text) {
      return text;
    }
  }

  throw new Error("The provider returned an empty response.");
}

export async function requestChat(request: ChatRequest): Promise<string> {
  const { settings } = request;

  if (!settings.model.trim()) {
    throw new Error("Set a model in Settings → AI Assistant.");
  }

  switch (settings.provider) {
    case "openai":
      return requestOpenAi(request);
    case "anthropic":
      return requestAnthropic(request);
    case "gemini":
      return requestGemini(request);
    default: {
      const unsupported: never = settings.provider;
      throw new Error(`Unsupported provider: ${unsupported}`);
    }
  }
}
