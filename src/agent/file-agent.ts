import type { App } from "obsidian";
import { requestChat } from "../providers";
import { RequestCancelledError } from "../providers/shared";
import type {
  AiAssistantSettings,
  ChatMessage,
  ChatResponse,
  FileChange,
  ProviderMessage,
} from "../types";
import {
  executeFileTool,
  FILE_TOOLS,
  FileEditStaging,
} from "./file-tools";
import type { VaultIndex } from "./vault-index";

const MAX_TOOL_STEPS = 10;

export interface FileAgentTurnOptions {
  app: App;
  settings: AiAssistantSettings;
  apiKey: string;
  messages: ChatMessage[];
  activeFilePath?: string;
  vaultIndex?: VaultIndex;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
}

export interface FileAgentTurnResult {
  text: string;
  changes: FileChange[];
}

export async function runFileAgentTurn(
  options: FileAgentTurnOptions,
): Promise<FileAgentTurnResult> {
  const staging = new FileEditStaging(options.app);
  const providerMessages: ProviderMessage[] = options.messages.map((message) => {
    if (message.role === "user") {
      return {
        role: "user",
        text: formatUserMessageText(message),
        images: message.images,
      };
    }

    return {
      role: "assistant",
      text: message.text,
    };
  });
  let finalText = "";

  for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
    let response: ChatResponse;
    let streamed = false;
    const onText = (delta: string) => {
      streamed = true;
      options.onText?.(delta);
    };

    try {
      response = await requestChat({
        settings: options.settings,
        apiKey: options.apiKey,
        messages: providerMessages,
        tools: FILE_TOOLS,
        activeFilePath: options.activeFilePath,
        signal: options.signal,
        onText,
      });
    } catch (error) {
      if (
        error instanceof RequestCancelledError ||
        step !== 0 ||
        streamed
      ) {
        throw error;
      }

      // Some providers or models do not support tools. Fall back to plain chat.
      response = await requestChat({
        settings: options.settings,
        apiKey: options.apiKey,
        messages: providerMessages,
        activeFilePath: options.activeFilePath,
        signal: options.signal,
        onText,
      });
    }

    if (response.toolCalls.length) {
      providerMessages.push({
        role: "assistant",
        text: response.text,
        toolCalls: response.toolCalls,
      });

      for (const call of response.toolCalls) {
        const result = await executeFileTool(
          call,
          staging,
          options.vaultIndex,
        );

        providerMessages.push({
          role: "tool",
          toolCallId: call.id,
          name: call.name,
          content: result,
        });
      }

      continue;
    }

    finalText = response.text;
    break;
  }

  const changes = staging.getChanges();

  if (!finalText && changes.length) {
    finalText = "Proposed changes for review.";
  }

  if (!finalText && !changes.length) {
    throw new Error("The assistant did not return a response.");
  }

  return { text: finalText, changes };
}

export function formatUserMessageText(message: ChatMessage): string {
  if (!message.references?.length) {
    return message.text;
  }

  const blocks = message.references.map((reference) => {
    const range =
      reference.startLine === reference.endLine
        ? `${reference.startLine}`
        : `${reference.startLine}-${reference.endLine}`;

    return `<context file="${reference.path}" lines="${range}">\n${reference.text}\n</context>`;
  });

  return `${blocks.join("\n\n")}${message.text ? `\n\n${message.text}` : ""}`;
}
