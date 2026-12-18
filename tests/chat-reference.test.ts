import { describe, expect, it } from "vitest";
import {
  createReferenceFromEditor,
  formatReferenceLines,
  referenceTextsMatch,
} from "../src/utils/chat-reference";

function createEditor(
  selection: string,
  from: { line: number; ch: number },
  to: { line: number; ch: number },
) {
  return {
    getSelection: () => selection,
    getCursor: (kind: "from" | "to") => (kind === "from" ? from : to),
  } as any;
}

describe("chat references", () => {
  it("matches clipboard text with normalized line endings", () => {
    expect(referenceTextsMatch("alpha\r\nbeta", "alpha\nbeta")).toBe(true);
    expect(referenceTextsMatch(" alpha ", "alpha")).toBe(true);
    expect(referenceTextsMatch("alpha", "beta")).toBe(false);
  });

  it("builds a reference with an inclusive line range", () => {
    const file = { path: "Notes/A.md", name: "A.md" };

    const single = createReferenceFromEditor(
      file,
      createEditor("alpha", { line: 0, ch: 2 }, { line: 0, ch: 7 }),
      "alpha",
    );
    expect(single).toEqual({
      path: "Notes/A.md",
      name: "A.md",
      startLine: 1,
      endLine: 1,
      text: "alpha",
    });

    const multi = createReferenceFromEditor(
      file,
      createEditor("alpha\nbeta", { line: 1, ch: 0 }, { line: 2, ch: 4 }),
      "alpha\nbeta",
    );
    expect(multi).toMatchObject({ startLine: 2, endLine: 3 });

    const withTrailingNewline = createReferenceFromEditor(
      file,
      createEditor("alpha\n", { line: 1, ch: 0 }, { line: 2, ch: 0 }),
      "alpha\n",
    );
    expect(withTrailingNewline).toMatchObject({ startLine: 2, endLine: 2 });
  });

  it("ignores pasted text that does not match the editor selection", () => {
    const reference = createReferenceFromEditor(
      { path: "Notes/A.md", name: "A.md" },
      createEditor("alpha", { line: 0, ch: 0 }, { line: 0, ch: 5 }),
      "beta",
    );

    expect(reference).toBeNull();
  });

  it("formats line ranges for labels", () => {
    expect(
      formatReferenceLines({
        path: "A.md",
        name: "A.md",
        startLine: 2,
        endLine: 2,
        text: "",
      }),
    ).toBe("2");
    expect(
      formatReferenceLines({
        path: "A.md",
        name: "A.md",
        startLine: 2,
        endLine: 5,
        text: "",
      }),
    ).toBe("2-5");
  });
});
