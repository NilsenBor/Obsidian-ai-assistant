import { expect, it, vi } from "vitest";
import type { Editor, EditorPosition } from "obsidian";
import { captureEditorTarget } from "../src/ui/prompt-editor-target";

function setup(from: EditorPosition, to: EditorPosition) {
  let lines = ["before draft after"];
  const replaceRange = vi.fn();
  const editor = {
    getCursor: (which: string) => which === "from" ? from : to,
    getRange: (start: EditorPosition, end: EditorPosition) =>
      lines[start.line].slice(start.ch, end.ch),
    getLine: (line: number) => lines[line],
    lineCount: () => lines.length,
    replaceRange,
  } as unknown as Editor;
  return { editor, replaceRange, update: (...next: string[]) => { lines = next; } };
}

it("writes to the captured range when the original text is intact", () => {
  const from = { line: 0, ch: 7 };
  const to = { line: 0, ch: 12 };
  const { editor, replaceRange } = setup(from, to);
  expect(captureEditorTarget(editor, "draft")("revised")).toBe(true);
  expect(replaceRange).toHaveBeenCalledExactlyOnceWith("revised", from, to);
});

it.each([false, true])("preserves edits when the original range changed (insert below: %s)", (below) => {
  const { editor, update, replaceRange } = setup({ line: 0, ch: 7 }, { line: 0, ch: 12 });
  const apply = captureEditorTarget(editor, "draft");
  update("before fixed after");
  expect(apply("revised", below)).toBe(false);
  expect(replaceRange).not.toHaveBeenCalled();
});

it("refuses insertion at an empty selection after its line changes", () => {
  const cursor = { line: 0, ch: 7 };
  const { editor, update, replaceRange } = setup(cursor, cursor);
  const apply = captureEditorTarget(editor, "");
  update("new prefix before draft after");
  expect(apply("revised")).toBe(false);
  expect(replaceRange).not.toHaveBeenCalled();
});
