import type { FileChange } from "../types";
import { getFilePath, getParentPath, isProtectedPath } from "./paths";

function validatePath(path: string, configDir: string, includeAncestors = false): void {
  if (getFilePath(path) !== path || isProtectedPath(path, configDir, includeAncestors)) {
    throw new Error(`Invalid or protected path: ${path}`);
  }
}

// Proposals can be restored from storage without passing through the tool parser.
export function validateChangePaths(change: FileChange, configDir = ".obsidian"): void {
  const movesFolder = change.kind === "move-folder";
  validatePath(change.path, configDir, movesFolder || change.kind === "delete-folder");
  if (change.fromPath !== undefined) validatePath(change.fromPath, configDir, movesFolder);

  if (change.kind !== "delete-folder" && change.kind !== "duplicate-folder") return;

  const { files, folders, path } = change;
  if (!files || !folders?.includes(path)) {
    throw new Error(`Missing folder snapshot: ${path}`);
  }

  const parents = new Set(folders);
  const paths = new Set<string>();
  for (const entry of [...folders, ...files.map((file) => file.path)]) {
    validatePath(entry, configDir);
    if (
      paths.has(entry) ||
      (entry !== path && (!entry.startsWith(`${path}/`) || !parents.has(getParentPath(entry))))
    ) {
      throw new Error(`Invalid snapshot entry: ${entry}`);
    }
    paths.add(entry);
  }
}
