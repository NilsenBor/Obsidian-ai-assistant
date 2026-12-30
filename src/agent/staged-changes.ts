import { TFile, type Vault } from "obsidian";
import type { FileChange } from "../types";
import { createBinaryChange, createFileChange, createFolderChange } from "./diff";
import type { FolderSnapshot } from "./folder-snapshot";
import { getParentPath } from "./paths";

interface StagedFile {
  original: string | null;
  working: string | null;
  binary?: boolean;
}

export class StagedChanges {
  readonly files = new Map<string, StagedFile>();
  readonly createdFolders = new Set<string>();
  readonly deletedFolders = new Map<string, FolderSnapshot>();
  readonly extraChanges: FileChange[] = [];

  constructor(private readonly vault: Vault) {}

  getDestinationConflict(path: string): string | null {
    if (this.isPathReserved(path)) {
      return `Destination already exists: ${path}`;
    }

    return this.getParentFileConflict(path);
  }

  isPathReserved(path: string): boolean {
    if (this.isUnderDeletedFolder(path) || this.deletedFolders.has(path)) {
      return true;
    }

    if (this.vault.getAbstractFileByPath(path)) {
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

  getParentFileConflict(path: string): string | null {
    const parent = getParentPath(path);

    if (!parent) {
      return null;
    }

    const stagedParent = this.files.get(parent);

    if (stagedParent && stagedParent.working !== null) {
      return `Parent path is a file: ${parent}`;
    }

    const vaultParent = this.vault.getAbstractFileByPath(parent);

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

  getStagedDescendant(path: string): string | null {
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

  isUnderDeletedFolder(path: string): boolean {
    for (const folder of this.deletedFolders.keys()) {
      if (path === folder || path.startsWith(`${folder}/`)) {
        return true;
      }
    }

    return false;
  }

  hasStagedChangesUnder(path: string): boolean {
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

}
