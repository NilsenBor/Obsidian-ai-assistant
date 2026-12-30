import { isProtectedPath } from "./paths";
import type { StagingContext } from "./staging-context";
import { moveFile, moveFolder, duplicateFile, duplicateFolder } from "./staging-transfers";
import { createFolder, deleteFolder } from "./staging-folder-writes";
import { applyEdit, createFile, deleteFile } from "./staging-file-writes";
import { read, describe, readBinary } from "./staging-file-reads";
import { StagedChanges } from "./staged-changes";
import { type App } from "obsidian";
import type { FileChange } from "../types";

const DEFAULT_MAX_SNAPSHOT_BYTES = 512 * 1024;

export class FileEditStaging {
  private readonly context: StagingContext;

  constructor(app: App, maxSnapshotBytes = DEFAULT_MAX_SNAPSHOT_BYTES) {
    this.context = { app, staged: new StagedChanges(app.vault), maxSnapshotBytes };
  }

  isProtected(path: string, includeAncestors = false): boolean {
    return isProtectedPath(path, this.context.app.vault.configDir, includeAncestors);
  }

  read(path: string): Promise<{ exists: boolean; content: string }> {
    return read(this.context, path);
  }

  describe(
    path: string,
  ): Promise<{
    exists: boolean;
    size: number;
    extension: string;
    mtime: number;
  }> {
    return describe(this.context, path);
  }

  readBinary(
    path: string,
  ): Promise<{ exists: boolean; content: string }> {
    return readBinary(this.context, path);
  }
  applyEdit(
    path: string,
    oldString: string,
    newString: string,
    replaceAll: boolean,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return applyEdit(this.context, path, oldString, newString, replaceAll);
  }

  createFile(
    path: string,
    content: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return createFile(this.context, path, content);
  }

  deleteFile(
    path: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return deleteFile(this.context, path);
  }
  createFolder(
    path: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return createFolder(this.context, path);
  }

  deleteFolder(
    path: string,
    recursive: boolean,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return deleteFolder(this.context, path, recursive);
  }
  moveFile(
    fromPath: string,
    toPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return moveFile(this.context, fromPath, toPath);
  }

  moveFolder(
    fromPath: string,
    toPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return moveFolder(this.context, fromPath, toPath);
  }

  duplicateFile(
    fromPath: string,
    toPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return duplicateFile(this.context, fromPath, toPath);
  }

  duplicateFolder(
    fromPath: string,
    toPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return duplicateFolder(this.context, fromPath, toPath);
  }
  getChanges(): FileChange[] {
    return this.context.staged.getChanges();
  }

}
