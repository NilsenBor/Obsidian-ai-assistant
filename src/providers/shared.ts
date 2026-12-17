import { requestUrl } from "obsidian";
import type { AiAssistantSettings, ProviderProfile } from "../types";

const TOOL_INSTRUCTIONS =
  "You can use the provided file tools to read and edit notes in the user's Obsidian vault. Use read_file to inspect files when needed, and use edit_file only when the user asks you to change a file. Read a file before editing it. edit_file stages a change for the user's approval; it is not applied until the user accepts it. Do not tell the user that a file was changed until they accept the change.";

export function getSystemPrompt(
  settings: AiAssistantSettings,
  hasTools = false,
  activeFilePath?: string,
): string {
  const parts = [settings.systemPrompt.trim()];
  const rules = settings.rules.trim();

  if (rules) {
    parts.push(`Rules:\n${rules}`);
  }

  if (hasTools) {
    parts.push(TOOL_INSTRUCTIONS);
  }

  if (activeFilePath) {
    parts.push(`Current note: ${activeFilePath}`);
  }

  return parts.filter(Boolean).join("\n\n");
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

export function getProviderProfile(
  settings: AiAssistantSettings,
): ProviderProfile {
  return settings.providers[settings.provider];
}

export function getBaseUrl(
  settings: AiAssistantSettings,
  fallback: string,
): string {
  const baseUrl = getProviderProfile(settings).baseUrl.trim() || fallback;
  return trimTrailingSlash(baseUrl);
}

export function generateToolCallId(): string {
  return `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function parseToolArguments(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Invalid tool arguments are treated as an empty object.
  }

  return {};
}

export function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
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

export async function postJson(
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
