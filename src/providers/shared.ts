import type { AiAssistantSettings, ProviderProfile } from "../types";

const TOOL_INSTRUCTIONS =
  "You can use the provided file tools to read, search, list, edit, create, delete, move, rename and duplicate files and folders in the user's Obsidian vault. Paths are relative to the vault root; you may work anywhere in the vault. Use search_vault to find relevant files by path and content and list_files to explore folders. Search first and read only the files you need; do not try to read the whole vault. Use read_file to inspect files, edit_file to propose replacements, create_file and create_folder to propose new items, delete_file and delete_folder to propose deletions, move_file and move_folder to move or rename items, and duplicate_file and duplicate_folder to create copies. read_file returns at most 200 lines by default; use start_line and max_lines to page through large files. Binary files can be read as metadata and can be moved, duplicated or deleted, but cannot be edited as text. When a user message contains <context file=\"...\" lines=\"...\"> blocks, they are excerpts the user pasted from vault files; read the file if you need more surrounding text. Use create/delete/move/duplicate tools only when the user asks for that operation. All operations are staged for the user's approval and are not applied until the user accepts them. Read a file before editing it. Do not tell the user that a file or folder was changed until they accept the change. Do not try to access system paths such as .obsidian, .git or .trash; they are protected.";

export function getSystemPrompt(
  settings: AiAssistantSettings,
  hasTools = false,
  activeFilePath?: string,
  contextSummary?: string,
): string {
  const parts = [settings.systemPrompt.trim()];
  const rules = settings.rules.trim();

  if (rules) {
    parts.push(`Rules:\n${rules}`);
  }

  if (contextSummary) {
    parts.push(
      `Earlier conversation summary (older messages were compressed to save context):\n${contextSummary}`,
    );
  }

  if (hasTools) {
    parts.push(TOOL_INSTRUCTIONS);
  }

  if (activeFilePath) {
    parts.push(`Current note: ${activeFilePath}`);
  }

  return parts.filter(Boolean).join("\n\n");
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

export function getProviderProfile(
  settings: AiAssistantSettings,
): ProviderProfile {
  return settings.providers[settings.provider];
}

export function getBaseUrl(
  settings: AiAssistantSettings,
  fallback: string,
): string {
  const baseUrl = getProviderProfile(settings).baseUrl.trim() || fallback;
  return trimTrailingSlash(baseUrl);
}

export function generateToolCallId(): string {
  return `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function parseToolArguments(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Invalid tool arguments are treated as an empty object.
  }

  return {};
}

export function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);

  if (!match) {
    throw new Error("The attached image is not a valid data URL.");
  }

  return {
    mediaType: match[1],
    data: match[2],
  };
}
