import type { AiAssistantSettings } from "./settings";

export type FileChangeKind =
  | "edit"
  | "create"
  | "delete"
  | "create-folder"
  | "delete-folder"
  | "move-file"
  | "move-folder"
  | "duplicate-file"
  | "duplicate-folder";

export interface FileSnapshot {
  path: string;
  content: string;
  binary?: boolean;
}

export interface FileChange {
  path: string;
  kind?: FileChangeKind;
  fromPath?: string;
  diff: string;
  additions: number;
  deletions: number;
  status: "pending" | "accepted" | "rejected" | "reverted";
  before?: string;
  after?: string;
  binary?: boolean;
  files?: FileSnapshot[];
  folders?: string[];
}

export interface ChatReference {
  path: string;
  name: string;
  startLine: number;
  endLine: number;
  text: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  images?: string[];
  references?: ChatReference[];
  changes?: FileChange[];
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  summary?: string;
  summaryPath?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type ProviderMessage =
  | { role: "user"; text: string; images?: string[] }
  | { role: "assistant"; text: string; toolCalls?: ToolCall[] }
  | {
      role: "tool";
      toolCallId: string;
      name: string;
      content: string;
    };

export interface ChatRequest {
  settings: AiAssistantSettings;
  apiKey: string;
  messages: ProviderMessage[];
  tools?: ToolDefinition[];
  activeFilePath?: string;
  contextSummary?: string;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
}
