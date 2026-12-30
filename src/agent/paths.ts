import { normalizePath } from "obsidian";

const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "pdf",
  "mp3",
  "wav",
  "ogg",
  "flac",
  "m4a",
  "mp4",
  "mov",
  "mkv",
  "webm",
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "docx",
  "xlsx",
  "pptx",
]);

const PROTECTED_PREFIXES = [".obsidian", ".git", ".trash"];

export function getFilePath(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const raw = value.trim().replace(/\\/g, "/");

  if (!raw || raw.length > 1024) {
    return null;
  }

  if (raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)) {
    return null;
  }

  const parts = raw.split("/");

  if (parts.some((part) => !part || part === "." || part === "..")) {
    return null;
  }

  return normalizePath(raw);
}

export function getParentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

export function isBinaryPath(path: string): boolean {
  const fileName = path.split("/").pop() ?? "";
  const dot = fileName.lastIndexOf(".");

  if (dot === -1) {
    return false;
  }

  return BINARY_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}

export function isProtectedPath(
  path: string,
  configDir = ".obsidian",
  includeAncestors = false,
): boolean {
  const normalized = normalizePath(path).toLowerCase();
  const config = normalizePath(configDir).toLowerCase();
  return [...PROTECTED_PREFIXES, config].some(
    (prefix) => prefix && (
      normalized === prefix ||
      normalized.startsWith(`${prefix}/`) ||
      (includeAncestors && prefix.startsWith(`${normalized}/`))
    ),
  );
}
