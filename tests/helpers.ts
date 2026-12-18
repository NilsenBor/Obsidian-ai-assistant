const encoder = new TextEncoder();

export function sseResponse(
  chunks: string[],
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }

      controller.close();
    },
  });

  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/event-stream",
      ...headers,
    },
  });
}

export function textResponse(text: string, status = 200): Response {
  return new Response(text, { status });
}

export function openAiEvent(delta: unknown): string {
  return `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
}

export function anthropicEvent(data: unknown): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

export function geminiEvent(parts: unknown[]): string {
  return `data: ${JSON.stringify({
    candidates: [{ content: { parts } }],
  })}\n\n`;
}

export const DONE = "data: [DONE]\n\n";
