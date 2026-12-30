import { TFolder } from "obsidian";
import { readFolderSnapshot, type FolderSnapshot } from "./folder-snapshot";

import { snapshotLimitError, type StagingContext } from "./staging-context";

export async function createFolder(
  context: StagingContext,
  path: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (context.staged.isUnderDeletedFolder(path)) {
    return { ok: false, error: `Parent folder is staged for deletion: ${path}` };
  }

  if (context.staged.createdFolders.has(path)) {
    return { ok: false, error: `Folder already exists: ${path}` };
  }

  const staged = context.staged.files.get(path);

  if (staged && staged.working !== null) {
    return { ok: false, error: `File already exists: ${path}` };
  }

  if (context.app.vault.getAbstractFileByPath(path)) {
    return { ok: false, error: `File or folder already exists: ${path}` };
  }

  if (context.staged.extraChanges.some((change) => change.path === path)) {
    return {
      ok: false,
      error: `Path is reserved by a staged operation: ${path}`,
    };
  }

  const parentConflict = context.staged.getParentFileConflict(path);

  if (parentConflict) {
    return { ok: false, error: parentConflict };
  }

  context.staged.createdFolders.add(path);
  return { ok: true };
}

export async function deleteFolder(
  context: StagingContext,
  path: string,
  recursive: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (context.staged.isUnderDeletedFolder(path) || context.staged.deletedFolders.has(path)) {
    return { ok: false, error: `Folder is already staged for deletion: ${path}` };
  }

  if (context.staged.hasStagedChangesUnder(path)) {
    return {
      ok: false,
      error: `Folder has staged changes: ${path}. Resolve them in a separate turn.`,
    };
  }

  const folder = context.app.vault.getAbstractFileByPath(path);

  if (!(folder instanceof TFolder)) {
    return { ok: false, error: `Folder not found: ${path}` };
  }

  if (!recursive && folder.children.length > 0) {
    return {
      ok: false,
      error: `Folder is not empty: ${path}. Set recursive to true to delete its contents.`,
    };
  }

  const result = await snapshotFolder(context, folder);
  if (!result.ok) return result;

  context.staged.deletedFolders.set(path, result.snapshot);
  return { ok: true };
}

export async function snapshotFolder(context: StagingContext, folder: TFolder): Promise<
  { ok: true; snapshot: FolderSnapshot } | { ok: false; error: string }
> {
  try {
    const snapshot = await readFolderSnapshot(
      context.app.vault,
      folder,
      context.maxSnapshotBytes,
    );
    return snapshot
      ? { ok: true, snapshot }
      : { ok: false, error: snapshotLimitError(context, folder.path) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
