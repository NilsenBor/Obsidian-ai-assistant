import { normalizePath, TFile, type App } from "obsidian";
import type { FileChange, ToolCall, ToolDefinition } from "../types";
import { createFileChange } from "./diff";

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
          description: "Replacement text. Use an empty string to delete the old text.",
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
];

interface StagedFile {
  file: TFile;
  original: string;
  working: string;
}

export class FileEditStaging {
  private app: App;
  private files = new Map<string, StagedFile>();

  constructor(app: App) {
    this.app = app;
  }

  async read(path: string): Promise<{ exists: boolean; content: string }> {
    const staged = this.files.get(path);

    if (staged) {
      return { exists: true, content: staged.working };
    }

    const file = this.app.vault.getAbstractFileByPath(path);

    if (!(file instanceof TFile)) {
      return { exists: false, content: "" };
    }

    const content = await this.app.vault.read(file);

    this.files.set(path, {
      file,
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
        error: `File not found: ${path}. New files are not supported.`,
      };
    }

    if (!oldString) {
      return { ok: false, error: "old_string must not be empty." };
    }

    const staged = this.files.get(path);

    if (!staged) {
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

  getChanges(): FileChange[] {
    const changes: FileChange[] = [];

    for (const [path, staged] of this.files) {
      if (staged.working === staged.original) {
        continue;
      }

      changes.push(createFileChange(path, staged.original, staged.working));
    }

    return changes.sort((left, right) => left.path.localeCompare(right.path));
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

  if (call.name === "edit_file") {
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

function isBinaryPath(path: string): boolean {
  const fileName = path.split("/").pop() ?? "";
  const dot = fileName.lastIndexOf(".");

  if (dot === -1) {
    return false;
  }

  return BINARY_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}
