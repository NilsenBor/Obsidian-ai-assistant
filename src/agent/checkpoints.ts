import type { App } from "obsidian";
import type { ChatMessage, ChatSession, FileChange } from "../types";
import { withChangeLock, type RunChange } from "./change-actions";

export interface CheckpointRestoreResult {
  ok: boolean;
  reverted: number;
  cleared: number;
  error?: string;
}

interface RestoreOperation {
  change: FileChange;
  type: "undone" | "rejected";
}

export function canRestoreCheckpoint(
  session: ChatSession,
  target: ChatMessage,
): boolean {
  const targetIndex = session.messages.indexOf(target);

  if (targetIndex === -1) {
    return false;
  }

  for (let index = targetIndex; index < session.messages.length; index += 1) {
    for (const change of session.messages[index].changes ?? []) {
      if (change.status === "accepted") {
        return true;
      }
    }
  }

  return false;
}

export async function restoreCheckpoint(
  app: App,
  session: ChatSession,
  target: ChatMessage,
): Promise<CheckpointRestoreResult> {
  return withChangeLock<CheckpointRestoreResult>(
    app,
    (error) => ({ ok: false, reverted: 0, cleared: 0, error }),
    (run) => restoreChanges(run, session, target),
  );
}

async function restoreChanges(
  run: RunChange,
  session: ChatSession,
  target: ChatMessage,
): Promise<CheckpointRestoreResult> {
  const targetIndex = session.messages.indexOf(target);

  if (targetIndex === -1) {
    return {
      ok: false,
      reverted: 0,
      cleared: 0,
      error: "The selected message no longer exists.",
    };
  }

  const operations: RestoreOperation[] = [];

  for (
    let messageIndex = session.messages.length - 1;
    messageIndex >= targetIndex;
    messageIndex -= 1
  ) {
    const changes = session.messages[messageIndex].changes ?? [];

    for (let changeIndex = changes.length - 1; changeIndex >= 0; changeIndex -= 1) {
      const change = changes[changeIndex];

      if (change.status === "accepted") {
        const result = await run(change, "undo");

        if (!result.ok) {
          const rollbackError = await rollbackRestore(run, operations);
          return {
            ok: false,
            reverted: 0,
            cleared: 0,
            error: rollbackError
              ? `${result.message} (rollback failed: ${rollbackError})`
              : result.message,
          };
        }

        operations.push({ change, type: "undone" });
      } else if (change.status === "pending") {
        change.status = "rejected";
        operations.push({ change, type: "rejected" });
      }
    }
  }

  let reverted = 0;
  let cleared = 0;

  for (const operation of operations) {
    if (operation.type === "undone") {
      operation.change.status = "reverted";
      reverted += 1;
    } else {
      cleared += 1;
    }

    clearChangeData(operation.change);
  }

  return { ok: true, reverted, cleared };
}

async function rollbackRestore(
  run: RunChange,
  operations: RestoreOperation[],
): Promise<string | null> {
  let firstError: string | null = null;

  for (const operation of [...operations].reverse()) {
    if (operation.type === "rejected") {
      operation.change.status = "pending";
      continue;
    }

    const result = await run(operation.change, "apply");

    if (!result.ok && !firstError) {
      firstError = result.message;
    }
  }

  return firstError;
}

function clearChangeData(change: FileChange): void {
  delete change.before;
  delete change.after;
  delete change.files;
  delete change.folders;
}
