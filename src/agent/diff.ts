import { createPatch, diffLines } from "diff";
import type { FileChange } from "../types";

export function createFileChange(
  path: string,
  before: string,
  after: string,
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
