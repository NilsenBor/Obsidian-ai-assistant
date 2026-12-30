import { afterEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { ChatComposer } from "../src/ui/chat-composer";
import * as images from "../src/utils/images";

function setup() {
  const elements = new Map<string, ElementStub>();
  class ElementStub extends EventTarget {
    style = {};
    value = "";
    selectionStart = 0;
    selectionEnd = 0;
    disabled = false;
    title = "";
    createDiv() { return new ElementStub(); }
    createEl(tag: string, options: { cls?: string }) {
      const element = new ElementStub();
      elements.set(options.cls ?? tag, element);
      return element;
    }
    empty() {}
    setAttribute() {}
    setRangeText(text: string, start: number, end: number) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
    }
  }

  const index = {
    isReady: () => false,
    ensureBuilt: vi.fn(async () => {}),
    findReference: vi.fn(() => null),
  };
  const send = vi.fn();
  const stop = vi.fn();
  const app = { workspace: { getLeavesOfType: () => [] } } as unknown as App;
  const composer = new ChatComposer(new ElementStub() as unknown as HTMLElement, {
    app, index, send, stop, supportsImages: () => true,
  });
  const input = elements.get("ai-assistant-input")!;
  const button = elements.get("ai-assistant-send-button")!;
  function paste(text: string, files: File[] = []) {
    const clipboardData = { files, items: [], getData: () => text };
    input.dispatchEvent(Object.assign(new Event("paste"), { clipboardData }));
  }
  return { composer, input, button, send, stop, paste, index };
}

afterEach(() => vi.restoreAllMocks());

describe("chat composer", () => {
  it("routes the action button to Send or Stop according to the current state", () => {
    const { composer, button, send, stop } = setup();
    button.dispatchEvent(new Event("click"));
    composer.setBusy(true);
    expect(button.title).toBe("Stop");
    button.dispatchEvent(new Event("click"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("does not paste text from a previous draft after indexing", async () => {
    const { composer, input, paste, index } = setup();
    paste("old note");
    composer.reset();
    input.value = "new draft";
    await Promise.resolve();
    expect(index.findReference).not.toHaveBeenCalled();
    expect(composer.message()?.text).toBe("new draft");
  });

  it("falls back to plain text if indexing fails", async () => {
    const { composer, paste, index } = setup();
    index.ensureBuilt.mockRejectedValueOnce(new Error("Index unavailable"));
    paste("plain text");
    await Promise.resolve();
    expect(composer.message()?.text).toBe("plain text");
  });

  it("blocks incomplete submissions and ignores stale image reads after reset", async () => {
    const { composer, input, paste } = setup();
    vi.spyOn(images, "fileToDataUrl").mockResolvedValue("data:image/png;base64,AAAA");
    input.value = "previous";
    paste("", [{ type: "image/png" } as File]);
    expect(composer.message()).toBeNull();
    composer.reset();
    input.value = "next";
    await Promise.resolve();
    expect(composer.message()?.images).toBeUndefined();
    expect(composer.message()?.text).toBe("next");
  });
});
