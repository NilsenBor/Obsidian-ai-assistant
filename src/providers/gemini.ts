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

interface GeminiContent {
  role: "user" | "model";
  parts: unknown[];
}

function toGeminiUserParts(
  message: Extract<ProviderMessage, { role: "user" }>,
): unknown[] {
  return [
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
  ];
}

function toGeminiContents(messages: ProviderMessage[]): GeminiContent[] {
  const result: GeminiContent[] = [];

  for (const message of messages) {
    if (message.role === "user") {
      result.push({
        role: "user",
        parts: toGeminiUserParts(message),
      });
      continue;
    }

    if (message.role === "assistant") {
      const parts: unknown[] = [];

      if (message.text.trim()) {
        parts.push({ text: message.text });
      }

      for (const call of message.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: call.name,
            args: parseToolArguments(call.arguments),
          },
        });
      }

      if (parts.length) {
        result.push({ role: "model", parts });
      }

      continue;
    }

    const part = {
      functionResponse: {
        name: message.name,
        response: {
          result: message.content,
        },
      },
    };
    const last = result[result.length - 1];

    if (last && last.role === "user") {
      last.parts.push(part);
    } else {
      result.push({ role: "user", parts: [part] });
    }
  }

  return result;
}

function toGeminiSchema(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }

  const schema = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};

  if (typeof schema.type === "string") {
    result.type = schema.type.toUpperCase();
  }

  if (typeof schema.description === "string") {
    result.description = schema.description;
  }

  if (
    schema.properties &&
    typeof schema.properties === "object" &&
    !Array.isArray(schema.properties)
  ) {
    const properties: Record<string, unknown> = {};

    for (const [key, property] of Object.entries(
      schema.properties as Record<string, unknown>,
    )) {
      properties[key] = toGeminiSchema(property);
    }

    result.properties = properties;
  }

  if (Array.isArray(schema.required)) {
    result.required = schema.required;
  }

  if (schema.items) {
    result.items = toGeminiSchema(schema.items);
  }

  return result;
}

export async function requestGemini({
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

  const model = getProviderProfile(settings)
    .model.trim()
    .replace(/^models\//, "");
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

  const systemPrompt = getSystemPrompt(
    settings,
    Boolean(tools?.length),
    activeFilePath,
  );
  const body: Record<string, unknown> = {
    contents: toGeminiContents(messages),
  };

  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  if (tools?.length) {
    body.tools = [
      {
        functionDeclarations: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: toGeminiSchema(tool.parameters),
        })),
      },
    ];
  }

  const data = await postJson(
    url,
    {
      "x-goog-api-key": key,
    },
    body,
  );
  const parts = data?.candidates?.[0]?.content?.parts;
  let text = "";
  const toolCalls: ToolCall[] = [];

  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (part?.thought === true) {
        continue;
      }

      if (typeof part?.text === "string") {
        text += part.text;
      }

      if (
        part?.functionCall &&
        typeof part.functionCall.name === "string"
      ) {
        toolCalls.push({
          id:
            typeof part.functionCall.id === "string"
              ? part.functionCall.id
              : generateToolCallId(),
          name: part.functionCall.name,
          arguments: JSON.stringify(part.functionCall.args ?? {}),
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
