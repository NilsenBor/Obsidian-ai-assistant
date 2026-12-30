import { Component, MarkdownRenderer, Notice, type App } from "obsidian";

export function renderPromptResult(
  app: App,
  container: HTMLElement,
  text: string,
  hasSelection: boolean,
  replace: () => void,
  insertBelow: () => void,
): Component {
  const resultBody = container.createDiv({
    cls: "ai-assistant-result-body markdown-rendered",
  });
  const component = new Component();
  component.load();
  void MarkdownRenderer.render(
    app, text, resultBody, app.workspace.getActiveFile()?.path ?? "", component,
  );

  const actions = container.createDiv({
    cls: "ai-assistant-result-actions",
  });

  const replaceButton = actions.createEl("button", {
    text: hasSelection ? "Replace selection" : "Insert at cursor",
    cls: "mod-cta",
    attr: { type: "button" },
  });
  replaceButton.addEventListener("click", () => {
    replace();
  });

  const insertButton = actions.createEl("button", {
    text: "Insert below",
    attr: { type: "button" },
  });
  insertButton.addEventListener("click", () => {
    insertBelow();
  });

  const copyButton = actions.createEl("button", {
    text: "Copy",
    attr: { type: "button" },
  });
  copyButton.addEventListener("click", () => {
    void navigator.clipboard
      .writeText(text)
      .then(() => new Notice("Copied to clipboard."))
      .catch(() => new Notice("Could not copy to clipboard."));
  });
  return component;
}
