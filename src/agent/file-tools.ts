import { TFile, TFolder, type App } from "obsidian";
import type { FileChange, ToolCall, ToolDefinition } from "../types";
import {
  createBinaryChange,
  createFileChange,
  createFolderChange,
  createMoveChange,
} from "./diff";
import { arrayBufferToBase64 } from "../utils/binary";
import {
  getFilePath,
  getParentPath,
  isBinaryPath,
  isProtectedPath,
} from "./paths";
import type {
  VaultIndex,
  VaultListResponse,
  VaultSearchResponse,
} from "./vault-index";

const DEFAULT_READ_LINES = 200;
const MAX_READ_LINES = 1000;
const DEFAULT_MAX_SNAPSHOT_BYTES = 512 * 1024;

export const FILE_TOOLS: ToolDefinition[] = [
  {
    name: "read_file",
    description:
      "Read a file from the Obsidian vault. Paths are relative to the vault root. Text files return content, at most 200 lines by default; use start_line and max_lines to page through large files. Binary files return metadata such as type, size and modification time instead of content.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path to the file.",
        },
        start_line: {
          type: "integer",
          description: "1-based first line to return. Defaults to 1.",
        },
        max_lines: {
          type: "integer",
          description:
            "Maximum number of lines to return. Defaults to 200, maximum 1000.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "search_vault",
    description:
      "Search the vault's file paths and text content. Returns a few relevant paths with short snippets. Use this to locate files before reading them; do not try to read the whole vault.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Words or phrase to search for.",
        },
        limit: {
          type: "integer",
          description:
            "Maximum number of results. Defaults to 8, maximum 20.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "list_files",
    description:
      "List files and folders in a vault folder. Omit path to list the vault root. Use this to navigate before reading files.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Vault-relative folder path. Omit to list the vault root.",
        },
        limit: {
          type: "integer",
          description:
            "Maximum number of entries. Defaults to 100, maximum 500.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "edit_file",
    description:
      "Propose a replacement in an existing text file. Provide the exact old text and its replacement. The change is staged and will only be written after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path to the file.",
        },
        old_string: {
          type: "string",
          description: "Exact text to replace.",
        },
        new_string: {
          type: "string",
          description:
            "Replacement text. Use an empty string to delete the old text.",
        },
        replace_all: {
          type: "boolean",
          description:
            "Replace every occurrence of old_string. Defaults to false.",
        },
      },
      required: ["path", "old_string", "new_string"],
      additionalProperties: false,
    },
  },
  {
    name: "create_file",
    description:
      "Propose creating a new text file in the vault. Parent folders are created automatically. The change is staged and will only be written after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path for the new file.",
        },
        content: {
          type: "string",
          description: "Initial file content.",
        },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "create_folder",
    description:
      "Propose creating a new folder in the vault. Parent folders are created automatically. The change is staged and will only be applied after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path for the new folder.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_file",
    description:
      "Propose deleting an existing file from the vault. The file is moved to trash only after the user accepts the change.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path to the file.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_folder",
    description:
      "Propose deleting a folder. Set recursive to true to delete the folder with its contents. Deletion is staged and only happens after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path to the folder.",
        },
        recursive: {
          type: "boolean",
          description:
            "Delete the folder with its contents. Defaults to false.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "move_file",
    description:
      "Propose moving or renaming a file. Use a new path in the same folder to rename it, or a path in another folder to move it. Parent folders at the destination are created automatically. The change is staged and only applied after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Current vault-relative path to the file.",
        },
        new_path: {
          type: "string",
          description: "New vault-relative path for the file.",
        },
      },
      required: ["path", "new_path"],
      additionalProperties: false,
    },
  },
  {
    name: "move_folder",
    description:
      "Propose moving or renaming a folder. Use a new path in the same parent to rename it, or a path elsewhere to move it. A folder cannot be moved into itself. The change is staged and only applied after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Current vault-relative path to the folder.",
        },
        new_path: {
          type: "string",
          description: "New vault-relative path for the folder.",
        },
      },
      required: ["path", "new_path"],
      additionalProperties: false,
    },
  },
  {
    name: "duplicate_file",
    description:
      "Propose creating a copy of a file at a new path. The copy is staged and only created after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path to the source file.",
        },
        new_path: {
          type: "string",
          description: "Vault-relative path for the copy.",
        },
      },
      required: ["path", "new_path"],
      additionalProperties: false,
    },
  },
  {
    name: "duplicate_folder",
    description:
      "Propose creating a recursive copy of a folder with its files at a new path. The copy is staged and only created after the user accepts it.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Vault-relative path to the source folder.",
        },
        new_path: {
          type: "string",
          description: "Vault-relative path for the copied folder.",
        },
      },
      required: ["path", "new_path"],
      additionalProperties: false,
    },
  },
];

