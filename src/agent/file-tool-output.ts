import type {
  VaultListResponse,
  VaultSearchResponse,
} from "./vault-index";

const DEFAULT_READ_LINES = 200;
const MAX_READ_LINES = 1000;
export function formatSearchResponse(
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

export function formatListResponse(response: VaultListResponse): string {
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

export function sliceFileContent(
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

export function formatBinaryFileInfo(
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
