import { describe, expect, it } from "vitest";
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from "../src/utils/binary";

describe("binary helpers", () => {
  it("round-trips arbitrary bytes through base64", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 255]);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    );

    const base64 = arrayBufferToBase64(buffer);
    const decoded = new Uint8Array(base64ToArrayBuffer(base64));

    expect([...decoded]).toEqual([...bytes]);
  });

  it("encodes text bytes predictably", () => {
    const bytes = new TextEncoder().encode("PNGDATA");
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    );

    expect(arrayBufferToBase64(buffer)).toBe("UE5HREFUQQ==");
  });
});
