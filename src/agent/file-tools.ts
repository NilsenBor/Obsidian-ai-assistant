import type { ToolCall } from "../types";
import type { FileEditStaging } from "./file-edit-staging";
import { getFilePath, isBinaryPath, isProtectedPath } from "./paths";
import type {
  VaultIndex,
  VaultListResponse,
  VaultSearchResponse,
} from "./vault-index";

const DEFAULT_READ_LINES = 200;
const MAX_READ_LINES = 1000;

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