interface StagedFile {
  original: string | null;
  working: string | null;
  binary?: boolean;
}

interface DeletedFolderSnapshot {
  files: { path: string; content: string; binary?: boolean }[];
  folders: string[];
}

export class FileEditStaging {
  private app: App;
  private maxSnapshotBytes: number;
  private files = new Map<string, StagedFile>();
  private createdFolders = new Set<string>();
  private deletedFolders = new Map<string, DeletedFolderSnapshot>();
  private extraChanges: FileChange[] = [];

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

    const files: { path: string; content: string; binary?: boolean }[] = [];
    const folders: string[] = [];

    try {
      await this.collectFolder(folder, files, folders);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    if (this.folderSnapshotBytes(files) > this.maxSnapshotBytes) {
      return {
        ok: false,
        error: this.snapshotLimitError(path),
      };
    }

    this.deletedFolders.set(path, { files, folders });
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

    const sourceFiles: { path: string; content: string; binary?: boolean }[] = [];
    const sourceFolders: string[] = [];

    try {
      await this.collectFolder(source, sourceFiles, sourceFolders);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    if (this.folderSnapshotBytes(sourceFiles) > this.maxSnapshotBytes) {
      return {
        ok: false,
        error: this.snapshotLimitError(fromPath),
      };
    }

    const files = sourceFiles.map((file) => ({
      path: toPath + file.path.slice(fromPath.length),
      content: file.content,
      binary: file.binary,
    }));
    const folders = sourceFolders.map(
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
    return Math.ceil((value.length * 3) / 4);
  }

  private folderSnapshotBytes(
    files: { path: string; content: string; binary?: boolean }[],
  ): number {
    return files.reduce(
      (total, file) =>
        total +
        (file.binary
          ? this.base64Bytes(file.content)
          : this.textBytes(file.content)),
      0,
    );
  }

  private snapshotLimitError(path: string): string {
    const limitKb = Math.max(1, Math.round(this.maxSnapshotBytes / 1024));
    return `Snapshot for ${path} exceeds the limit of ${limitKb} KB. Increase the snapshot limit in AI Assistant settings or use Obsidian for this operation.`;
  }

  private async collectFolder(
    folder: TFolder,
    files: { path: string; content: string; binary?: boolean }[],
    folders: string[],
  ): Promise<void> {
    folders.push(folder.path);

    for (const child of folder.children) {
      if (child instanceof TFolder) {
        await this.collectFolder(child, files, folders);
        continue;
      }

      if (!(child instanceof TFile)) {
        continue;
      }

      if (isBinaryPath(child.path)) {
        files.push({
          path: child.path,
          content: arrayBufferToBase64(
            await this.app.vault.readBinary(child),
          ),
          binary: true,
        });
        continue;
      }

      files.push({
        path: child.path,
        content: await this.app.vault.read(child),
      });
    }
  }
}

export async function executeFileTool(
  call: ToolCall,
  staging: FileEditStaging,
  vaultIndex?: VaultIndex,
): Promise<string> {
  let args: Record<string, unknown>;

  try {
    const parsed = JSON.parse(call.arguments || "{}");

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "Error: tool arguments must be a JSON object.";
    }

    args = parsed as Record<string, unknown>;
  } catch {
    return "Error: tool arguments must be valid JSON.";
  }

  if (call.name === "search_vault") {
    if (!vaultIndex) {
      return "Error: the vault index is not available.";
    }

    const query = typeof args.query === "string" ? args.query.trim() : "";

    if (query.length < 2) {
      return "Error: query must contain at least 2 characters.";
    }

    const limit = typeof args.limit === "number" ? args.limit : undefined;

    try {
      return formatSearchResponse(
        query,
        await vaultIndex.search(query, limit),
      );
    } catch (error) {
      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  if (call.name === "list_files") {
    if (!vaultIndex) {
      return "Error: the vault index is not available.";
    }

    let folderPath = "";

    if (
      args.path !== undefined &&
      args.path !== null &&
      !(typeof args.path === "string" && !args.path.trim())
    ) {
      const parsedPath = getFilePath(args.path);

      if (!parsedPath) {
        return "Error: invalid folder path. Use a vault-relative path without '..'.";
      }

      if (isProtectedPath(parsedPath)) {
        return `Error: ${parsedPath} is a protected system path.`;
      }

      folderPath = parsedPath;
    }

    const limit = typeof args.limit === "number" ? args.limit : undefined;

    try {
      return formatListResponse(vaultIndex.listFolder(folderPath, limit));
    } catch (error) {
      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  const path = getFilePath(args.path);

  if (!path) {
    return "Error: invalid file path. Use a vault-relative path without '..'.";
  }

  if (isProtectedPath(path)) {
    return `Error: ${path} is a protected system path.`;
  }

  if (
    call.name === "move_file" ||
    call.name === "move_folder" ||
    call.name === "duplicate_file" ||
    call.name === "duplicate_folder"
  ) {
    const newPath = getFilePath(args.new_path);

    if (!newPath) {
      return "Error: invalid destination path. Use a vault-relative path without '..'.";
    }

    if (isProtectedPath(newPath)) {
      return `Error: ${newPath} is a protected system path.`;
    }

    const result =
      call.name === "move_file"
        ? await staging.moveFile(path, newPath)
        : call.name === "move_folder"
          ? await staging.moveFolder(path, newPath)
          : call.name === "duplicate_file"
            ? await staging.duplicateFile(path, newPath)
            : await staging.duplicateFolder(path, newPath);

    if (!result.ok) {
      return `Error: ${result.error}`;
    }

    const verb =
      call.name === "move_file" || call.name === "move_folder"
        ? "Move"
        : "Duplication";

    return `${verb} staged for ${path} -> ${newPath}. It will be applied only after the user accepts the change.`;
  }

  if (call.name === "read_file" || call.name === "edit_file") {
    if (isBinaryPath(path)) {
      if (call.name === "edit_file") {
        return `Error: ${path} is a binary file and cannot be edited as text. Use move/rename, duplicate or delete instead.`;
      }

      const info = await staging.describe(path);

      if (!info.exists) {
        return `Error: file not found: ${path}`;
      }

      return formatBinaryFileInfo(path, info);
    }

    if (call.name === "read_file") {
      const result = await staging.read(path);

      if (!result.exists) {
        return `Error: file not found: ${path}`;
      }

      return sliceFileContent(
        result.content,
        args.start_line,
        args.max_lines,
      );
    }

    const oldString =
      typeof args.old_string === "string" ? args.old_string : null;
    const newString =
      typeof args.new_string === "string" ? args.new_string : null;

    if (oldString === null || newString === null) {
      return "Error: old_string and new_string are required.";
    }

    const result = await staging.applyEdit(
      path,
      oldString,
      newString,
      args.replace_all === true,
    );

    if (!result.ok) {
      return `Error: ${result.error}`;
    }

    return `Edit staged for ${path}. It will be applied only after the user accepts the change.`;
  }

  if (call.name === "create_file") {
    if (isBinaryPath(path)) {
      return `Error: ${path} looks like a binary file, which is not supported.`;
    }

    if (typeof args.content !== "string") {
      return "Error: content must be a string.";
    }

    const result = await staging.createFile(path, args.content);

    if (!result.ok) {
      return `Error: ${result.error}`;
    }

    return `File creation staged for ${path}. It will be created only after the user accepts the change.`;
  }

  if (call.name === "create_folder") {
    const result = await staging.createFolder(path);

    if (!result.ok) {
      return `Error: ${result.error}`;
    }

    return `Folder creation staged for ${path}. It will be created only after the user accepts the change.`;
  }

  if (call.name === "delete_file") {
    const result = await staging.deleteFile(path);

    if (!result.ok) {
      return `Error: ${result.error}`;
    }

    return `Deletion staged for ${path}. It will be moved to trash only after the user accepts the change.`;
  }

  if (call.name === "delete_folder") {
    const result = await staging.deleteFolder(path, args.recursive === true);

    if (!result.ok) {
      return `Error: ${result.error}`;
    }

    return `Folder deletion staged for ${path}. It will be applied only after the user accepts the change.`;
  }

  return `Error: unknown tool: ${call.name}`;
}

function formatSearchResponse(
  query: string,
  response: VaultSearchResponse,
): string {
  if (!response.results.length) {
    return `No matches for "${query}" in indexed text files.`;
  }

  const lines = [
    `Found ${response.total} match${response.total === 1 ? "" : "es"}; showing ${response.results.length}.`,
  ];

  response.results.forEach((result, index) => {
    lines.push(`${index + 1}. ${result.path}`);

    if (result.snippet) {
      lines.push(`   ${result.snippet}`);
    }
  });

  lines.push("Use read_file with a path to inspect a file.");
  return lines.join("\n");
}

function formatListResponse(response: VaultListResponse): string {
  const lines = [
    `Folder ${response.folderPath === "/" ? "/" : response.folderPath} (${response.total} item${response.total === 1 ? "" : "s"})`,
  ];

  if (!response.entries.length) {
    lines.push("(empty)");
    return lines.join("\n");
  }

  for (const entry of response.entries) {
    lines.push(
      entry.isFolder ? `[dir] ${entry.name}/` : `[file] ${entry.name}`,
    );
  }

  if (response.total > response.entries.length) {
    lines.push(
      `... showing ${response.entries.length} of ${response.total} items`,
    );
  }

  return lines.join("\n");
}

function sliceFileContent(
  content: string,
  startValue: unknown,
  maxValue: unknown,
): string {
  const lines = content.split("\n");
  const startLine =
    typeof startValue === "number" && Number.isFinite(startValue)
      ? Math.max(1, Math.floor(startValue))
      : 1;
  const maxLines =
    typeof maxValue === "number" && Number.isFinite(maxValue)
      ? Math.min(MAX_READ_LINES, Math.max(1, Math.floor(maxValue)))
      : DEFAULT_READ_LINES;

  if (startLine === 1 && lines.length <= maxLines) {
    return content;
  }

  const startIndex = startLine - 1;

  if (startIndex >= lines.length) {
    return `[Start line ${startLine} is beyond the end of the file (${lines.length} lines).]`;
  }

  const endIndex = Math.min(lines.length, startIndex + maxLines);
  const selected = lines.slice(startIndex, endIndex).join("\n");
  const header = `[Lines ${startLine}-${endIndex} of ${lines.length}]\n`;
  const footer =
    endIndex < lines.length
      ? `\n\n[Truncated. Use read_file with start_line=${endIndex + 1} to continue.]`
      : "";

  return `${header}${selected}${footer}`;
}

function formatBinaryFileInfo(
  path: string,
  info: { size: number; extension: string; mtime: number },
): string {
  const lines = [
    `Binary file: ${path}`,
    `Type: ${info.extension || "unknown"}`,
    `Size: ${formatBytes(info.size)} (${info.size} bytes)`,
  ];

  if (info.mtime > 0) {
    lines.push(`Modified: ${new Date(info.mtime).toLocaleString()}`);
  }

  lines.push(
    "The content is binary and cannot be shown as text. File operations such as move/rename, duplicate and delete are supported.",
  );

  return lines.join("\n");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0];

  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }

  return `${value.toFixed(value >= 10 ? 0 : 1)} ${unit}`;
}

function getExtension(path: string): string {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}
