import { TFile, TFolder, type App } from "obsidian";
import type { FileChange } from "../types";
import {
  createBinaryChange,
  createFileChange,
  createFolderChange,
  createMoveChange,
} from "./diff";
import { arrayBufferToBase64 } from "../utils/binary";
import { readFolderSnapshot, type FolderSnapshot } from "./folder-snapshot";
import { getParentPath, isBinaryPath } from "./paths";

const DEFAULT_MAX_SNAPSHOT_BYTES = 512 * 1024;

interface StagedFile {
  original: string | null;
  working: string | null;
  binary?: boolean;
}

export class FileEditStaging {
  private readonly app: App;
  private readonly maxSnapshotBytes: number;
  private readonly files = new Map<string, StagedFile>();
  private readonly createdFolders = new Set<string>();
  private readonly deletedFolders = new Map<string, FolderSnapshot>();
  private readonly extraChanges: FileChange[] = [];

  constructor(app: App, maxSnapshotBytes = DEFAULT_MAX_SNAPSHOT_BYTES) {
    this.app = app;
    this.maxSnapshotBytes = maxSnapshotBytes;
  }

  async read(path: string): Promise<{ exists: boolean; content: string }> {
    if (this.isUnderDeletedFolder(path)) {
      return { exists: false, content: "" };
    }

    const staged = this.files.get(path);

    if (staged) {
      return staged.working === null
        ? { exists: false, content: "" }
        : { exists: true, content: staged.working };
    }

    const file = this.app.vault.getAbstractFileByPath(path);

    if (!(file instanceof TFile)) {
      return { exists: false, content: "" };
    }

    const content = await this.app.vault.read(file);

    this.files.set(path, {
      original: content,
      working: content,
    });

    return { exists: true, content };
  }

  async describe(
    path: string,
  ): Promise<{
    exists: boolean;
    size: number;
    extension: string;
    mtime: number;
  }> {
    if (this.isUnderDeletedFolder(path)) {
      return { exists: false, size: 0, extension: "", mtime: 0 };
    }

    const staged = this.files.get(path);

    if (staged) {
      if (staged.working === null) {
        return { exists: false, size: 0, extension: "", mtime: 0 };
      }

      return {
        exists: true,
        size: new TextEncoder().encode(staged.working).byteLength,
        extension: getExtension(path),
        mtime: 0,
      };
    }

    const file = this.app.vault.getAbstractFileByPath(path);

    if (!(file instanceof TFile)) {
      return { exists: false, size: 0, extension: "", mtime: 0 };
    }

    return {
      exists: true,
      size: file.stat?.size ?? 0,
      extension: file.extension || getExtension(path),
      mtime: file.stat?.mtime ?? 0,
    };
  }

  async readBinary(
    path: string,
  ): Promise<{ exists: boolean; content: string }> {
    if (this.isUnderDeletedFolder(path)) {
      return { exists: false, content: "" };
    }

    const staged = this.files.get(path);

    if (staged) {
      if (staged.working === null) {
        return { exists: false, content: "" };
      }

      if (staged.binary) {
        return { exists: true, content: staged.working };
      }
    }

    const file = this.app.vault.getAbstractFileByPath(path);

    if (!(file instanceof TFile)) {
      return { exists: false, content: "" };
    }

    const buffer = await this.app.vault.readBinary(file);
    return { exists: true, content: arrayBufferToBase64(buffer) };
  }

  async applyEdit(
    path: string,
    oldString: string,
    newString: string,
    replaceAll: boolean,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const result = await this.read(path);

    if (!result.exists) {
      return {
        ok: false,
        error: `File not found: ${path}. New files are not supported by edit_file.`,
      };
    }

    if (!oldString) {
      return { ok: false, error: "old_string must not be empty." };
    }

    const staged = this.files.get(path);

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
      this.textBytes(nextWorking) +
      (staged.original !== null ? this.textBytes(staged.original) : 0);

    if (snapshotBytes > this.maxSnapshotBytes) {
      return {
        ok: false,
        error: this.snapshotLimitError(path),
      };
    }

    staged.working = nextWorking;

    return { ok: true };
  }

  async createFile(
    path: string,
    content: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.isUnderDeletedFolder(path)) {
      return { ok: false, error: `Parent folder is staged for deletion: ${path}` };
    }

