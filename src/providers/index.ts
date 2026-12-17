import type { ChatRequest } from "../types";
import { requestAnthropic } from "./anthropic";
import { requestGemini } from "./gemini";
import { requestOpenAi } from "./openai";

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
