import type { App } from "obsidian";
import { snapshotSettings } from "../types";
import { requestChat } from "../providers";
import { getSystemPrompt } from "../providers/shared";
import { HttpError } from "../providers/http";
import type {
  AiAssistantSettings,
  ChatMessage,
  ChatResponse,
  FileChange,
  ProviderMessage,
} from "../types";
import { executeFileTool } from "./file-tools";
import { FileEditStaging } from "./file-edit-staging";
import { FILE_TOOLS } from "./file-tool-definitions";
import {
  ContextLimitError,
  prepareAgentContext,
  tokenCost,
} from "./context-window";
import type { VaultIndex } from "./vault-index";

const MAX_TOOL_STEPS = 10;
const TOOL_TOKENS = tokenCost(JSON.stringify(FILE_TOOLS));

function isUnsupportedToolsError(error: unknown): boolean {
  if (!(error instanceof HttpError) || ![400, 422].includes(error.status)) {
    return false;
  }

  const tools = /\b(tools?|tool_choice|function[ _-]?calling|functions?)\b/i;
  const unsupported =
    /unsupported|not supported|does not support|not available|unknown parameter|unrecognized/i;
  return tools.test(error.message) && unsupported.test(error.message);
}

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
  // Keep the endpoint and model paired with the key for the entire tool loop.
  const settings = snapshotSettings(options.settings);
  const staging = new FileEditStaging(
    options.app,
    settings.maxSnapshotSizeKb * 1024,
  );
  const turn: ProviderMessage[] = [];
  const systemPrompt = getSystemPrompt(settings, true, options.activeFilePath);
  let finalText = "";

  for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
    let response: ChatResponse;
    let streamed = false;
    const onText = (delta: string) => {
      streamed = true;
      options.onText?.(delta);
    };

    let context;
    try {
      context = prepareAgentContext(
        options.messages,
        turn,
        settings.contextWindowTokens,
        systemPrompt,
        TOOL_TOKENS,
      );
    } catch (error) {
      if (!(error instanceof ContextLimitError) || !staging.getChanges().length) {
        throw error;
      }
      finalText = "Context limit reached. Review the partial changes below.";
      break;
    }

    const request = {
      settings,
      apiKey: options.apiKey,
      messages: context.messages,
      activeFilePath: options.activeFilePath,
      contextSummary: context.summary,
      signal: options.signal,
      onText,
    };

    try {
      response = await requestChat({ ...request, tools: FILE_TOOLS });
    } catch (error) {
      if (step !== 0 || streamed || !isUnsupportedToolsError(error)) {
        throw error;
      }
      response = await requestChat(request);
    }

    if (response.toolCalls.length) {
      turn.push({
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

        turn.push({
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
