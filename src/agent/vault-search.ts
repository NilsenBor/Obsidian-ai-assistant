const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 20;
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

export interface IndexedFile {
  path: string;
  title: string;
  pathLower: string;
  titleLower: string;
  content: string;
  contentLower: string;
}

export function searchVault(entries: Iterable<IndexedFile>, query: string, limit = DEFAULT_SEARCH_LIMIT): VaultSearchResponse {
  const queryLower = query.trim().toLowerCase();

  if (queryLower.length < 2) {
    return { results: [], total: 0 };
  }

  const terms = tokenize(queryLower);

  if (!terms.length) {
    return { results: [], total: 0 };
  }

  const matches: VaultSearchResult[] = [];

  for (const entry of entries) {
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

export function createIndexedFile(path: string, content: string): IndexedFile {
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

export function clampLimit(value: number, fallback: number, max: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(1, Math.floor(value)));
}

export function getBaseName(path: string): string {
  return path.split("/").pop() ?? path;
}
