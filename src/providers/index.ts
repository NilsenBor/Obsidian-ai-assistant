import type { ChatRequest, ChatResponse } from "../types";
import { requestAnthropic } from "./anthropic";
import { requestGemini } from "./gemini";
import { requestOpenAi } from "./openai";
import { resolveProviderRequest } from "./endpoint";

export async function requestChat(
  request: ChatRequest,
): Promise<ChatResponse> {
  const resolved = resolveProviderRequest(request);
  const { settings } = resolved;

  switch (settings.provider) {
    case "openai":
      return requestOpenAi(resolved);
    case "anthropic":
      return requestAnthropic(resolved);
    case "gemini":
      return requestGemini(resolved);
    default: {
      const unsupported: never = settings.provider;
      throw new Error(`Unsupported provider: ${unsupported}`);
    }
  }
}

export async function requestText(request: ChatRequest): Promise<string> {
  const response = await requestChat(request);

  if (response.toolCalls.length) {
    throw new Error(
      "The provider requested a tool, but tools are not available.",
    );
  }

  return response.text;
}
