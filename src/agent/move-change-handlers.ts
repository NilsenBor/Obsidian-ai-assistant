import { TFile, TFolder, type App } from "obsidian";
import type { FileChange } from "../types";
import { ensureParentFolders } from "./vault-folders";

async function moveVerifiedEntry(
  app: App,
  entry: TFile | TFolder,
  from: string,
  to: string,
): Promise<void> {
  if (entry.path !== from || app.vault.getAbstractFileByPath(from) !== entry) {
    throw new Error(`Source moved or replaced: ${from}`);
  }
  if (app.vault.getAbstractFileByPath(to)) {
    throw new Error(`Destination already exists: ${to}`);
  }
  await app.fileManager.renameFile(entry, to);
}

export async function applyMoveFile(
  app: App,
  change: FileChange,
): Promise<string> {
  const fromPath = change.fromPath;

  if (!fromPath) {
    throw new Error("This change is missing the source path.");
  }

  const source = app.vault.getAbstractFileByPath(fromPath);

  if (!(source instanceof TFile)) {
    throw new Error(`File not found: ${fromPath}`);
  }

  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`Destination already exists: ${change.path}`);
  }

  await ensureParentFolders(app, change.path);
  await moveVerifiedEntry(app, source, fromPath, change.path);
  return `Moved ${fromPath} -> ${change.path}`;
}

export async function applyMoveFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  const fromPath = change.fromPath;

  if (!fromPath) {
    throw new Error("This change is missing the source path.");
  }

  if (change.path.startsWith(`${fromPath}/`)) {
    throw new Error("A folder cannot be moved into itself.");
  }

  const source = app.vault.getAbstractFileByPath(fromPath);

  if (!(source instanceof TFolder)) {
    throw new Error(`Folder not found: ${fromPath}`);
  }

  if (source.path === "/") {
    throw new Error("The vault root cannot be moved.");
  }

  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`Destination already exists: ${change.path}`);
  }

  await ensureParentFolders(app, change.path);
  await moveVerifiedEntry(app, source, fromPath, change.path);
  return `Moved folder ${fromPath} -> ${change.path}`;
}

export async function undoMoveFile(
  app: App,
  change: FileChange,
): Promise<string> {
  const fromPath = change.fromPath;

  if (!fromPath) {
    throw new Error("This change is missing the source path.");
  }

  const destination = app.vault.getAbstractFileByPath(change.path);

  if (!(destination instanceof TFile)) {
    throw new Error(`File not found: ${change.path}`);
  }

  if (app.vault.getAbstractFileByPath(fromPath)) {
    throw new Error(`Source path already exists: ${fromPath}`);
  }

  await ensureParentFolders(app, fromPath);
  await moveVerifiedEntry(app, destination, change.path, fromPath);
  return `Moved back ${change.path} -> ${fromPath}`;
}

export async function undoMoveFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  const fromPath = change.fromPath;

  if (!fromPath) {
    throw new Error("This change is missing the source path.");
  }

  const destination = app.vault.getAbstractFileByPath(change.path);

  if (!(destination instanceof TFolder)) {
    throw new Error(`Folder not found: ${change.path}`);
  }

  if (app.vault.getAbstractFileByPath(fromPath)) {
    throw new Error(`Source path already exists: ${fromPath}`);
  }

  await ensureParentFolders(app, fromPath);
  await moveVerifiedEntry(app, destination, change.path, fromPath);
  return `Moved folder back ${change.path} -> ${fromPath}`;
}
