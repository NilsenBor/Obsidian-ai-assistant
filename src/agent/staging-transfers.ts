import { TFile, TFolder } from "obsidian";
import {
  createBinaryChange,
  createFileChange,
  createFolderChange,
  createMoveChange,
} from "./diff";
import { isBinaryPath } from "./paths";

import { textBytes, base64Bytes, snapshotLimitError, type StagingContext } from "./staging-context";
import { read, readBinary } from "./staging-file-reads";
import { snapshotFolder } from "./staging-folder-writes";

export async function moveFile(
  context: StagingContext,
  fromPath: string,
  toPath: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return movePath(context, fromPath, toPath, "move-file");
}

export async function moveFolder(
  context: StagingContext,
  fromPath: string,
  toPath: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return movePath(context, fromPath, toPath, "move-folder");
}

export async function duplicateFile(
  context: StagingContext,
  fromPath: string,
  toPath: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (fromPath === toPath) {
    return { ok: false, error: "The source and destination are the same." };
  }

  const source = isBinaryPath(fromPath)
    ? await readBinary(context, fromPath)
    : await read(context, fromPath);

  if (!source.exists) {
    return { ok: false, error: `File not found: ${fromPath}` };
  }

  const sourceBytes = isBinaryPath(fromPath)
    ? base64Bytes(source.content)
    : textBytes(source.content);

  if (sourceBytes > context.maxSnapshotBytes) {
    return {
      ok: false,
      error: snapshotLimitError(context, fromPath),
    };
  }

  const unavailable = context.staged.getDestinationConflict(toPath);

  if (unavailable) {
    return { ok: false, error: unavailable };
  }

  context.staged.extraChanges.push(
    isBinaryPath(fromPath)
      ? createBinaryChange(
          toPath,
          "",
          source.content,
          "duplicate-file",
          fromPath,
        )
      : createFileChange(
          toPath,
          "",
          source.content,
          "duplicate-file",
          fromPath,
        ),
  );

  return { ok: true };
}

export async function duplicateFolder(
  context: StagingContext,
  fromPath: string,
  toPath: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (fromPath === toPath) {
    return { ok: false, error: "The source and destination are the same." };
  }

  if (toPath.startsWith(`${fromPath}/`)) {
    return {
      ok: false,
      error: "A folder cannot be duplicated into itself.",
    };
  }

  const source = context.app.vault.getAbstractFileByPath(fromPath);

  if (!(source instanceof TFolder)) {
    return { ok: false, error: `Folder not found: ${fromPath}` };
  }

  if (context.staged.isUnderDeletedFolder(fromPath)) {
    return {
      ok: false,
      error: `Source folder is staged for deletion: ${fromPath}`,
    };
  }

  if (context.staged.hasStagedChangesUnder(fromPath)) {
    return {
      ok: false,
      error: `Source folder has staged changes: ${fromPath}`,
    };
  }

  const unavailable = context.staged.getDestinationConflict(toPath);

  if (unavailable) {
    return { ok: false, error: unavailable };
  }

  const result = await snapshotFolder(context, source);
  if (!result.ok) return result;

  const files = result.snapshot.files.map((file) => ({
    path: toPath + file.path.slice(fromPath.length),
    content: file.content,
    binary: file.binary,
  }));
  const folders = result.snapshot.folders.map(
    (folder) => toPath + folder.slice(fromPath.length),
  );

  context.staged.extraChanges.push(
    createFolderChange(
      toPath,
      "duplicate-folder",
      files,
      folders,
      fromPath,
    ),
  );

  return { ok: true };
}

async function movePath(
  context: StagingContext,
  fromPath: string,
  toPath: string,
  kind: "move-file" | "move-folder",
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (fromPath === toPath) {
    return { ok: false, error: "The source and destination are the same." };
  }

  const source = context.app.vault.getAbstractFileByPath(fromPath);

  if (kind === "move-file") {
    if (!(source instanceof TFile)) {
      return { ok: false, error: `File not found: ${fromPath}` };
    }

    if (context.staged.isUnderDeletedFolder(fromPath)) {
      return {
        ok: false,
        error: `File is inside a folder staged for deletion: ${fromPath}`,
      };
    }

    const staged = context.staged.files.get(fromPath);

    if (
      staged &&
      (staged.original === null ||
        staged.working === null ||
        staged.original !== staged.working)
    ) {
      return {
        ok: false,
        error: `File has staged changes: ${fromPath}`,
      };
    }
  } else {
    if (!(source instanceof TFolder)) {
      return { ok: false, error: `Folder not found: ${fromPath}` };
    }

    if (source.path === "/") {
      return { ok: false, error: "The vault root cannot be moved." };
    }

    if (toPath.startsWith(`${fromPath}/`)) {
      return {
        ok: false,
        error: "A folder cannot be moved into itself.",
      };
    }

    if (context.staged.isUnderDeletedFolder(fromPath)) {
      return {
        ok: false,
        error: `Folder is staged for deletion: ${fromPath}`,
      };
    }

    if (context.staged.hasStagedChangesUnder(fromPath)) {
      return {
        ok: false,
        error: `Folder has staged changes: ${fromPath}`,
      };
    }
  }

  const unavailable = context.staged.getDestinationConflict(toPath);

  if (unavailable) {
    return { ok: false, error: unavailable };
  }

  context.staged.extraChanges.push(createMoveChange(toPath, fromPath, kind));
  return { ok: true };
}
