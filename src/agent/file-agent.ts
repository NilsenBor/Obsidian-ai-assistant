import type { App } from "obsidian";
import { requestChat } from "../providers";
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

const MAX_TOOL_STEPS = 10;

export interface FileAgentTurnOptions {
  app: App;
  settings: AiAssistantSettings;
  apiKey: string;
  messages: ChatMessage[];
  activeFilePath?: string;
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
        text: message.text,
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

    try {
      response = await requestChat({
        settings: options.settings,
        apiKey: options.apiKey,
        messages: providerMessages,
        tools: FILE_TOOLS,
        activeFilePath: options.activeFilePath,
      });
    } catch (error) {
      if (step !== 0) {
        throw error;
      }

      // Some providers or models do not support tools. Fall back to plain chat.
      response = await requestChat({
        settings: options.settings,
        apiKey: options.apiKey,
        messages: providerMessages,
        activeFilePath: options.activeFilePath,
      });
    }

    if (response.toolCalls.length) {
      providerMessages.push({
        role: "assistant",
        text: response.text,
        toolCalls: response.toolCalls,
      });

      for (const call of response.toolCalls) {
        const result = await executeFileTool(call, staging);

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
