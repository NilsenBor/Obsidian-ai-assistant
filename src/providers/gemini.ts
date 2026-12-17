import type { ChatRequest } from "../types";
import {
  getBaseUrl,
  getProviderProfile,
  getSystemPrompt,
  parseDataUrl,
  postJson,
} from "./shared";

export async function requestGemini({
  settings,
  apiKey,
  messages,
}: ChatRequest): Promise<string> {
  const key = apiKey.trim();

  if (!key) {
    throw new Error("Set an API key in Settings → AI Assistant.");
  }

  const model = getProviderProfile(settings).model.trim().replace(/^models\//, "");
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
      "x-goog-api-key": key,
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
