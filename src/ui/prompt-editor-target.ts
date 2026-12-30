import type { Editor } from "obsidian";

export function captureEditorTarget(editor: Editor, selectedText: string) {
  const from = { ...editor.getCursor("from") };
  const to = { ...editor.getCursor("to") };
  const cursorLine = selectedText ? undefined : editor.getLine(from.line);

  return (text: string, below = false): boolean => {
    if (to.line >= editor.lineCount() ||
        from.ch > editor.getLine(from.line).length ||
        to.ch > editor.getLine(to.line).length ||
        editor.getRange(from, to) !== selectedText ||
        (cursorLine !== undefined && editor.getLine(from.line) !== cursorLine)) {
      return false;
    }
    editor.replaceRange(below ? `\n${text}` : text, below ? to : from, to);
    return true;
  };
}
