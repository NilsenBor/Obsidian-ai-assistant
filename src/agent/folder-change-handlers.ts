import { TFile, TFolder, type App } from "obsidian";
import type { FileChange, FileSnapshot } from "../types";
import { arrayBufferToBase64, base64ToArrayBuffer } from "../utils/binary";
import { ensureParentFolders } from "./vault-folders";

export async function applyCreateFolder(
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

export async function applyDeleteFolder(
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

export async function applyDuplicateFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`File or folder already exists: ${change.path}`);
  }

  await writeFolderSnapshot(app, change);
  return `Duplicated folder ${change.path}`;
}

export async function undoCreateFolder(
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

export async function undoDeleteFolder(
  app: App,
  change: FileChange,
): Promise<string> {
  if (app.vault.getAbstractFileByPath(change.path)) {
    throw new Error(`Folder already exists: ${change.path}`);
  }

  await writeFolderSnapshot(app, change);
  return `Restored folder ${change.path}`;
}

export async function undoDuplicateFolder(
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