    if (this.createdFolders.has(path)) {
      return { ok: false, error: `Path is staged as a folder: ${path}` };
    }

    const staged = this.files.get(path);

    if (staged) {
      if (staged.working !== null) {
        return { ok: false, error: `File already exists: ${path}` };
      }

      return { ok: false, error: `File is staged for deletion: ${path}` };
    }

    if (this.app.vault.getAbstractFileByPath(path)) {
      return { ok: false, error: `File or folder already exists: ${path}` };
    }

    if (this.extraChanges.some((change) => change.path === path)) {
      return {
        ok: false,
        error: `Path is reserved by a staged operation: ${path}`,
      };
    }

    const parentConflict = this.getParentFileConflict(path);

    if (parentConflict) {
      return { ok: false, error: parentConflict };
    }

    const stagedDescendant = this.getStagedDescendant(path);

    if (stagedDescendant) {
      return {
        ok: false,
        error: `Path conflicts with a staged item: ${stagedDescendant}`,
      };
    }

    if (this.textBytes(content) > this.maxSnapshotBytes) {
      return {
        ok: false,
        error: this.snapshotLimitError(path),
      };
    }

    this.files.set(path, {
      original: null,
      working: content,
    });

    return { ok: true };
  }

  async createFolder(
    path: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.isUnderDeletedFolder(path)) {
      return { ok: false, error: `Parent folder is staged for deletion: ${path}` };
    }

    if (this.createdFolders.has(path)) {
      return { ok: false, error: `Folder already exists: ${path}` };
    }

    const staged = this.files.get(path);

    if (staged && staged.working !== null) {
      return { ok: false, error: `File already exists: ${path}` };
    }

    if (this.app.vault.getAbstractFileByPath(path)) {
      return { ok: false, error: `File or folder already exists: ${path}` };
    }

    if (this.extraChanges.some((change) => change.path === path)) {
      return {
        ok: false,
        error: `Path is reserved by a staged operation: ${path}`,
      };
    }

    const parentConflict = this.getParentFileConflict(path);

    if (parentConflict) {
      return { ok: false, error: parentConflict };
    }

    this.createdFolders.add(path);
    return { ok: true };
  }

  async deleteFile(
    path: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.isUnderDeletedFolder(path)) {
      return {
        ok: false,
        error: `File is inside a folder staged for deletion: ${path}`,
      };
    }

    const staged = this.files.get(path);

    if (staged) {
      if (staged.working === null) {
        return { ok: false, error: `File is already staged for deletion: ${path}` };
      }

      if (staged.original === null) {
        this.files.delete(path);
        return { ok: true };
      }

      const snapshotBytes = staged.binary
        ? this.base64Bytes(staged.original)
        : this.textBytes(staged.original);

      if (snapshotBytes > this.maxSnapshotBytes) {
        return {
          ok: false,
          error: this.snapshotLimitError(path),
        };
      }

      staged.working = null;
      return { ok: true };
    }

    const file = this.app.vault.getAbstractFileByPath(path);

    if (!(file instanceof TFile)) {
      return { ok: false, error: `File not found: ${path}` };
    }

    if ((file.stat?.size ?? 0) > this.maxSnapshotBytes) {
      return {
        ok: false,
        error: this.snapshotLimitError(path),
      };
    }

    if (isBinaryPath(path)) {
      const content = arrayBufferToBase64(
        await this.app.vault.readBinary(file),
      );

      if (this.base64Bytes(content) > this.maxSnapshotBytes) {
        return {
          ok: false,
          error: this.snapshotLimitError(path),
        };
      }

      this.files.set(path, {
        original: content,
        working: null,
        binary: true,
      });

      return { ok: true };
    }

    const content = await this.app.vault.read(file);

    if (this.textBytes(content) > this.maxSnapshotBytes) {
      return {
        ok: false,
        error: this.snapshotLimitError(path),
      };
    }

    this.files.set(path, {
      original: content,
      working: null,
    });

    return { ok: true };
  }

  async deleteFolder(
    path: string,
    recursive: boolean,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.isUnderDeletedFolder(path) || this.deletedFolders.has(path)) {
      return { ok: false, error: `Folder is already staged for deletion: ${path}` };
    }

    if (this.hasStagedChangesUnder(path)) {
      return {
        ok: false,
        error: `Folder has staged changes: ${path}. Resolve them in a separate turn.`,
      };
    }

    const folder = this.app.vault.getAbstractFileByPath(path);

    if (!(folder instanceof TFolder)) {
      return { ok: false, error: `Folder not found: ${path}` };
    }

    if (!recursive && folder.children.length > 0) {
      return {
        ok: false,
        error: `Folder is not empty: ${path}. Set recursive to true to delete its contents.`,
      };
    }

    const result = await this.snapshotFolder(folder);
    if (!result.ok) return result;

    this.deletedFolders.set(path, result.snapshot);
    return { ok: true };
  }

  async moveFile(
    fromPath: string,
    toPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return this.movePath(fromPath, toPath, "move-file");
  }

  async moveFolder(
    fromPath: string,
    toPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    return this.movePath(fromPath, toPath, "move-folder");
  }

  async duplicateFile(
    fromPath: string,
    toPath: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (fromPath === toPath) {
      return { ok: false, error: "The source and destination are the same." };
    }

    const source = isBinaryPath(fromPath)
      ? await this.readBinary(fromPath)
      : await this.read(fromPath);

    if (!source.exists) {
      return { ok: false, error: `File not found: ${fromPath}` };
    }

    const sourceBytes = isBinaryPath(fromPath)
      ? this.base64Bytes(source.content)
      : this.textBytes(source.content);

    if (sourceBytes > this.maxSnapshotBytes) {
      return {
        ok: false,
        error: this.snapshotLimitError(fromPath),
      };
    }

    const unavailable = this.getDestinationConflict(toPath);

    if (unavailable) {
      return { ok: false, error: unavailable };
    }

    this.extraChanges.push(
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

  async duplicateFolder(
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

    const source = this.app.vault.getAbstractFileByPath(fromPath);

    if (!(source instanceof TFolder)) {
      return { ok: false, error: `Folder not found: ${fromPath}` };
    }

    if (this.isUnderDeletedFolder(fromPath)) {
      return {
        ok: false,
        error: `Source folder is staged for deletion: ${fromPath}`,
      };
    }

    if (this.hasStagedChangesUnder(fromPath)) {
      return {
        ok: false,
        error: `Source folder has staged changes: ${fromPath}`,
      };
    }

    const unavailable = this.getDestinationConflict(toPath);

    if (unavailable) {
      return { ok: false, error: unavailable };
    }

    const result = await this.snapshotFolder(source);
    if (!result.ok) return result;

    const files = result.snapshot.files.map((file) => ({
      path: toPath + file.path.slice(fromPath.length),
      content: file.content,
      binary: file.binary,
    }));
    const folders = result.snapshot.folders.map(
      (folder) => toPath + folder.slice(fromPath.length),
    );

    this.extraChanges.push(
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

  private async movePath(
    fromPath: string,
    toPath: string,
    kind: "move-file" | "move-folder",
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (fromPath === toPath) {
      return { ok: false, error: "The source and destination are the same." };
    }

    const source = this.app.vault.getAbstractFileByPath(fromPath);

    if (kind === "move-file") {
      if (!(source instanceof TFile)) {
        return { ok: false, error: `File not found: ${fromPath}` };
      }

      if (this.isUnderDeletedFolder(fromPath)) {
        return {
          ok: false,
          error: `File is inside a folder staged for deletion: ${fromPath}`,
        };
      }

      const staged = this.files.get(fromPath);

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

      if (this.isUnderDeletedFolder(fromPath)) {
        return {
          ok: false,
          error: `Folder is staged for deletion: ${fromPath}`,
        };
      }

      if (this.hasStagedChangesUnder(fromPath)) {
        return {
          ok: false,
          error: `Folder has staged changes: ${fromPath}`,
        };
      }
    }

    const unavailable = this.getDestinationConflict(toPath);

    if (unavailable) {
      return { ok: false, error: unavailable };
    }

    this.extraChanges.push(createMoveChange(toPath, fromPath, kind));
    return { ok: true };
  }

  private getDestinationConflict(path: string): string | null {
    if (this.isPathReserved(path)) {
      return `Destination already exists: ${path}`;
    }

    return this.getParentFileConflict(path);
  }

  private isPathReserved(path: string): boolean {
    if (this.isUnderDeletedFolder(path) || this.deletedFolders.has(path)) {
      return true;
    }

    if (this.app.vault.getAbstractFileByPath(path)) {
      return true;
    }

    if (this.createdFolders.has(path) || this.files.has(path)) {
      return true;
    }

    return this.extraChanges.some((change) => change.path === path);
  }

  getChanges(): FileChange[] {
    const changes: FileChange[] = [];

    for (const [path, staged] of this.files) {
      if (staged.binary) {
        if (staged.original !== null && staged.working === null) {
          changes.push(
            createBinaryChange(path, staged.original, "", "delete"),
          );
        }

        continue;
      }

      if (staged.original === null && staged.working !== null) {
        changes.push(createFileChange(path, "", staged.working, "create"));
      } else if (staged.original !== null && staged.working === null) {
        changes.push(createFileChange(path, staged.original, "", "delete"));
      } else if (
        staged.original !== null &&
        staged.working !== null &&
        staged.original !== staged.working
      ) {
        changes.push(createFileChange(path, staged.original, staged.working));
      }
    }

    for (const path of this.createdFolders) {
      changes.push(createFolderChange(path, "create-folder"));
    }

    for (const [path, snapshot] of this.deletedFolders) {
      changes.push(
        createFolderChange(
          path,
          "delete-folder",
          snapshot.files,
          snapshot.folders,
        ),
      );
    }

    changes.push(...this.extraChanges);

    return changes.sort((left, right) => left.path.localeCompare(right.path));
  }

  private getParentFileConflict(path: string): string | null {
    const parent = getParentPath(path);

    if (!parent) {
      return null;
    }

    const stagedParent = this.files.get(parent);

    if (stagedParent && stagedParent.working !== null) {
      return `Parent path is a file: ${parent}`;
    }

    const vaultParent = this.app.vault.getAbstractFileByPath(parent);

    if (vaultParent instanceof TFile) {
      return `Parent path is a file: ${parent}`;
    }

    const extraParent = this.extraChanges.find(
      (change) =>
        change.path === parent &&
        (change.kind === "move-file" || change.kind === "duplicate-file"),
    );

    if (extraParent) {
      return `Parent path is a file: ${parent}`;
    }

    return null;
  }

  private getStagedDescendant(path: string): string | null {
    const prefix = `${path}/`;

    for (const [filePath, staged] of this.files) {
      if (filePath.startsWith(prefix) && staged.working !== null) {
        return filePath;
      }
    }

    for (const folder of this.createdFolders) {
      if (folder.startsWith(prefix)) {
        return folder;
      }
    }

    return null;
  }

  private isUnderDeletedFolder(path: string): boolean {
    for (const folder of this.deletedFolders.keys()) {
      if (path === folder || path.startsWith(`${folder}/`)) {
        return true;
      }
    }

    return false;
  }

  private hasStagedChangesUnder(path: string): boolean {
    const prefix = `${path}/`;

    for (const [filePath, staged] of this.files) {
      if (
        filePath.startsWith(prefix) &&
        (staged.original === null ||
          staged.working === null ||
          staged.original !== staged.working)
      ) {
        return true;
      }
    }

    for (const folder of this.createdFolders) {
      if (folder.startsWith(prefix)) {
        return true;
      }
    }

    for (const folder of this.deletedFolders.keys()) {
      if (folder.startsWith(prefix)) {
        return true;
      }
    }

    return false;
  }

  private textBytes(value: string): number {
    return new TextEncoder().encode(value).byteLength;
  }

  private base64Bytes(value: string): number {
    const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
    return Math.floor((value.length * 3) / 4) - padding;
  }

  private async snapshotFolder(folder: TFolder): Promise<
    { ok: true; snapshot: FolderSnapshot } | { ok: false; error: string }
  > {
    try {
      const snapshot = await readFolderSnapshot(
        this.app.vault,
        folder,
        this.maxSnapshotBytes,
      );
      return snapshot
        ? { ok: true, snapshot }
        : { ok: false, error: this.snapshotLimitError(folder.path) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private snapshotLimitError(path: string): string {
    const limitKb = Math.max(1, Math.round(this.maxSnapshotBytes / 1024));
    return `Snapshot for ${path} exceeds the limit of ${limitKb} KB. Increase the snapshot limit in AI Assistant settings or use Obsidian for this operation.`;
  }
}

function getExtension(path: string): string {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}
