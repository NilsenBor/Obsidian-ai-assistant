import type { Editor } from "obsidian";
import type { ChatReference } from "../types";

export function createReferenceFromEditor(
  file: { path: string; name: string },
  editor: Editor,
  clipboardText: string,
): ChatReference | null {
  const selection = editor.getSelection();

  if (!selection || !referenceTextsMatch(selection, clipboardText)) {
    return null;
  }

  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  const startLine = from.line + 1;
  const endLine =
    to.ch === 0 && to.line > from.line ? to.line : to.line + 1;

  return {
    path: file.path,
    name: file.name,
    startLine,
    endLine: Math.max(startLine, endLine),
    text: selection,
  };
}

export function referenceTextsMatch(left: string, right: string): boolean {
  const normalizedLeft = normalizeReferenceText(left);
  const normalizedRight = normalizeReferenceText(right);

  return (
    normalizedLeft === normalizedRight ||
    normalizedLeft.trim() === normalizedRight.trim()
  );
}

export function normalizeReferenceText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

export function formatReferenceLines(reference: ChatReference): string {
  return reference.startLine === reference.endLine
    ? `${reference.startLine}`
    : `${reference.startLine}-${reference.endLine}`;
}
