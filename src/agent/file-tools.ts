import { formatSearchResponse, formatListResponse, sliceFileContent, formatBinaryFileInfo } from "./file-tool-output";
import type { ToolCall } from "../types";
import type { FileEditStaging } from "./file-edit-staging";
import { getFilePath, isBinaryPath } from "./paths";
import type { VaultIndex } from "./vault-index";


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

      if (staging.isProtected(parsedPath)) {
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

  if (staging.isProtected(path, call.name === "move_folder" || call.name === "delete_folder")) {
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

    if (staging.isProtected(newPath, call.name === "move_folder")) {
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
