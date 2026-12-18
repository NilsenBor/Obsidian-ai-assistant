import { createPatch, diffLines } from "diff";
import type { FileChange, FileChangeKind } from "../types";

export function createFileChange(
  path: string,
  before: string,
  after: string,
  kind: FileChangeKind = "edit",
): FileChange {
  let additions = 0;
  let deletions = 0;

  for (const part of diffLines(before, after)) {
    if (part.added) {
      additions += part.count;
    }

    if (part.removed) {
      deletions += part.count;
    }
  }

  return {
    path,
    kind,
    diff: createPatch(path, before, after, undefined, undefined, {
      context: 3,
    }),
    additions,
    deletions,
    status: "pending",
    before,
    after,
  };
}

export function createFolderChange(
  path: string,
  kind: "create-folder" | "delete-folder",
  files?: { path: string; content: string }[],
  folders?: string[],
): FileChange {
  const fileList = files ?? [];
  const diff = fileList.length
    ? [
        `@@ delete folder ${path}`,
        ...fileList.map((file) => `- ${file.path}`),
        "",
      ].join("\n")
    : "";

  return {
    path,
    kind,
    diff,
    additions: 0,
    deletions: fileList.length,
    status: "pending",
    files,
    folders,
  };
}
