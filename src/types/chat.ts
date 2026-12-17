import type { AiAssistantSettings } from "./settings";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  images?: string[];
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface ChatRequest {
  settings: AiAssistantSettings;
  apiKey: string;
  messages: ChatMessage[];
}
