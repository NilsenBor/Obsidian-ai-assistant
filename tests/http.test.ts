import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HttpError,
  RequestCancelledError,
  RequestTimeoutError,
  postSse,
} from "../src/providers/http";
import { createDefaultSettings } from "../src/types";
import { sseResponse, textResponse } from "./helpers";

function hangingFetch() {
  return vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      }),
  );
}

function hangingStreamResponse(signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"partial":true}\n\n'));
      signal.addEventListener(
        "abort",
        () => controller.error(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    },
  });

  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("postSse", () => {
  it("skips empty events and reports malformed JSON separately", async () => {
    vi.stubGlobal("fetch", async () =>
      sseResponse(["data:\n\ndata: {\"ok\":true}\n\ndata: invalid\n\n"]),
    );
    const onData = vi.fn();

    await expect(
      postSse("https://example.test", {}, {}, createDefaultSettings(), undefined, onData),
    ).rejects.toThrow("invalid streaming response");
    expect(onData).toHaveBeenCalledExactlyOnceWith({ ok: true });
  });

  it("parses events split across chunks", async () => {
    const firstEvent = 'data: {"n":1}\n\n';
    const secondEvent = 'data: {"n":2}\n\n';
    const fetchMock = vi.fn(async () =>
      sseResponse([
        firstEvent.slice(0, 7),
        firstEvent.slice(7) + secondEvent,
      ]),
    );

    vi.stubGlobal("fetch", fetchMock);

    const events: unknown[] = [];
    await postSse(
      "https://example.test",
      {},
      {},
      createDefaultSettings(),
      undefined,
      (data) => events.push(data),
    );

    expect(events).toEqual([{ n: 1 }, { n: 2 }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops at the done event", async () => {
    const fetchMock = vi.fn(async () =>
      sseResponse([
        'data: {"n":1}\n\n',
        "data: [DONE]\n\n",
        'data: {"n":2}\n\n',
      ]),
    );

    vi.stubGlobal("fetch", fetchMock);

    const events: unknown[] = [];
    await postSse(
      "https://example.test",
      {},
      {},
      createDefaultSettings(),
      undefined,
      (data) => events.push(data),
    );

    expect(events).toEqual([{ n: 1 }]);
  });

  it("retries retryable HTTP failures before the stream starts", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(textResponse("temporary", 503))
      .mockResolvedValueOnce(sseResponse(['data: {"ok":true}\n\n']));
    const settings = createDefaultSettings();
    settings.requestRetries = 1;

    vi.stubGlobal("fetch", fetchMock);

    const events: unknown[] = [];
    await postSse(
      "https://example.test",
      {},
      {},
      settings,
      undefined,
      (data) => events.push(data),
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(events).toEqual([{ ok: true }]);
  });

  it("does not retry non-retryable HTTP failures", async () => {
    const fetchMock = vi.fn(async () => textResponse("bad request", 400));
    const settings = createDefaultSettings();
    settings.requestRetries = 2;

    vi.stubGlobal("fetch", fetchMock);

    await expect(
      postSse(
        "https://example.test",
        {},
        {},
        settings,
        undefined,
        () => undefined,
      ),
    ).rejects.toBeInstanceOf(HttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("times out a hanging request", async () => {
    const fetchMock = hangingFetch();
    const settings = createDefaultSettings();
    settings.requestRetries = 0;
    settings.requestTimeoutSeconds = 1;

    vi.stubGlobal("fetch", fetchMock);

    await expect(
      postSse(
        "https://example.test",
        {},
        {},
        settings,
        undefined,
        () => undefined,
      ),
    ).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  it("cancels a hanging request", async () => {
    const fetchMock = hangingFetch();
    const settings = createDefaultSettings();
    settings.requestRetries = 0;
    settings.requestTimeoutSeconds = 5;
    const controller = new AbortController();

    vi.stubGlobal("fetch", fetchMock);

    const request = postSse(
      "https://example.test",
      {},
      {},
      settings,
      controller.signal,
      () => undefined,
    );
    setTimeout(() => controller.abort(), 10);

    await expect(request).rejects.toBeInstanceOf(RequestCancelledError);
  });

  it("times out a streaming response without retrying", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      hangingStreamResponse(init.signal as AbortSignal),
    );
    const settings = createDefaultSettings();
    settings.requestRetries = 2;
    settings.requestTimeoutSeconds = 1;

    vi.stubGlobal("fetch", fetchMock);

    await expect(
      postSse(
        "https://example.test",
        {},
        {},
        settings,
        undefined,
        () => undefined,
      ),
    ).rejects.toBeInstanceOf(RequestTimeoutError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cancels a streaming response", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      hangingStreamResponse(init.signal as AbortSignal),
    );
    const settings = createDefaultSettings();
    settings.requestRetries = 2;
    settings.requestTimeoutSeconds = 5;
    const controller = new AbortController();

    vi.stubGlobal("fetch", fetchMock);

    const request = postSse(
      "https://example.test",
      {},
      {},
      settings,
      controller.signal,
      () => undefined,
    );
    setTimeout(() => controller.abort(), 10);

    await expect(request).rejects.toBeInstanceOf(RequestCancelledError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
