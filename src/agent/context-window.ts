import type { ChatMessage } from "../types";
import { formatReferenceLines } from "../utils/chat-reference";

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

export function prepareContextWindow(
  messages: ChatMessage[],
  maxTokens: number,
): PreparedContextWindow {
  if (!messages.length) {
    return { messages: [], omittedCount: 0 };
  }

  const safeMaxTokens =
    Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.floor(maxTokens)
      : DEFAULT_MAX_TOKENS;
  const budget = Math.max(
    MIN_HISTORY_TOKENS,
    safeMaxTokens - RESERVED_TOKENS,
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
    Math.ceil(text.length / CHARS_PER_TOKEN) +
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

  return `${text.slice(0, maxLength - 1)}…`;
}
