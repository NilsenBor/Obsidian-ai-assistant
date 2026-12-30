import { canApplyChange, canUndoChange } from "../agent/change-actions";
import type { ChatMessage, FileChange, FileChangeKind } from "../types";

interface ChangeActions {
  canRestore: boolean;
  acceptAll(): Promise<void>;
  rejectAll(): void;
  restore(): Promise<void>;
  accept(change: FileChange): Promise<void>;
  reject(change: FileChange): void;
  undo(change: FileChange): Promise<void>;
}

function addButton(
  parent: HTMLElement,
  text: string,
  onClick: () => void | Promise<void>,
  options: { primary?: boolean; title?: string } = {},
): void {
  const button = parent.createEl("button", {
    text,
    cls: options.primary ? "mod-cta" : undefined,
    attr: { type: "button" },
  });
  if (options.title) button.title = options.title;
  button.addEventListener("click", () => void onClick());
}

export function renderChanges(
  bubble: HTMLElement,
  message: ChatMessage,
  actions: ChangeActions,
): void {
  if (!message.changes?.length) {
    return;
  }

  const container = bubble.createDiv({ cls: "ai-assistant-changes" });
  const header = container.createDiv({
    cls: "ai-assistant-changes-header",
  });

  header.createDiv({
    cls: "ai-assistant-changes-title",
    text: "Changes",
  });

  const hasPending = message.changes.some((change) => change.status === "pending");
  if (hasPending || actions.canRestore) {
    const buttons = header.createDiv({ cls: "ai-assistant-changes-actions" });
    if (hasPending) {
      addButton(buttons, "Accept all", actions.acceptAll, { primary: true });
      addButton(buttons, "Reject all", actions.rejectAll);
    }
    if (actions.canRestore) {
      addButton(buttons, "Restore", actions.restore, {
        title: "Restore files to the state before this message",
      });
    }
  }

  for (const change of message.changes) {
    renderChange(container, change, actions);
  }
}

function renderChange(
  container: HTMLElement,
  change: FileChange,
  actions: ChangeActions,
): void {
  const details = container.createEl("details", {
    cls: "ai-assistant-change",
  });

  if (change.status === "pending") {
    details.open = true;
  }

  renderSummary(details, change);
  if (change.diff) {
    const body = details.createDiv({ cls: "ai-assistant-change-body" });
    renderDiff(body, change.diff);
  }

  if (canApplyChange(change)) {
    const buttons = details.createDiv({ cls: "ai-assistant-change-actions" });
    addButton(buttons, "Accept", () => actions.accept(change), { primary: true });
    addButton(buttons, "Reject", () => actions.reject(change));
  } else if (canUndoChange(change)) {
    const buttons = details.createDiv({ cls: "ai-assistant-change-actions" });
    addButton(buttons, "Undo", () => actions.undo(change));
  }
}

function renderSummary(details: HTMLElement, change: FileChange): void {
  const summary = details.createEl("summary", {
    cls: "ai-assistant-change-summary",
  });

  const kind = change.kind ?? "edit";

  summary.createSpan({
    cls: "ai-assistant-change-path",
    text: change.fromPath
      ? `${change.fromPath} → ${change.path}`
      : change.path,
  });

  const kindLabel = getChangeKindLabel(kind);

  if (kindLabel) {
    summary.createSpan({
      cls: "ai-assistant-change-kind",
      text: kindLabel,
    });
  }

  if (change.binary || change.files?.some((file) => file.binary)) {
    summary.createSpan({
      cls: "ai-assistant-change-kind",
      text: "binary",
    });
  }

  if (kind === "delete-folder" || kind === "duplicate-folder") {
    const fileCount = change.files?.length ?? 0;

    if (fileCount > 0) {
      const stats = summary.createSpan({
        cls: "ai-assistant-change-stats",
      });

      stats.createSpan({
        cls: `ai-assistant-change-stat ${kind === "delete-folder" ? "removed" : "added"}`,
        text: `${fileCount} file${fileCount === 1 ? "" : "s"}`,
      });
    }
  } else if (
    kind !== "create-folder" &&
    kind !== "move-file" &&
    kind !== "move-folder" &&
    !change.binary
  ) {
    const stats = summary.createSpan({
      cls: "ai-assistant-change-stats",
    });

    stats.createSpan({
      cls: "ai-assistant-change-stat added",
      text: `+${change.additions}`,
    });
    stats.createSpan({
      cls: "ai-assistant-change-stat removed",
      text: `-${change.deletions}`,
    });
  }

  if (change.status !== "pending") {
    const statusLabel =
      change.status === "accepted"
        ? "Accepted"
        : change.status === "reverted"
          ? "Reverted"
          : "Rejected";

    summary.createSpan({
      cls: `ai-assistant-change-status ${change.status}`,
      text: statusLabel,
    });
  }
}

function getChangeKindLabel(kind: FileChangeKind): string | null {
  switch (kind) {
    case "create":
      return "new file";
    case "delete":
      return "deleted";
    case "create-folder":
      return "new folder";
    case "delete-folder":
      return "delete folder";
    case "move-file":
      return "move/rename";
    case "move-folder":
      return "move/rename folder";
    case "duplicate-file":
      return "duplicate";
    case "duplicate-folder":
      return "duplicate folder";
    default:
      return null;
  }
}

function renderDiff(container: HTMLElement, diff: string): void {
  let inHunk = false;

  for (const line of diff.split("\n")) {
    if (!inHunk) {
      if (!line.startsWith("@@")) {
        continue;
      }

      inHunk = true;
    }

    let cls = "context";

    if (line.startsWith("@@")) {
      cls = "hunk";
    } else if (line.startsWith("+")) {
      cls = "added";
    } else if (line.startsWith("-")) {
      cls = "removed";
    }

    container.createDiv({
      cls: `ai-assistant-diff-line ${cls}`,
      text: line || " ",
    });
  }
}
