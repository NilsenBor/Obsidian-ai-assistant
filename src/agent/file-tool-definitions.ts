import type { ToolDefinition } from "../types";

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
