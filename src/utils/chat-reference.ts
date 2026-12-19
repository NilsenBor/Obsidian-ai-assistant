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

export function createReferenceFromReadingContent(
  file: { path: string; name: string },
  content: string,
  clipboardText: string,
): ChatReference | null {
  const range = findReadingRange(content, clipboardText);

  if (!range) {
    return null;
  }

  const lines = normalizeReferenceText(content).split("\n");
  const startLine = Math.min(
    Math.max(1, range.startLine),
    Math.max(1, lines.length),
  );
  const endLine = Math.min(
    Math.max(startLine, range.endLine),
    Math.max(1, lines.length),
  );

  return {
    path: file.path,
    name: file.name,
    startLine,
    endLine,
    text: lines.slice(startLine - 1, endLine).join("\n"),
  };
}

function findReadingRange(
  content: string,
  clipboardText: string,
): { startLine: number; endLine: number } | null {
  const normalizedContent = normalizeReferenceText(content);
  const needle = normalizeReferenceText(clipboardText).trim();

  if (!needle) {
    return null;
  }

  const exactIndex = normalizedContent.indexOf(needle);

  if (exactIndex !== -1) {
    return {
      startLine: lineAt(normalizedContent, exactIndex),
      endLine: lineAt(normalizedContent, exactIndex + needle.length),
    };
  }

  const normalizedNeedle = needle.replace(/\s+/g, " ").toLowerCase();

  for (const stripMarkdown of [false, true]) {
    const view = buildSearchView(normalizedContent, stripMarkdown);
    const index = view.text.indexOf(normalizedNeedle);

    if (index !== -1) {
      const startLine = view.lines[index];
      const endLine = view.lines[index + normalizedNeedle.length - 1];

      if (startLine && endLine) {
        return { startLine, endLine };
      }
    }
  }

  return null;
}

function lineAt(content: string, index: number): number {
  let line = 1;

  for (let cursor = 0; cursor < index && cursor < content.length; cursor += 1) {
    if (content[cursor] === "\n") {
      line += 1;
    }
  }

  return line;
}

function buildSearchView(
  content: string,
  stripMarkdown: boolean,
): { text: string; lines: number[] } {
  const sourceLines = content.split("\n");
  let text = "";
  const lineMap: number[] = [];
  let inCodeBlock = false;

  for (let index = 0; index < sourceLines.length; index += 1) {
    const line = sourceLines[index];

    if (stripMarkdown && /^\s*(```|~~~)/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }

    const prepared =
      stripMarkdown && !inCodeBlock ? stripMarkdownLine(line) : line;
    const normalized = prepared
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();

    if (!normalized) {
      continue;
    }

    if (text.length) {
      text += " ";
      lineMap.push(index + 1);
    }

    text += normalized;

    for (let offset = 0; offset < normalized.length; offset += 1) {
      lineMap.push(index + 1);
    }
  }

  return { text, lines: lineMap };
}

function stripMarkdownLine(line: string): string {
  let result = line;

  result = result.replace(/^\s*(?:>\s*)+/, "");
  result = result.replace(/^\s*#{1,6}\s+/, "");
  result = result.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "");
  result = result.replace(/^\[[ xX]\]\s+/, "");
  result = result.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  result = result.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  result = result.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
  result = result.replace(/\[\[([^\]]+)\]\]/g, "$1");
  result = result.replace(/\[[^\]]+\]\([^)]*\)/g, "");
  result = result.replace(/`+/g, "");
  result = result.replace(/(\*\*|__|~~)/g, "");
  result = result.replace(/(^|[^\w])\*([^*]+)\*/g, "$1$2");
  result = result.replace(/(^|[^\w])_([^_]+)_/g, "$1$2");
  result = result.replace(/<[^>]+>/g, "");
  result = result.replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, "$1");

  return result;
}
