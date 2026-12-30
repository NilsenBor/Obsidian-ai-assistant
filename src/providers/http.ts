import type { AiAssistantSettings } from "../types";
import { isRecord } from "./response";

const RETRYABLE_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const BASE_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 5000;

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

type SseHandler = (data: Record<string, unknown>) => void;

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

  if (!data) return true;
  if (data === "[DONE]") return false;

  let event: unknown;
  try {
    event = JSON.parse(data);
  } catch {
    throw new Error("The provider returned an invalid streaming response.");
  }

  if (!isRecord(event)) {
    throw new Error("The provider returned an invalid streaming response.");
  }
  onData(event);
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
