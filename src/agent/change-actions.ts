import type { App } from "obsidian";
import type { FileChange, FileChangeKind } from "../types";
import { validateChangePaths } from "./change-validation";
import {
  applyEdit,
  applyCreateFile,
  applyDeleteFile,
  applyDuplicateFile,
  undoEdit,
  undoCreateFile,
  undoDeleteFile,
  undoDuplicateFile,
} from "./file-change-handlers";
import {
  applyCreateFolder,
  applyDeleteFolder,
  applyDuplicateFolder,
  undoCreateFolder,
  undoDeleteFolder,
  undoDuplicateFolder,
} from "./folder-change-handlers";
import {
  applyMoveFile,
  applyMoveFolder,
  undoMoveFile,
  undoMoveFolder,
} from "./move-change-handlers";

export interface ChangeActionResult {
  ok: boolean;
  message: string;
}

export interface ApplyPendingResult {
  applied: number;
  firstError?: string;
}

type ChangeHandler = (app: App, change: FileChange) => Promise<string>;

interface ChangeHandlers {
  apply: ChangeHandler;
  undo: ChangeHandler;
}

const handlers: Record<FileChangeKind, ChangeHandlers> = {
  edit: { apply: applyEdit, undo: undoEdit },
  create: { apply: applyCreateFile, undo: undoCreateFile },
  delete: { apply: applyDeleteFile, undo: undoDeleteFile },
  "create-folder": { apply: applyCreateFolder, undo: undoCreateFolder },
  "delete-folder": { apply: applyDeleteFolder, undo: undoDeleteFolder },
  "move-file": { apply: applyMoveFile, undo: undoMoveFile },
  "move-folder": { apply: applyMoveFolder, undo: undoMoveFolder },
  "duplicate-file": { apply: applyDuplicateFile, undo: undoDuplicateFile },
  "duplicate-folder": { apply: applyDuplicateFolder, undo: undoDuplicateFolder },
};

export function canApplyChange(change: FileChange): boolean {
  return change.status === "pending" && hasRequiredData(change);
}

export function canUndoChange(change: FileChange): boolean {
  return change.status === "accepted" && hasRequiredData(change);
}

function hasRequiredData(change: FileChange): boolean {
  switch (change.kind ?? "edit") {
    case "edit":
      return change.before !== undefined && change.after !== undefined;
    case "create":
      return change.after !== undefined;
    case "delete":
      return change.before !== undefined;
    case "create-folder":
      return true;
    case "move-file":
    case "move-folder":
      return change.fromPath !== undefined;
    case "duplicate-file":
      return change.after !== undefined;
    case "delete-folder":
    case "duplicate-folder":
      return change.files !== undefined && !!change.folders?.includes(change.path);
  }
}

const writing = new WeakSet<App["vault"]>();
const BUSY = "Another file operation is in progress.";

export function isWriting(app: App): boolean {
  return writing.has(app.vault);
}

export type RunChange = (
  change: FileChange,
  action: "apply" | "undo",
) => Promise<ChangeActionResult>;

export async function withChangeLock<T>(
  app: App,
  busy: (message: string) => T,
  operation: (run: RunChange) => Promise<T>,
): Promise<T> {
  if (isWriting(app)) return busy(BUSY);
  writing.add(app.vault);
  try {
    return await operation((change, action) => runChange(app, change, action));
  } finally {
    writing.delete(app.vault);
  }
}

export function applyPendingChanges(
  app: App,
  changes: FileChange[],
): Promise<ApplyPendingResult> {
  return withChangeLock<ApplyPendingResult>(
    app,
    (firstError) => ({ applied: 0, firstError }),
    async (run) => {
      const applied: FileChange[] = [];
      for (const change of changes) {
        if (change.status !== "pending") continue;
        const result = await run(change, "apply");
        if (result.ok) {
          applied.push(change);
          continue;
        }

        const failures: string[] = [];
        for (const previous of applied.reverse()) {
          const undo = await run(previous, "undo");
          if (!undo.ok) failures.push(undo.message);
        }
        const detail = failures.length
          ? ` Rollback failed: ${failures.join("; ")}`
          : applied.length ? " Earlier changes were reverted." : "";
        return { applied: failures.length, firstError: result.message + detail };
      }
      return { applied: applied.length };
    },
  );
}

function busyResult(message: string): ChangeActionResult {
  return { ok: false, message };
}

export function applyFileChange(
  app: App,
  change: FileChange,
): Promise<ChangeActionResult> {
  return withChangeLock(app, busyResult, (run) => run(change, "apply"));
}

export function undoFileChange(
  app: App,
  change: FileChange,
): Promise<ChangeActionResult> {
  return withChangeLock(app, busyResult, (run) => run(change, "undo"));
}

async function runChange(
  app: App,
  change: FileChange,
  action: "apply" | "undo",
): Promise<ChangeActionResult> {
  if (action === "apply" && change.status !== "pending") {
    return { ok: false, message: "This change is no longer pending." };
  }
  if (action === "undo" && change.status !== "accepted") {
    return { ok: false, message: "This change is not applied." };
  }

  try {
    validateChangePaths(change, app.vault.configDir);
    const handler = handlers[change.kind ?? "edit"][action];
    const message = await handler(app, change);
    change.status = action === "apply" ? "accepted" : "pending";
    return { ok: true, message };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
