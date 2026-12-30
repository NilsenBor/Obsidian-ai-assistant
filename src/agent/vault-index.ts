import { TFile, TFolder, type App, type TAbstractFile } from "obsidian";
import type { ChatReference } from "../types";
import { createReferenceFromReadingContent } from "../utils/chat-reference";
import { isBinaryPath, isProtectedPath } from "./paths";

import { clampLimit, createIndexedFile, getBaseName, searchVault, type IndexedFile, type VaultSearchResponse } from "./vault-search";
export type { VaultSearchResult, VaultSearchResponse } from "./vault-search";

const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 500;
const INDEX_CONCURRENCY = 8;

export interface VaultListEntry {
  path: string;
  name: string;
  isFolder: boolean;
}

export interface VaultListResponse {
  folderPath: string;
  entries: VaultListEntry[];
  total: number;
}

export class VaultIndex {
  private app: App;
  private files = new Map<string, IndexedFile>();
  private built = false;
  private building: Promise<void> | null = null;
  private dirtyDuringBuild = false;

  constructor(app: App) {
    this.app = app;
  }

  async ensureBuilt(): Promise<void> {
    while (!this.built) {
      if (!this.building) {
        this.building = this.build().finally(() => {
          this.building = null;
        });
      }

      await this.building;
    }
  }

  isReady(): boolean {
    return this.built;
  }

  findReference(text: string): ChatReference | null {
    if (!this.built) {
      return null;
    }

    for (const entry of this.files.values()) {
      const reference = createReferenceFromReadingContent(
        {
          path: entry.path,
          name: getBaseName(entry.path),
        },
        entry.content,
        text,
      );

      if (reference) {
        return reference;
      }
    }

    return null;
  }

  async search(
    query: string,
    limit?: number,
  ): Promise<VaultSearchResponse> {
    await this.ensureBuilt();

    return searchVault(this.files.values(), query, limit);
  }

  listFolder(
    path = "",
    limit = DEFAULT_LIST_LIMIT,
  ): VaultListResponse {
    if (path && isProtectedPath(path, this.app.vault.configDir)) {
      throw new Error(`Protected folder: ${path}`);
    }

    const folder = path
      ? this.app.vault.getAbstractFileByPath(path)
      : this.app.vault.getRoot();

    if (!(folder instanceof TFolder)) {
      throw new Error(`Folder not found: ${path || "/"}`);
    }

    const children = [...folder.children]
      .filter((child) => !isProtectedPath(child.path, this.app.vault.configDir))
      .sort((left, right) => {
        const leftFolder = left instanceof TFolder;
        const rightFolder = right instanceof TFolder;

        if (leftFolder !== rightFolder) {
          return leftFolder ? -1 : 1;
        }

        return left.path.localeCompare(right.path);
      });

    const safeLimit = clampLimit(limit, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT);

    return {
      folderPath: folder.path || "/",
      entries: children.slice(0, safeLimit).map((child) => ({
        path: child.path,
        name: getBaseName(child.path),
        isFolder: child instanceof TFolder,
      })),
      total: children.length,
    };
  }

  async onFileChanged(file: TAbstractFile): Promise<void> {
    if (this.building) {
      this.dirtyDuringBuild = true;
      return;
    }

    if (!this.built) {
      return;
    }

    if (file instanceof TFile) {
      await this.indexFile(file);
    }
  }

  onFileDeleted(file: TAbstractFile): void {
    if (this.building) {
      this.dirtyDuringBuild = true;
      return;
    }

    if (!this.built) {
      return;
    }

    this.removePath(file.path);
  }

  async onFileRenamed(
    file: TAbstractFile,
    oldPath: string,
  ): Promise<void> {
    if (this.building) {
      this.dirtyDuringBuild = true;
      return;
    }

    if (!this.built) {
      return;
    }

    this.removePath(oldPath);

    if (file instanceof TFile) {
      await this.indexFile(file);
      return;
    }

    if (file instanceof TFolder) {
      const prefix = `${file.path}/`;

      for (const child of this.app.vault
        .getFiles()
        .filter((candidate) => candidate.path.startsWith(prefix))) {
        await this.indexFile(child);
      }
    }
  }

  private async build(): Promise<void> {
    this.dirtyDuringBuild = false;

    const candidates = this.app.vault
      .getFiles()
      .filter((file) => this.isIndexable(file));
    const indexed: IndexedFile[] = [];
    let cursor = 0;
    const workerCount = Math.min(INDEX_CONCURRENCY, candidates.length);

    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < candidates.length) {
        const file = candidates[cursor];
        cursor += 1;

        try {
          const content = isBinaryPath(file.path)
            ? ""
            : await this.app.vault.cachedRead(file);
          indexed.push(createIndexedFile(file.path, content));
        } catch {
          // A file may disappear or become unreadable during the scan.
        }
      }
    });

    await Promise.all(workers);

    const next = new Map<string, IndexedFile>();

    for (const entry of indexed) {
      next.set(entry.path, entry);
    }

    this.files = next;
    this.built = !this.dirtyDuringBuild;
  }

  private async indexFile(file: TFile): Promise<void> {
    if (!this.isIndexable(file)) {
      this.files.delete(file.path);
      return;
    }

    try {
      const content = isBinaryPath(file.path)
        ? ""
        : await this.app.vault.cachedRead(file);
      this.files.set(file.path, createIndexedFile(file.path, content));
    } catch {
      this.files.delete(file.path);
    }
  }

  private removePath(path: string): void {
    this.files.delete(path);
    const prefix = `${path}/`;

    for (const key of [...this.files.keys()]) {
      if (key.startsWith(prefix)) {
        this.files.delete(key);
      }
    }
  }

  private isIndexable(file: TFile): boolean {
    return !isProtectedPath(file.path, this.app.vault.configDir);
  }
}
