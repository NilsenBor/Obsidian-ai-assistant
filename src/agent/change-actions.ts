import { TFile, TFolder, type App } from "obsidian";
import type { FileChange, FileChangeKind, FileSnapshot } from "../types";
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from "../utils/binary";
import { validateChangePaths } from "./change-validation";
import { getParentPath } from "./paths";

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
      return true;
    case "move-file":
    case "move-folder":
      return change.fromPath !== undefined;
    case "duplicate-file":
      return change.after !== undefined;
    case "delete-folder":
    case "duplicate-folder":
      return change.files !== undefined && !!change.folders?.includes(change.path);
  }
}

const writing = new WeakSet<App["vault"]>();
const BUSY = "Another file operation is in progress.";

export function isWriting(app: App): boolean {
  return writing.has(app.vault);
}

export type RunChange = (
  change: FileChange,
  action: "apply" | "undo",
) => Promise<ChangeActionResult>;

export async function withChangeLock<T>(
  app: App,
  busy: (message: string) => T,
  operation: (run: RunChange) => Promise<T>,
): Promise<T> {
  if (isWriting(app)) return busy(BUSY);
  writing.add(app.vault);
  try {
    return await operation((change, action) => runChange(app, change, action));
  } finally {
    writing.delete(app.vault);
  }
}

export function applyPendingChanges(
  app: App,
  changes: FileChange[],
): Promise<ApplyPendingResult> {
  return withChangeLock<ApplyPendingResult>(
    app,
    (firstError) => ({ applied: 0, firstError }),
    async (run) => {
      const applied: FileChange[] = [];
      for (const change of changes) {
        if (change.status !== "pending") continue;
        const result = await run(change, "apply");
        if (result.ok) {
          applied.push(change);
          continue;
        }

        const failures: string[] = [];
        for (const previous of applied.reverse()) {
          const undo = await run(previous, "undo");
          if (!undo.ok) failures.push(undo.message);
        }
        const detail = failures.length
          ? ` Rollback failed: ${failures.join("; ")}`
          : applied.length ? " Earlier changes were reverted." : "";
        return { applied: failures.length, firstError: result.message + detail };
      }
      return { applied: applied.length };
    },
  );
}

function busyResult(message: string): ChangeActionResult {
  return { ok: false, message };
}

export function applyFileChange(
  app: App,
  change: FileChange,
): Promise<ChangeActionResult> {
  return withChangeLock(app, busyResult, (run) => run(change, "apply"));
}

export function undoFileChange(
  app: App,
  change: FileChange,
): Promise<ChangeActionResult> {
  return withChangeLock(app, busyResult, (run) => run(change, "undo"));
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
    validateChangePaths(change, app.vault.configDir);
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

async function applyEdit(app: App, change: FileChange): Promise<string> {
  await replaceText(
    app, change.path, change.before, change.after,
    "The file changed since this proposal",
  );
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

  await trashVerifiedFile(app, file, change.path);
  return `Deleted ${change.path}`;
}

async function applyCreateFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  const existing = app.vault.getAbstractFileByPath(change.path);

  if (existing) {
    throw new Error(`File or folder already exists at this path: ${change.path}`);
  }

  await ensureParentFolders(app, change.path);
  await app.vault.createFolder(change.path);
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

  await verifyFolderSnapshot(app, existing, change);

  await app.vault.trash(existing, true);
  return `Deleted folder ${change.path}`;
}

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
  await moveVerifiedEntry(app, source, fromPath, change.path);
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
  await moveVerifiedEntry(app, source, fromPath, change.path);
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
  await replaceText(
    app, change.path, change.after, change.before,
    "The file changed since this was applied",
  );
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

  await trashVerifiedFile(app, file, change.path);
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
  await moveVerifiedEntry(app, destination, change.path, fromPath);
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
  await moveVerifiedEntry(app, destination, change.path, fromPath);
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

  await trashVerifiedFile(app, file, change.path);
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

  await verifyFolderSnapshot(app, folder, change);

  await app.vault.trash(folder, true);
  return `Removed duplicated folder ${change.path}`;
}

async function trashVerifiedFile(app: App, file: TFile, path: string): Promise<void> {
  if (file.path !== path || app.vault.getAbstractFileByPath(path) !== file) {
    throw new Error(`File moved or replaced: ${path}`);
  }
  await app.vault.trash(file, true);
}

async function writeFolderSnapshot(app: App, change: FileChange): Promise<void> {
  const folders = [...(change.folders ?? [])].sort(
    (left, right) => left.split("/").length - right.split("/").length,
  );
  const createdFolders: string[] = [];
  const createdFiles: FileSnapshot[] = [];
  await ensureParentFolders(app, change.path);

  // Claim a new root exclusively. Never merge with a concurrently created folder.
  const root = await app.vault.createFolder(change.path);
  createdFolders.push(change.path);
  try {
    for (const folder of folders) {
      if (folder === change.path) continue;
      await app.vault.createFolder(folder);
      createdFolders.push(folder);
    }
    for (const file of change.files ?? []) {
      if (file.binary) {
        await app.vault.createBinary(file.path, base64ToArrayBuffer(file.content));
      } else {
        await app.vault.create(file.path, file.content);
      }
      createdFiles.push(file);
    }
  } catch (error) {
    try {
      await verifyFolderSnapshot(app, root, {
        ...change,
        folders: createdFolders,
        files: createdFiles,
      });
      await app.vault.trash(root, true);
    } catch (cleanupError) {
      throw new Error(
        `${error}. Could not clean up ${change.path}: ${cleanupError}`,
        { cause: cleanupError },
      );
    }
    throw error;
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

  function checkStructure(files: string[], folders: string[]): void {
    if (
      app.vault.getAbstractFileByPath(change.path) !== folder ||
      !sameStrings(expectedFiles, files) ||
      !sameStrings(expectedFolders, folders)
    ) {
      throw new Error(`Folder changed since this proposal: ${change.path}`);
    }
  }

  checkStructure(actualFiles, actualFolders);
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

  // Files can be added or moved while the asynchronous reads are in progress.
  const latest = collectFolderPaths(folder);
  checkStructure(latest.files.map((file) => file.path).sort(), latest.folders.sort());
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
