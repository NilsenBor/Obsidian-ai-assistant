import { TFile, TFolder, type App } from "obsidian";
import type { FileChange, FileChangeKind } from "../types";
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from "../utils/binary";

export interface ChangeActionResult {
  ok: boolean;
  message: string;
}

export interface ApplyPendingResult {
  applied: number;
  firstError?: string;
}

type ChangeHandler = (app: App, change: FileChange) => Promise<string>;

interface ChangeHandlers {
  apply: ChangeHandler;
  undo: ChangeHandler;
}

const handlers: Record<FileChangeKind, ChangeHandlers> = {
  edit: { apply: applyEdit, undo: undoEdit },
  create: { apply: applyCreateFile, undo: undoCreateFile },
  delete: { apply: applyDeleteFile, undo: undoDeleteFile },
  "create-folder": { apply: applyCreateFolder, undo: undoCreateFolder },
  "delete-folder": { apply: applyDeleteFolder, undo: undoDeleteFolder },
  "move-file": { apply: applyMoveFile, undo: undoMoveFile },
  "move-folder": { apply: applyMoveFolder, undo: undoMoveFolder },
  "duplicate-file": { apply: applyDuplicateFile, undo: undoDuplicateFile },
  "duplicate-folder": { apply: applyDuplicateFolder, undo: undoDuplicateFolder },
};

export function canApplyChange(change: FileChange): boolean {
  return change.status === "pending" && hasRequiredData(change);
}

export function canUndoChange(change: FileChange): boolean {
  return change.status === "accepted" && hasRequiredData(change);
}

function hasRequiredData(change: FileChange): boolean {
  switch (change.kind ?? "edit") {
    case "edit":
      return change.before !== undefined && change.after !== undefined;
    case "create":
      return change.after !== undefined;
    case "delete":
      return change.before !== undefined;
    case "create-folder":
    case "delete-folder":
      return true;
    case "move-file":
    case "move-folder":
      return change.fromPath !== undefined;
    case "duplicate-file":
      return change.after !== undefined;
    case "duplicate-folder":
      return true;
  }
}

export async function applyPendingChanges(
  app: App,
  changes: FileChange[],
): Promise<ApplyPendingResult> {
  let applied = 0;
  let firstError: string | undefined;

  for (const change of changes) {
    if (change.status !== "pending") {
      continue;
    }

    const result = await applyFileChange(app, change);

    if (result.ok) {
      applied += 1;
    } else if (!firstError) {
      firstError = result.message;
    }
  }

  return { applied, firstError };
}

export function applyFileChange(
  app: App,
  change: FileChange,
): Promise<ChangeActionResult> {
  return runChange(app, change, "apply");
}

export function undoFileChange(
  app: App,
  change: FileChange,
): Promise<ChangeActionResult> {
  return runChange(app, change, "undo");
}

async function runChange(
  app: App,
  change: FileChange,
  action: "apply" | "undo",
): Promise<ChangeActionResult> {
  if (action === "apply" && change.status !== "pending") {
    return { ok: false, message: "This change is no longer pending." };
  }
  if (action === "undo" && change.status !== "accepted") {
    return { ok: false, message: "This change is not applied." };
  }

  try {
    const handler = handlers[change.kind ?? "edit"][action];
    const message = await handler(app, change);
    change.status = action === "apply" ? "accepted" : "pending";
    return { ok: true, message };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

async function applyEdit(app: App, change: FileChange): Promise<string> {
  const before = change.before;
  const after = change.after;

  if (before === undefined || after === undefined) {
    throw new Error("This change is missing its content.");
  }

  const file = getFile(app, change.path);
  const current = await app.vault.read(file);

  if (current !== before) {
    throw new Error(`The file changed since this proposal: ${change.path}`);
  }

  await app.vault.modify(file, after);
  return `Updated ${change.path}`;
}

async function applyCreateFile(app: App, change: FileChange): Promise<string> {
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

async function applyDeleteFile(app: App, change: FileChange): Promise<string> {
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

  await app.vault.trash(file, true);
  return `Deleted ${change.path}`;
}

async function applyCreateFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  const existing = app.vault.getAbstractFileByPath(change.path);

  if (existing instanceof TFile) {
    throw new Error(`A file already exists at this path: ${change.path}`);
  }

  await ensureFolder(app, change.path);
  return `Created folder ${change.path}`;
}

async function applyDeleteFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  const existing = app.vault.getAbstractFileByPath(change.path);

  if (!(existing instanceof TFolder)) {
    throw new Error(`Folder not found: ${change.path}`);
  }

  if (change.files !== undefined || change.folders !== undefined) {
    await verifyFolderSnapshot(app, existing, change);
  }

  await app.vault.trash(existing, true);
  return `Deleted folder ${change.path}`;
}

async function applyMoveFile(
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
  await app.fileManager.renameFile(source, change.path);
  return `Moved ${fromPath} -> ${change.path}`;
}

async function applyMoveFolder(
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
  await app.fileManager.renameFile(source, change.path);
  return `Moved folder ${fromPath} -> ${change.path}`;
}

async function applyDuplicateFile(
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

async function applyDuplicateFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`File or folder already exists: ${change.path}`);
  }

  await writeFolderSnapshot(app, change);
  return `Duplicated folder ${change.path}`;
}

