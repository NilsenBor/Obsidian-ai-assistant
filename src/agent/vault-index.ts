import { TFile, TFolder, type App, type TAbstractFile } from "obsidian";
import type { ChatReference } from "../types";
import { createReferenceFromReadingContent } from "../utils/chat-reference";
import { isBinaryPath, isProtectedPath } from "./paths";

const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 20;
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 500;
const INDEX_CONCURRENCY = 8;
const SNIPPET_CONTEXT_BEFORE = 80;
const SNIPPET_CONTEXT_AFTER = 120;

export interface VaultSearchResult {
  path: string;
  title: string;
  snippet: string;
  score: number;
}

export interface VaultSearchResponse {
  results: VaultSearchResult[];
  total: number;
}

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

interface IndexedFile {
  path: string;
  title: string;
  pathLower: string;
  titleLower: string;
  content: string;
  contentLower: string;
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
    limit = DEFAULT_SEARCH_LIMIT,
  ): Promise<VaultSearchResponse> {
    await this.ensureBuilt();

    const queryLower = query.trim().toLowerCase();

    if (queryLower.length < 2) {
      return { results: [], total: 0 };
    }

    const terms = tokenize(queryLower);

    if (!terms.length) {
      return { results: [], total: 0 };
    }

    const matches: VaultSearchResult[] = [];

    for (const entry of this.files.values()) {
      let score = 0;
      let matchedTerms = 0;

      for (const term of terms) {
        const inTitle = entry.titleLower.includes(term);
        const inPath = entry.pathLower.includes(term);
        const contentMatches = countOccurrences(entry.contentLower, term);

        if (inTitle || inPath || contentMatches > 0) {
          matchedTerms += 1;
        }

        if (inTitle) {
          score += 12;
        } else if (inPath) {
          score += 6;
        }

        if (contentMatches > 0) {
          score += Math.min(contentMatches, 10);
        }
      }

      if (matchedTerms === 0) {
        continue;
      }

      if (entry.contentLower.includes(queryLower)) {
        score += 8;
      }

      if (entry.pathLower.includes(queryLower)) {
        score += 6;
      }

      matches.push({
        path: entry.path,
        title: entry.title,
        snippet: buildSnippet(entry.content, terms),
        score,
      });
    }

    matches.sort(
      (left, right) =>
        right.score - left.score || left.path.localeCompare(right.path),
    );

    const safeLimit = clampLimit(
      limit,
      DEFAULT_SEARCH_LIMIT,
      MAX_SEARCH_LIMIT,
    );

    return {
      results: matches.slice(0, safeLimit),
      total: matches.length,
    };
  }

  listFolder(
    path = "",
    limit = DEFAULT_LIST_LIMIT,
  ): VaultListResponse {
    const folder = path
      ? this.app.vault.getAbstractFileByPath(path)
      : this.app.vault.getRoot();

    if (!(folder instanceof TFolder)) {
      throw new Error(`Folder not found: ${path || "/"}`);
    }

    const children = [...folder.children]
      .filter((child) => !isProtectedPath(child.path))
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
    return !isProtectedPath(file.path);
  }
}

function createIndexedFile(path: string, content: string): IndexedFile {
  const name = getBaseName(path);
  const title = name.replace(/\.[^.]+$/, "") || name;

  return {
    path,
    title,
    pathLower: path.toLowerCase(),
    titleLower: title.toLowerCase(),
    content,
    contentLower: content.toLowerCase(),
  };
}

function buildSnippet(content: string, terms: string[]): string {
  const lower = content.toLowerCase();
  let firstMatch = -1;

  for (const term of terms) {
    const index = lower.indexOf(term);

    if (index !== -1 && (firstMatch === -1 || index < firstMatch)) {
      firstMatch = index;
    }
  }

  if (firstMatch === -1) {
    return compact(content.slice(0, 160));
  }

  const start = Math.max(0, firstMatch - SNIPPET_CONTEXT_BEFORE);
  const end = Math.min(
    content.length,
    firstMatch + SNIPPET_CONTEXT_AFTER,
  );
  let snippet = compact(content.slice(start, end));

  if (start > 0) {
    snippet = `…${snippet}`;
  }

  if (end < content.length) {
    snippet = `${snippet}…`;
  }

  return snippet;
}

function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function tokenize(query: string): string[] {
  return [
    ...new Set(
      query
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean),
    ),
  ].slice(0, 12);
}

function countOccurrences(text: string, term: string): number {
  let count = 0;
  let index = 0;

  while (count < 10) {
    const found = text.indexOf(term, index);

    if (found === -1) {
      break;
    }

    count += 1;
    index = found + term.length;
  }

  return count;
}

function clampLimit(value: number, fallback: number, max: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(1, Math.floor(value)));
}

function getBaseName(path: string): string {
  return path.split("/").pop() ?? path;
}
