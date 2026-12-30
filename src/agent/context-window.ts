import type { ChatMessage, ProviderMessage } from "../types";
import { formatReferenceLines } from "../utils/chat-reference";

const TRUNCATED = "\n[Tool result truncated to fit context]";
const MESSAGE_OVERHEAD = 12;
const SUMMARY_OVERHEAD = 32;

const DEFAULT_MAX_TOKENS = 24000;
const RESERVED_TOKENS = 4000;
const MIN_HISTORY_TOKENS = 500;
const IMAGE_TOKENS = 1000;
const CHARS_PER_TOKEN = 3;
const SUMMARY_MAX_CHARS = 4000;
const SUMMARY_LINE_MAX_CHARS = 240;

export interface PreparedContextWindow {
  messages: ChatMessage[];
  omittedCount: number;
  summary?: string;
}

export function formatUserMessageText(message: ChatMessage): string {
  if (!message.references?.length) {
    return message.text;
  }

  const blocks = message.references.map((reference) => {
    const range = formatReferenceLines(reference);

    return `<context file="${reference.path}" lines="${range}">\n${reference.text}\n</context>`;
  });

  return `${blocks.join("\n\n")}${message.text ? `\n\n${message.text}` : ""}`;
}

function contextLimit(tokens: number): number {
  return Number.isFinite(tokens) && tokens >= 1
    ? Math.floor(tokens)
    : DEFAULT_MAX_TOKENS;
}

export function prepareContextWindow(
  messages: ChatMessage[],
  maxTokens: number,
  available = Infinity,
): PreparedContextWindow {
  if (!messages.length) {
    return { messages: [], omittedCount: 0 };
  }

  const budget = Math.min(
    available,
    Math.max(MIN_HISTORY_TOKENS, contextLimit(maxTokens) - RESERVED_TOKENS),
  );
  const kept: ChatMessage[] = [];
  let used = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const cost = estimateMessageTokens(message);

    if (kept.length === 0 || used + cost <= budget) {
      kept.unshift(message);
      used += cost;
    } else {
      break;
    }
  }

  const omittedCount = messages.length - kept.length;

  return {
    messages: kept,
    omittedCount,
    summary:
      omittedCount > 0
        ? summarizeMessages(messages.slice(0, omittedCount))
        : undefined,
  };
}

export function summarizeMessages(messages: ChatMessage[]): string {
  const lines: string[] = [];
  let length = 0;
  let included = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const line = formatSummaryLine(messages[index]);
    const separator = lines.length ? 1 : 0;

    if (
      included > 0 &&
      length + line.length + separator > SUMMARY_MAX_CHARS
    ) {
      break;
    }

    lines.unshift(line);
    length += line.length + separator;
    included += 1;
  }

  const omittedCount = messages.length - included;
  const header =
    omittedCount > 0
      ? `[${omittedCount} earlier message${omittedCount === 1 ? "" : "s"} omitted]\n`
      : "";

  return `${header}${lines.join("\n")}`;
}

function formatSummaryLine(message: ChatMessage): string {
  const role = message.role === "user" ? "User" : "Assistant";
  const parts: string[] = [];
  const text = compact(message.text);

  if (text) {
    parts.push(truncate(text, SUMMARY_LINE_MAX_CHARS));
  }

  if (message.references?.length) {
    parts.push(
      `context(${message.references
        .map(
          (reference) =>
            `${reference.name}:${formatReferenceLines(reference)}`,
        )
        .join(", ")})`,
    );
  }

  if (message.images?.length) {
    parts.push(`[${message.images.length} image${message.images.length === 1 ? "" : "s"}]`);
  }

  if (message.changes?.length) {
    parts.push(
      `[${message.changes.length} file change${message.changes.length === 1 ? "" : "s"}]`,
    );
  }

  return `${role}: ${parts.join(" ") || "(empty message)"}`;
}

function estimateMessageTokens(message: ChatMessage): number {
  const text =
    message.role === "user" ? formatUserMessageText(message) : message.text;

  return (
    MESSAGE_OVERHEAD + tokenCost(text) +
    (message.images?.length ?? 0) * IMAGE_TOKENS
  );
}

function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, maxLength - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

export class ContextLimitError extends Error {
  constructor() {
    super("Context limit reached. Shorten the request or increase the context window.");
  }
}

type ToolResult = Extract<ProviderMessage, { role: "tool" }>;

export function tokenCost(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

// Preserve every call ID and its matching result. Allocate small results first
// so a large note cannot crowd out short status or error messages.
function fitResults(results: ToolResult[], budget: number): void {
  const ordered = [...results].sort((a, b) => a.content.length - b.content.length);
  for (const [index, result] of ordered.entries()) {
    const share = Math.floor(budget / (ordered.length - index));
    const limit = share * CHARS_PER_TOKEN;
    if (result.content.length > limit) {
      if (limit < TRUNCATED.length) throw new ContextLimitError();
      const prefix = result.content.slice(0, limit - TRUNCATED.length);
      result.content = prefix.replace(/[\uD800-\uDBFF]$/, "") + TRUNCATED;
    }
    budget -= tokenCost(result.content);
  }
}

export function prepareAgentContext(
  history: ChatMessage[],
  turn: ProviderMessage[],
  maxTokens: number,
  systemPrompt: string,
  toolTokens: number,
): { messages: ProviderMessage[]; summary?: string } {
  const limit = contextLimit(maxTokens);
  const replyReserve = Math.min(RESERVED_TOKENS, Math.floor(limit / 5));
  let available = limit - replyReserve - tokenCost(systemPrompt) - toolTokens;

  const results: ToolResult[] = [];
  const exchanges = turn.map((message) => {
    available -= MESSAGE_OVERHEAD;
    if (message.role !== "tool") {
      available -= tokenCost(JSON.stringify(message));
      return message;
    }
    const copy = { ...message };
    results.push(copy);
    available -= tokenCost(message.name + message.toolCallId);
    return copy;
  });

  const latest = history[history.length - 1];
  const required = latest ? estimateMessageTokens(latest) : 0;
  if (required > available) throw new ContextLimitError();

  const resultTokens = results.reduce((sum, item) => sum + tokenCost(item.content), 0);
  const selected = prepareContextWindow(history, limit, available - resultTokens);
  const messages: ProviderMessage[] = selected.messages.map((message) => {
    available -= estimateMessageTokens(message);
    return message.role === "user"
      ? { role: "user", text: formatUserMessageText(message), images: message.images }
      : { role: "assistant", text: message.text };
  });

  const summarySpace = available - resultTokens - SUMMARY_OVERHEAD;
  const summary = selected.summary && summarySpace > 0
    ? truncate(selected.summary, summarySpace * CHARS_PER_TOKEN)
    : undefined;

  fitResults(results, available);
  return { messages: [...messages, ...exchanges], summary };
}
