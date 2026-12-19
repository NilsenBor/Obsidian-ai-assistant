import { createPatch, diffLines } from "diff";
import type { FileChange, FileChangeKind } from "../types";

export function createFileChange(
  path: string,
  before: string,
  after: string,
  kind: FileChangeKind = "edit",
  fromPath?: string,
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
    fromPath,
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
  kind: "create-folder" | "delete-folder" | "duplicate-folder",
  files?: { path: string; content: string; binary?: boolean }[],
  folders?: string[],
  fromPath?: string,
): FileChange {
  const fileList = files ?? [];
  let diff = "";

  if (kind === "delete-folder" && fileList.length) {
    diff = [
      `@@ delete folder ${path}`,
      ...fileList.map((file) => `- ${file.path}`),
      "",
    ].join("\n");
  } else if (kind === "duplicate-folder" && fileList.length) {
    diff = [
      `@@ duplicate folder ${path}`,
      ...fileList.map((file) => `+ ${file.path}`),
      "",
    ].join("\n");
  }

  return {
    path,
    kind,
    fromPath,
    diff,
    additions: kind === "duplicate-folder" ? fileList.length : 0,
    deletions: kind === "delete-folder" ? fileList.length : 0,
    status: "pending",
    files,
    folders,
  };
}

export function createMoveChange(
  path: string,
  fromPath: string,
  kind: "move-file" | "move-folder",
): FileChange {
  return {
    path,
    kind,
    fromPath,
    diff: "",
    additions: 0,
    deletions: 0,
    status: "pending",
  };
}

export function createBinaryChange(
  path: string,
  before: string,
  after: string,
  kind: "delete" | "duplicate-file",
  fromPath?: string,
): FileChange {
  return {
    path,
    kind,
    fromPath,
    diff: "",
    additions: 0,
    deletions: 0,
    status: "pending",
    before,
    after,
    binary: true,
  };
}
