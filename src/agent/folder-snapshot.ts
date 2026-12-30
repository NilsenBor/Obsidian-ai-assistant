import { TFile, TFolder, type Vault } from "obsidian";
import type { FileSnapshot } from "../types";
import { arrayBufferToBase64 } from "../utils/binary";
import { isBinaryPath, isProtectedPath } from "./paths";

export interface FolderSnapshot {
  files: FileSnapshot[];
  folders: string[];
}

export async function readFolderSnapshot(
  vault: Vault,
  root: TFolder,
  maxBytes: number,
): Promise<FolderSnapshot | null> {
  const files: FileSnapshot[] = [];
  const folders: string[] = [];
  const encoder = new TextEncoder();
  let remaining = maxBytes;

  async function visit(folder: TFolder): Promise<boolean> {
    folders.push(folder.path);

    for (const child of folder.children) {
      if (isProtectedPath(child.path, vault.configDir)) {
        throw new Error(`Protected snapshot entry: ${child.path}`);
      }
      if (child instanceof TFolder) {
        if (!(await visit(child))) return false;
        continue;
      }
      if (!(child instanceof TFile)) continue;

      // Check metadata before loading large attachments, then verify actual bytes.
      if (child.stat.size > remaining) return false;

      const path = child.path;
      if (isBinaryPath(path)) {
        const data = await vault.readBinary(child);
        if (data.byteLength > remaining) return false;
        remaining -= data.byteLength;
        files.push({ path, content: arrayBufferToBase64(data), binary: true });
      } else {
        const content = await vault.read(child);
        remaining -= encoder.encode(content).byteLength;
        if (remaining < 0) return false;
        files.push({ path, content });
      }
    }
    return true;
  }

  return (await visit(root)) ? { files, folders } : null;
}
