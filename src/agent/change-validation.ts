import type { FileChange } from "../types";
import { getFilePath, getParentPath, isProtectedPath } from "./paths";

function validatePath(path: string, configDir: string): void {
  const lower = path.toLowerCase();
  const config = configDir.toLowerCase();
  if (
    getFilePath(path) !== path ||
    isProtectedPath(path) ||
    lower === config ||
    lower.startsWith(`${config}/`)
  ) {
    throw new Error(`Invalid or protected path: ${path}`);
  }
}

// Proposals can be restored from storage without passing through the tool parser.
export function validateChangePaths(change: FileChange, configDir = ".obsidian"): void {
  validatePath(change.path, configDir);
  if (change.fromPath !== undefined) validatePath(change.fromPath, configDir);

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
