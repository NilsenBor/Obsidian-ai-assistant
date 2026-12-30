import { isProtectedPath } from "../agent/paths";
import { MarkdownView, Notice, setIcon, TFile, type App } from "obsidian";
import type { ChatReference } from "../types";
import {
  createReferenceFromEditor,
  createReferenceFromReadingContent,
  formatReferenceLines,
} from "../utils/chat-reference";

export function renderReferenceChips(
  app: App,
  container: HTMLElement,
  references: ChatReference[],
  onRemove?: (index: number) => void,
): void {
  references.forEach((reference, index) => {
    const chip = container.createDiv({
      cls: "ai-assistant-reference-chip",
    });
    const open = chip.createEl("button", {
      cls: "ai-assistant-reference-open",
      attr: {
        type: "button",
        title: reference.path,
      },
    });
    const icon = open.createSpan({
      cls: "ai-assistant-reference-icon",
    });

    setIcon(icon, "file-text");
    open.createSpan({
      text: `${reference.name}:${formatReferenceLines(reference)}`,
    });
    open.addEventListener("click", () => {
      void openReference(app, reference);
    });

    if (onRemove) {
      const remove = chip.createEl("button", {
        cls: "clickable-icon ai-assistant-reference-remove",
        attr: {
          type: "button",
          "aria-label": "Remove context",
          title: "Remove context",
        },
      });

      setIcon(remove, "x");
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        onRemove(index);
      });
    }
  });
}

export function findOpenReference(app: App, text: string): ChatReference | null {
  if (!text.trim()) {
    return null;
  }

  for (const leaf of app.workspace.getLeavesOfType("markdown")) {
    const view = leaf.view;

    if (!(view instanceof MarkdownView) || !view.file ||
        isProtectedPath(view.file.path, app.vault.configDir)) {
      continue;
    }

    const reference = createReferenceFromEditor(
      view.file,
      view.editor,
      text,
    );

    if (reference) {
      return reference;
    }

    if (view.getMode() === "preview") {
      const readingReference = createReferenceFromReadingContent(
        view.file,
        view.getViewData(),
        text,
      );

      if (readingReference) {
        return readingReference;
      }
    }
  }

  return null;
}

async function openReference(app: App, reference: ChatReference): Promise<void> {
  const file = app.vault.getAbstractFileByPath(reference.path);

  if (!(file instanceof TFile)) {
    new Notice(`File not found: ${reference.path}`);
    return;
  }

  try {
    const existing = app.workspace
      .getLeavesOfType("markdown")
      .find(
        (leaf) =>
          leaf.view instanceof MarkdownView &&
          leaf.view.file?.path === reference.path,
      );
    const leaf = existing ?? app.workspace.getLeaf("tab");

    await leaf.openFile(file, {
      active: true,
      eState: { line: Math.max(0, reference.startLine - 1) },
    });
    await app.workspace.revealLeaf(leaf);

    if (leaf.view instanceof MarkdownView) {
      const editor = leaf.view.editor;
      const lineCount = editor.lineCount();

      if (lineCount > 0) {
        const start = Math.min(
          Math.max(0, reference.startLine - 1),
          lineCount - 1,
        );
        const end = Math.min(
          Math.max(start, reference.endLine - 1),
          lineCount - 1,
        );
        const from = { line: start, ch: 0 };
        const to = { line: end, ch: editor.getLine(end).length };

        editor.setSelection(from, to);
        editor.scrollIntoView({ from, to }, true);
      }
    }
  } catch (error) {
    new Notice(
      error instanceof Error ? error.message : String(error),
    );
  }
}
