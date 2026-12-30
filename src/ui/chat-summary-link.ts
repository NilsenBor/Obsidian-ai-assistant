import { MarkdownView, Notice, TFile, type App } from "obsidian";

export async function openChatSummary(app: App, path?: string): Promise<void> {

  if (!path) {
    new Notice("Chat summary is not ready yet.");
    return;
  }

  const file = app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) {
    new Notice("Chat summary file not found.");
    return;
  }

  try {
    const existing = app.workspace
      .getLeavesOfType("markdown")
      .find(
        (leaf) =>
          leaf.view instanceof MarkdownView &&
          leaf.view.file?.path === path,
      );
    const leaf = existing ?? app.workspace.getLeaf("tab");

    await leaf.openFile(file, { active: true });
    await app.workspace.revealLeaf(leaf);
  } catch (error) {
    new Notice(
      error instanceof Error ? error.message : String(error),
    );
  }
}
