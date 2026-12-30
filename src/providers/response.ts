import type { ChatResponse, ToolCall } from "../types";
import { generateToolCallId } from "./shared";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function checkProviderError(event: Record<string, unknown>): void {
  if (!event.error && event.type !== "error") return;

  const error = event.error;
  const message = isRecord(error) ? error.message : error;
  throw new Error(
    typeof message === "string" ? message : "The provider returned an error.",
  );
}

export function orderedToolCalls(calls: Map<number, ToolCall>): ToolCall[] {
  return [...calls.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, call]) => call)
    .filter((call) => Boolean(call.name))
    .map((call) => ({
      id: call.id || generateToolCallId(),
      name: call.name,
      arguments: call.arguments || "{}",
    }));
}

export function finishResponse(text: string, toolCalls: ToolCall[]): ChatResponse {
  const finalText = text.trim();
  if (!finalText && !toolCalls.length) {
    throw new Error("The provider returned an empty response.");
  }
  return { text: finalText, toolCalls };
}
