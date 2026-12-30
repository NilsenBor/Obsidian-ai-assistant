import { TFile } from "obsidian";
import { arrayBufferToBase64 } from "../utils/binary";
import { isBinaryPath } from "./paths";

import { textBytes, base64Bytes, snapshotLimitError, type StagingContext } from "./staging-context";
import { read } from "./staging-file-reads";

export async function applyEdit(
  context: StagingContext,
  path: string,
  oldString: string,
  newString: string,
  replaceAll: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await read(context, path);

  if (!result.exists) {
    return {
      ok: false,
      error: `File not found: ${path}. New files are not supported by edit_file.`,
    };
  }

  if (!oldString) {
    return { ok: false, error: "old_string must not be empty." };
  }

  const staged = context.staged.files.get(path);

  if (!staged || staged.working === null) {
    return { ok: false, error: `Could not load file: ${path}` };
  }

  const count = staged.working.split(oldString).length - 1;

  if (count === 0) {
    return {
      ok: false,
      error: `old_string was not found in ${path}. Read the file again and copy the exact text.`,
    };
  }

  if (count > 1 && !replaceAll) {
    return {
      ok: false,
      error: `old_string appears ${count} times in ${path}. Provide more context or set replace_all to true.`,
    };
  }

  const nextWorking = replaceAll
    ? staged.working.split(oldString).join(newString)
    : staged.working.replace(oldString, () => newString);
  const snapshotBytes =
    textBytes(nextWorking) +
    (staged.original !== null ? textBytes(staged.original) : 0);

  if (snapshotBytes > context.maxSnapshotBytes) {
    return {
      ok: false,
      error: snapshotLimitError(context, path),
    };
  }

  staged.working = nextWorking;

  return { ok: true };
}

export async function createFile(
  context: StagingContext,
  path: string,
  content: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (context.staged.isUnderDeletedFolder(path)) {
    return { ok: false, error: `Parent folder is staged for deletion: ${path}` };
  }

  if (context.staged.createdFolders.has(path)) {
    return { ok: false, error: `Path is staged as a folder: ${path}` };
  }

  const staged = context.staged.files.get(path);

  if (staged) {
    if (staged.working !== null) {
      return { ok: false, error: `File already exists: ${path}` };
    }

    return { ok: false, error: `File is staged for deletion: ${path}` };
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

  const stagedDescendant = context.staged.getStagedDescendant(path);

  if (stagedDescendant) {
    return {
      ok: false,
      error: `Path conflicts with a staged item: ${stagedDescendant}`,
    };
  }

  if (textBytes(content) > context.maxSnapshotBytes) {
    return {
      ok: false,
      error: snapshotLimitError(context, path),
    };
  }

  context.staged.files.set(path, {
    original: null,
    working: content,
  });

  return { ok: true };
}

export async function deleteFile(
  context: StagingContext,
  path: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (context.staged.isUnderDeletedFolder(path)) {
    return {
      ok: false,
      error: `File is inside a folder staged for deletion: ${path}`,
    };
  }

  const staged = context.staged.files.get(path);

  if (staged) {
    if (staged.working === null) {
      return { ok: false, error: `File is already staged for deletion: ${path}` };
    }

    if (staged.original === null) {
      context.staged.files.delete(path);
      return { ok: true };
    }

    const snapshotBytes = staged.binary
      ? base64Bytes(staged.original)
      : textBytes(staged.original);

    if (snapshotBytes > context.maxSnapshotBytes) {
      return {
        ok: false,
        error: snapshotLimitError(context, path),
      };
    }

    staged.working = null;
    return { ok: true };
  }

  const file = context.app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) {
    return { ok: false, error: `File not found: ${path}` };
  }

  if ((file.stat?.size ?? 0) > context.maxSnapshotBytes) {
    return {
      ok: false,
      error: snapshotLimitError(context, path),
    };
  }

  if (isBinaryPath(path)) {
    const content = arrayBufferToBase64(
      await context.app.vault.readBinary(file),
    );

    if (base64Bytes(content) > context.maxSnapshotBytes) {
      return {
        ok: false,
        error: snapshotLimitError(context, path),
      };
    }

    context.staged.files.set(path, {
      original: content,
      working: null,
      binary: true,
    });

    return { ok: true };
  }

  const content = await context.app.vault.read(file);

  if (textBytes(content) > context.maxSnapshotBytes) {
    return {
      ok: false,
      error: snapshotLimitError(context, path),
    };
  }

  context.staged.files.set(path, {
    original: content,
    working: null,
  });

  return { ok: true };
}
