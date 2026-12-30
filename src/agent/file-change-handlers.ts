import { TFile, type App } from "obsidian";
import type { FileChange } from "../types";
import { arrayBufferToBase64, base64ToArrayBuffer } from "../utils/binary";
import { ensureParentFolders } from "./vault-folders";

async function replaceText(
  app: App,
  path: string,
  expected: string | undefined,
  replacement: string | undefined,
  conflict: string,
): Promise<void> {
  if (expected === undefined || replacement === undefined) {
    throw new Error("This change is missing its content.");
  }
  const file = getFile(app, path);
  await app.vault.process(file, (current) => {
    if (file.path !== path || current !== expected) {
      throw new Error(`${conflict}: ${path}`);
    }
    return replacement;
  });
}

export async function applyEdit(app: App, change: FileChange): Promise<string> {
  await replaceText(
    app, change.path, change.before, change.after,
    "The file changed since this proposal",
  );
  return `Updated ${change.path}`;
}

export async function applyCreateFile(app: App, change: FileChange): Promise<string> {
  const content = change.after;

  if (content === undefined) {
    throw new Error("This change is missing its content.");
  }

  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`File or folder already exists: ${change.path}`);
  }

  await ensureParentFolders(app, change.path);
  await app.vault.create(change.path, content);
  return `Created ${change.path}`;
}

export async function applyDeleteFile(app: App, change: FileChange): Promise<string> {
  const before = change.before;

  if (before === undefined) {
    throw new Error("This change is missing the original content.");
  }

  const file = getFile(app, change.path);
  const current = change.binary
    ? arrayBufferToBase64(await app.vault.readBinary(file))
    : await app.vault.read(file);

  if (current !== before) {
    throw new Error(`The file changed since this proposal: ${change.path}`);
  }

  await trashVerifiedFile(app, file, change.path);
  return `Deleted ${change.path}`;
}

export async function applyDuplicateFile(
  app: App,
  change: FileChange,
): Promise<string> {
  const content = change.after;

  if (content === undefined) {
    throw new Error("This change is missing its content.");
  }

  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`File or folder already exists: ${change.path}`);
  }

  await ensureParentFolders(app, change.path);

  if (change.binary) {
    await app.vault.createBinary(
      change.path,
      base64ToArrayBuffer(content),
    );
  } else {
    await app.vault.create(change.path, content);
  }

  return `Duplicated ${change.path}`;
}

export async function undoEdit(app: App, change: FileChange): Promise<string> {
  await replaceText(
    app, change.path, change.after, change.before,
    "The file changed since this was applied",
  );
  return `Reverted ${change.path}`;
}

export async function undoCreateFile(app: App, change: FileChange): Promise<string> {
  const after = change.after;

  if (after === undefined) {
    throw new Error("This change is missing its content.");
  }

  const file = getFile(app, change.path);
  const current = await app.vault.read(file);

  if (current !== after) {
    throw new Error(`The file changed since it was created: ${change.path}`);
  }

  await trashVerifiedFile(app, file, change.path);
  return `Removed created file ${change.path}`;
}

export async function undoDeleteFile(app: App, change: FileChange): Promise<string> {
  const before = change.before;

  if (before === undefined) {
    throw new Error("This change is missing the original content.");
  }

  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`A file or folder already exists: ${change.path}`);
  }

  await ensureParentFolders(app, change.path);

  if (change.binary) {
    await app.vault.createBinary(
      change.path,
      base64ToArrayBuffer(before),
    );
  } else {
    await app.vault.create(change.path, before);
  }

  return `Restored ${change.path}`;
}

export async function undoDuplicateFile(
  app: App,
  change: FileChange,
): Promise<string> {
  const after = change.after;

  if (after === undefined) {
    throw new Error("This change is missing its content.");
  }

  const file = getFile(app, change.path);
  const current = change.binary
    ? arrayBufferToBase64(await app.vault.readBinary(file))
    : await app.vault.read(file);

  if (current !== after) {
    throw new Error(`The duplicate changed since it was created: ${change.path}`);
  }

  await trashVerifiedFile(app, file, change.path);
  return `Removed duplicate ${change.path}`;
}

async function trashVerifiedFile(app: App, file: TFile, path: string): Promise<void> {
  if (file.path !== path || app.vault.getAbstractFileByPath(path) !== file) {
    throw new Error(`File moved or replaced: ${path}`);
  }
  await app.vault.trash(file, true);
}

function getFile(app: App, path: string): TFile {
  const file = app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) {
    throw new Error(`File not found: ${path}`);
  }

  return file;
}
