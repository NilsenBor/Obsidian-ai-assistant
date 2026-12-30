import { TFolder, type App } from "obsidian";
import { getParentPath } from "./paths";

export async function ensureParentFolders(app: App, path: string): Promise<void> {
  const parent = getParentPath(path);
  if (parent) await ensureFolder(app, parent);
}

async function ensureFolder(app: App, path: string): Promise<void> {
  const parts = path.split("/");
  let current = "";

  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const existing = app.vault.getAbstractFileByPath(current);

    if (!existing) {
      await app.vault.createFolder(current);
    } else if (!(existing instanceof TFolder)) {
      throw new Error(`Cannot create folder because a file exists: ${current}`);
    }
  }
}
