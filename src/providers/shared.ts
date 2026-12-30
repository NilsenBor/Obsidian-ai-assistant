import type { AiAssistantSettings, ProviderProfile } from "../types";

const RETRYABLE_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const BASE_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 5000;

const TOOL_INSTRUCTIONS =
  "You can use the provided file tools to read, search, list, edit, create, delete, move, rename and duplicate files and folders in the user's Obsidian vault. Paths are relative to the vault root; you may work anywhere in the vault. Use search_vault to find relevant files by path and content and list_files to explore folders. Search first and read only the files you need; do not try to read the whole vault. Use read_file to inspect files, edit_file to propose replacements, create_file and create_folder to propose new items, delete_file and delete_folder to propose deletions, move_file and move_folder to move or rename items, and duplicate_file and duplicate_folder to create copies. read_file returns at most 200 lines by default; use start_line and max_lines to page through large files. Binary files can be read as metadata and can be moved, duplicated or deleted, but cannot be edited as text. When a user message contains <context file=\"...\" lines=\"...\"> blocks, they are excerpts the user pasted from vault files; read the file if you need more surrounding text. Use create/delete/move/duplicate tools only when the user asks for that operation. All operations are staged for the user's approval and are not applied until the user accepts them. Read a file before editing it. Do not tell the user that a file or folder was changed until they accept the change. Do not try to access system paths such as .obsidian, .git or .trash; they are protected.";

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export class RequestCancelledError extends Error {
  constructor(message = "Request cancelled.") {
    super(message);
    this.name = "RequestCancelledError";
  }
}

export class RequestTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestTimeoutError";
  }
}

interface AttemptContext {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
}

export function getSystemPrompt(
  settings: AiAssistantSettings,
  hasTools = false,
  activeFilePath?: string,
  contextSummary?: string,
): string {
  const parts = [settings.systemPrompt.trim()];
  const rules = settings.rules.trim();

  if (rules) {
    parts.push(`Rules:\n${rules}`);
  }

  if (contextSummary) {
    parts.push(
      `Earlier conversation summary (older messages were compressed to save context):\n${contextSummary}`,
    );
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

function createAttemptContext(
  userSignal: AbortSignal | undefined,
  timeoutMs: number,
): AttemptContext {
  const controller = new AbortController();
  let timedOut = false;
  const abortFromUser = () => controller.abort();

  if (userSignal) {
    if (userSignal.aborted) {
      controller.abort();
    } else {
      userSignal.addEventListener("abort", abortFromUser, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      userSignal?.removeEventListener("abort", abortFromUser);
    },
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new RequestCancelledError());
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new RequestCancelledError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isRetryable(error: unknown): boolean {
  if (error instanceof RequestTimeoutError) {
    return true;
  }

  if (error instanceof HttpError) {
    return RETRYABLE_STATUSES.has(error.status);
  }

  return error instanceof TypeError;
}

async function readHttpError(response: Response): Promise<HttpError> {
  const text = await response.text();
  let message = text.trim();

  try {
    const data = JSON.parse(text);
    const parsedMessage =
      data?.error?.message ?? data?.error ?? data?.message;

    if (typeof parsedMessage === "string" && parsedMessage.trim()) {
      message = parsedMessage.trim();
    }
  } catch {
    // The response body was not valid JSON.
  }

  if (message.length > 500) {
    message = message.slice(0, 500);
  }

  return new HttpError(
    response.status,
    message || `The provider returned HTTP ${response.status}.`,
  );
}

// Each provider interprets its own JSON event format.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SseHandler = (data: any) => void;

function processSseEvent(
  rawEvent: string,
  onData: SseHandler,
): boolean {
  const dataLines: string[] = [];

  for (const line of rawEvent.split("\n")) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (!dataLines.length) {
    return true;
  }

  const data = dataLines.join("\n").trim();

  if (!data || data === "[DONE]") {
    return false;
  }

  try {
    onData(JSON.parse(data));
  } catch {
    throw new Error("The provider returned an invalid streaming response.");
  }

  return true;
}

async function readSse(
  response: Response,
  onData: SseHandler,
): Promise<void> {
  if (!response.body) {
    throw new Error("The provider did not return a response stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");

      let separator = buffer.indexOf("\n\n");

      while (separator !== -1) {
        const rawEvent = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);

        if (!processSseEvent(rawEvent, onData)) {
          await reader.cancel().catch(() => undefined);
          return;
        }

        separator = buffer.indexOf("\n\n");
      }
    }

    buffer += decoder.decode();

    if (buffer.trim()) {
      processSseEvent(buffer, onData);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function postSse(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  settings: AiAssistantSettings,
  userSignal: AbortSignal | undefined,
  onData: SseHandler,
): Promise<void> {
  const retries = Math.max(0, Math.floor(settings.requestRetries));
  const timeoutMs = Math.max(1, settings.requestTimeoutSeconds) * 1000;
  let attempt = 0;
  let started = false;

  while (true) {
    const context = createAttemptContext(userSignal, timeoutMs);

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Accept: "text/event-stream",
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
        signal: context.signal,
      });

      if (!response.ok) {
        throw await readHttpError(response);
      }

      await readSse(response, (data) => {
        started = true;
        onData(data);
      });

      return;
    } catch (error) {
      if (userSignal?.aborted) {
        throw new RequestCancelledError();
      }

      let finalError = error;

      if (context.didTimeout()) {
        finalError = new RequestTimeoutError(
          `Request timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        );
      }

      if (attempt < retries && !started && isRetryable(finalError)) {
        attempt += 1;
        const retryDelay =
          Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** attempt) +
          Math.random() * 200;

        await delay(retryDelay, userSignal);
        continue;
      }

      throw finalError;
    } finally {
      context.cleanup();
    }
  }
}