async function undoEdit(app: App, change: FileChange): Promise<string> {
  const before = change.before;
  const after = change.after;

  if (before === undefined || after === undefined) {
    throw new Error("This change is missing its content.");
  }

  const file = getFile(app, change.path);
  const current = await app.vault.read(file);

  if (current !== after) {
    throw new Error(`The file changed since this was applied: ${change.path}`);
  }

  await app.vault.modify(file, before);
  return `Reverted ${change.path}`;
}

async function undoCreateFile(app: App, change: FileChange): Promise<string> {
  const after = change.after;

  if (after === undefined) {
    throw new Error("This change is missing its content.");
  }

  const file = getFile(app, change.path);
  const current = await app.vault.read(file);

  if (current !== after) {
    throw new Error(`The file changed since it was created: ${change.path}`);
  }

  await app.vault.trash(file, true);
  return `Removed created file ${change.path}`;
}

async function undoDeleteFile(app: App, change: FileChange): Promise<string> {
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

async function undoCreateFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  const folder = app.vault.getAbstractFileByPath(change.path);

  if (!(folder instanceof TFolder)) {
    throw new Error(`Folder not found: ${change.path}`);
  }

  if (folder.children.length > 0) {
    throw new Error(`Folder is not empty: ${change.path}`);
  }

  await app.vault.trash(folder, true);
  return `Removed created folder ${change.path}`;
}

async function undoDeleteFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`Folder already exists: ${change.path}`);
  }

  await writeFolderSnapshot(app, change);
  return `Restored folder ${change.path}`;
}

async function undoMoveFile(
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
  await app.fileManager.renameFile(destination, fromPath);
  return `Moved back ${change.path} -> ${fromPath}`;
}

async function undoMoveFolder(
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
  await app.fileManager.renameFile(destination, fromPath);
  return `Moved folder back ${change.path} -> ${fromPath}`;
}

async function undoDuplicateFile(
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

  await app.vault.trash(file, true);
  return `Removed duplicate ${change.path}`;
}

async function undoDuplicateFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  const folder = app.vault.getAbstractFileByPath(change.path);

  if (!(folder instanceof TFolder)) {
    throw new Error(`Folder not found: ${change.path}`);
  }

  if (change.files !== undefined || change.folders !== undefined) {
    await verifyFolderSnapshot(app, folder, change);
  }

  await app.vault.trash(folder, true);
  return `Removed duplicated folder ${change.path}`;
}

async function writeFolderSnapshot(app: App, change: FileChange): Promise<void> {
  const folders = [...(change.folders ?? [])].sort(
    (left, right) => left.split("/").length - right.split("/").length,
  );

  for (const folder of folders) {
    await ensureFolder(app, folder);
  }

  for (const file of change.files ?? []) {
    if (app.vault.getAbstractFileByPath(file.path)) {
      throw new Error(`File already exists: ${file.path}`);
    }

    await ensureParentFolders(app, file.path);

    if (file.binary) {
      await app.vault.createBinary(
        file.path,
        base64ToArrayBuffer(file.content),
      );
    } else {
      await app.vault.create(file.path, file.content);
    }
  }
}

function getFile(app: App, path: string): TFile {
  const file = app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) {
    throw new Error(`File not found: ${path}`);
  }

  return file;
}

async function verifyFolderSnapshot(
  app: App,
  folder: TFolder,
  change: FileChange,
): Promise<void> {
  const current = collectFolderPaths(folder);
  const expectedFiles = (change.files ?? [])
    .map((file) => file.path)
    .sort();
  const actualFiles = current.files.map((file) => file.path).sort();
  const expectedFolders = [...(change.folders ?? [])].sort();
  const actualFolders = [...current.folders].sort();

  if (
    !sameStrings(expectedFiles, actualFiles) ||
    !sameStrings(expectedFolders, actualFolders)
  ) {
    throw new Error(`Folder changed since this proposal: ${change.path}`);
  }

  const expectedFilesByPath = new Map(
    (change.files ?? []).map((file) => [file.path, file]),
  );

  for (const file of current.files) {
    const expected = expectedFilesByPath.get(file.path);

    if (!expected) {
      throw new Error(`Folder changed since this proposal: ${change.path}`);
    }

    const currentContent = expected.binary
      ? arrayBufferToBase64(await app.vault.readBinary(file))
      : await app.vault.read(file);

    if (currentContent !== expected.content) {
      throw new Error(`Folder changed since this proposal: ${change.path}`);
    }
  }
}

function collectFolderPaths(folder: TFolder): {
  files: TFile[];
  folders: string[];
} {
  const files: TFile[] = [];
  const folders: string[] = [];

  const walk = (current: TFolder): void => {
    folders.push(current.path);

    for (const child of current.children) {
      if (child instanceof TFolder) {
        walk(child);
      } else if (child instanceof TFile) {
        files.push(child);
      }
    }
  };

  walk(folder);
  return { files, folders };
}

function sameStrings(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

async function ensureParentFolders(app: App, path: string): Promise<void> {
  const parts = path.split("/");
  parts.pop();

  let current = "";

  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    await ensureFolder(app, current);
  }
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
