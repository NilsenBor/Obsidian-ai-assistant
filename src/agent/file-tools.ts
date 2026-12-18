import { normalizePath, TFile, TFolder, type App } from "obsidian";
import type { FileChange, ToolCall, ToolDefinition } from "../types";
import { createFileChange, createFolderChange } from "./diff";

const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "pdf",
  "mp3",
  "wav",
  "ogg",
  "flac",
  "m4a",
  "mp4",
  "mov",
  "mkv",
  "webm",
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "docx",
  "xlsx",
  "pptx",
]);

const PROTECTED_PREFIXES = [".obsidian", ".git", ".trash"];

export const FILE_TOOLS: ToolDefinition[] = [
  {
    name: "read_file",
    description:
      "Read a text file from the Obsidian vault. Paths are relative to the vault root, for example 'Notes/My note.md'.",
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
    name: "edit_file",
    description:
      "Propose a replacement in an existing vault file. Provide the exact old text and its replacement. The change is staged and will only be written after the user accepts it.",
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
      "Propose deleting an existing text file from the vault. The file is moved to trash only after the user accepts the change.",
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
];

interface StagedFile {
  original: string | null;
  working: string | null;
}

interface DeletedFolderSnapshot {
  files: { path: string; content: string }[];
  folders: string[];
}

export class FileEditStaging {
  private app: App;
  private files = new Map<string, StagedFile>();
  private createdFolders = new Set<string>();
  private deletedFolders = new Map<string, DeletedFolderSnapshot>();

  constructor(app: App) {
    this.app = app;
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

    staged.working = replaceAll
      ? staged.working.split(oldString).join(newString)
      : staged.working.replace(oldString, () => newString);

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

      staged.working = null;
      return { ok: true };
    }

    const file = this.app.vault.getAbstractFileByPath(path);

    if (!(file instanceof TFile)) {
      return { ok: false, error: `File not found: ${path}` };
    }

    const content = await this.app.vault.read(file);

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

    const files: { path: string; content: string }[] = [];
    const folders: string[] = [];

    try {
      await this.collectFolder(folder, files, folders);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    this.deletedFolders.set(path, { files, folders });
    return { ok: true };
  }

  getChanges(): FileChange[] {
    const changes: FileChange[] = [];

    for (const [path, staged] of this.files) {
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

  private async collectFolder(
    folder: TFolder,
    files: { path: string; content: string }[],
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
        throw new Error(
          `Folder contains a binary file: ${child.path}. Delete it separately.`,
        );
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

  const path = getFilePath(args.path);

  if (!path) {
    return "Error: invalid file path. Use a vault-relative path without '..'.";
  }

  if (isProtectedPath(path)) {
    return `Error: ${path} is a protected system path.`;
  }

  if (call.name === "read_file" || call.name === "edit_file") {
    if (isBinaryPath(path)) {
      return `Error: ${path} looks like a binary file, which is not supported.`;
    }

    if (call.name === "read_file") {
      const result = await staging.read(path);

      if (!result.exists) {
        return `Error: file not found: ${path}`;
      }

      return result.content;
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
    if (isBinaryPath(path)) {
      return `Error: ${path} looks like a binary file, which is not supported.`;
    }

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

function getFilePath(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const raw = value.trim().replace(/\\/g, "/");

  if (!raw || raw.length > 1024) {
    return null;
  }

  if (raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)) {
    return null;
  }

  const parts = raw.split("/");

  if (parts.some((part) => !part || part === "." || part === "..")) {
    return null;
  }

  return normalizePath(raw);
}

function getParentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

function isBinaryPath(path: string): boolean {
  const fileName = path.split("/").pop() ?? "";
  const dot = fileName.lastIndexOf(".");

  if (dot === -1) {
    return false;
  }

  return BINARY_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}

function isProtectedPath(path: string): boolean {
  const lower = path.toLowerCase();

  return PROTECTED_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`),
  );
}
