import { Notice, type App } from "obsidian";
import { applyFileChange, applyPendingChanges, isWriting, undoFileChange } from "../agent/change-actions";
import { restoreCheckpoint } from "../agent/checkpoints";
import type { ChatHistoryStore } from "../history/chat-history-store";
import type { ChatMessage, FileChange } from "../types";

export class ChatChangeActions {
  constructor(
    private readonly app: App,
    private readonly history: ChatHistoryStore,
    private readonly isBusy: () => boolean,
    private readonly onChange: () => void,
  ) {}

  async acceptChange(change: FileChange): Promise<void> {
    if (this.isBusy()) {
      return;
    }

    const result = await applyFileChange(this.app, change);

    if (!result.ok) {
      new Notice(result.message);
      return;
    }

    this.history.markDirty();
    new Notice(result.message);
    this.onChange();
  }

  async acceptAllChanges(message: ChatMessage): Promise<void> {
    if (this.isBusy()) {
      return;
    }

    const pending =
      message.changes?.filter((change) => change.status === "pending") ?? [];

    if (!pending.length) {
      return;
    }

    await this.applyBatch(pending);
  }

  async acceptAllPendingChanges(): Promise<void> {
    if (this.isBusy()) {
      return;
    }

    const pending = this.getPendingChanges();

    if (!pending.length) {
      return;
    }

    const confirmed = window.confirm(
      `Accept ${pending.length} pending change${pending.length === 1 ? "" : "s"} across all chats?`,
    );

    if (!confirmed) {
      return;
    }

    await this.applyBatch(pending);
  }

  private async applyBatch(pending: FileChange[]): Promise<void> {
    const result = await applyPendingChanges(this.app, pending);
    this.history.markDirty();
    if (result.firstError) {
      new Notice(result.firstError);
    } else {
      new Notice(`Applied ${result.applied} change${result.applied === 1 ? "" : "s"}.`);
    }
    this.onChange();
  }

  getPendingChanges(): FileChange[] {
    const changes: FileChange[] = [];
    const sessions = [...this.history.getSessions()].sort(
      (left, right) => left.createdAt - right.createdAt,
    );

    for (const session of sessions) {
      for (const message of session.messages) {
        for (const change of message.changes ?? []) {
          if (change.status === "pending") {
            changes.push(change);
          }
        }
      }
    }

    return changes;
  }

  async restoreMessageCheckpoint(
    message: ChatMessage,
  ): Promise<void> {
    if (this.isBusy()) {
      return;
    }

    const session = this.history.getActiveSession();

    if (!session) {
      return;
    }

    const confirmed = window.confirm(
      "Restore files to the state before this message? Changes from this and later AI messages will be reverted.",
    );

    if (!confirmed) {
      return;
    }

    const result = await restoreCheckpoint(this.app, session, message);

    if (!result.ok) {
      this.history.markDirty();
      new Notice(result.error ?? "Could not restore the checkpoint.");
      this.onChange();
      return;
    }

    this.history.markDirty();
    const parts = [
      `${result.reverted} change${result.reverted === 1 ? "" : "s"} reverted`,
    ];

    if (result.cleared) {
      parts.push(
        `${result.cleared} pending change${result.cleared === 1 ? "" : "s"} rejected`,
      );
    }

    new Notice(`Checkpoint restored: ${parts.join(", ")}.`);
    this.onChange();
  }

  rejectChange(change: FileChange): void {
    if (isWriting(this.app) || this.isBusy() || change.status !== "pending") {
      return;
    }

    change.status = "rejected";
    delete change.before;
    delete change.after;
    delete change.files;
    delete change.folders;
    this.history.markDirty();
    this.onChange();
  }

  rejectAllChanges(message: ChatMessage): void {
    if (isWriting(this.app) || this.isBusy()) {
      return;
    }

    const pending =
      message.changes?.filter((change) => change.status === "pending") ?? [];

    if (!pending.length) {
      return;
    }

    for (const change of pending) {
      change.status = "rejected";
      delete change.before;
      delete change.after;
      delete change.files;
      delete change.folders;
    }

    this.history.markDirty();
    this.onChange();
  }

  async undoChange(change: FileChange): Promise<void> {
    if (this.isBusy()) {
      return;
    }

    const result = await undoFileChange(this.app, change);

    if (!result.ok) {
      new Notice(result.message);
      return;
    }

    this.history.markDirty();
    new Notice(result.message);
    this.onChange();
  }
}
