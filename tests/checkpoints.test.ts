import { describe, expect, it } from "vitest";
import { applyFileChange } from "../src/agent/change-actions";
import {
  canRestoreCheckpoint,
  restoreCheckpoint,
} from "../src/agent/checkpoints";
import { createFileChange } from "../src/agent/diff";
import type { ChatMessage, ChatSession } from "../src/types";
import { createTestVault } from "./helpers/vault";

function createSession(messages: ChatMessage[]): ChatSession {
  return {
    id: "session",
    title: "Test",
    createdAt: 0,
    updatedAt: 0,
    messages,
  };
}

describe("checkpoints", () => {
  it("restores files to the state before the selected message", async () => {
    const { app } = createTestVault({ "Notes/A.md": "v1" });
    const change1 = createFileChange("Notes/A.md", "v1", "v2");
    const change2 = createFileChange("Notes/A.md", "v2", "v3");

    await applyFileChange(app, change1);
    await applyFileChange(app, change2);

    const firstAssistant: ChatMessage = {
      role: "assistant",
      text: "First",
      changes: [change1],
    };
    const session = createSession([
      { role: "user", text: "First" },
      firstAssistant,
      { role: "user", text: "Second" },
      { role: "assistant", text: "Second", changes: [change2] },
    ]);

    expect(canRestoreCheckpoint(session, firstAssistant)).toBe(true);

    const result = await restoreCheckpoint(app, session, firstAssistant);
    const file = app.vault.getAbstractFileByPath("Notes/A.md");

    expect(result).toMatchObject({ ok: true, reverted: 2, cleared: 0 });
    expect(await app.vault.read(file)).toBe("v1");
    expect(change1.status).toBe("reverted");
    expect(change2.status).toBe("reverted");
    expect(change1.before).toBeUndefined();
    expect(change2.after).toBeUndefined();
  });

  it("restores only changes from the selected message onward", async () => {
    const { app } = createTestVault({ "Notes/A.md": "v1" });
    const change1 = createFileChange("Notes/A.md", "v1", "v2");
    const change2 = createFileChange("Notes/A.md", "v2", "v3");

    await applyFileChange(app, change1);
    await applyFileChange(app, change2);

    const secondAssistant: ChatMessage = {
      role: "assistant",
      text: "Second",
      changes: [change2],
    };
    const session = createSession([
      { role: "user", text: "First" },
      { role: "assistant", text: "First", changes: [change1] },
      { role: "user", text: "Second" },
      secondAssistant,
    ]);

    const result = await restoreCheckpoint(app, session, secondAssistant);
    const file = app.vault.getAbstractFileByPath("Notes/A.md");

    expect(result).toMatchObject({ ok: true, reverted: 1, cleared: 0 });
    expect(await app.vault.read(file)).toBe("v2");
    expect(change1.status).toBe("accepted");
    expect(change2.status).toBe("reverted");
  });

  it("rejects pending changes from the selected message onward", async () => {
    const { app } = createTestVault({ "Notes/A.md": "v1" });
    const applied = createFileChange("Notes/A.md", "v1", "v2");
    const pending = createFileChange("Notes/A.md", "v2", "v3");

    await applyFileChange(app, applied);

    const target: ChatMessage = {
      role: "assistant",
      text: "First",
      changes: [applied],
    };
    const session = createSession([
      { role: "user", text: "First" },
      target,
      { role: "user", text: "Second" },
      { role: "assistant", text: "Second", changes: [pending] },
    ]);

    const result = await restoreCheckpoint(app, session, target);
    const file = app.vault.getAbstractFileByPath("Notes/A.md");

    expect(result).toMatchObject({ ok: true, reverted: 1, cleared: 1 });
    expect(await app.vault.read(file)).toBe("v1");
    expect(applied.status).toBe("reverted");
    expect(pending.status).toBe("rejected");
    expect(pending.before).toBeUndefined();
  });

  it("rolls back already undone changes when a conflict is hit", async () => {
    const { app, files } = createTestVault({
      "A.md": "a1",
      "B.md": "b1",
    });
    const changeA = createFileChange("A.md", "a1", "a2");
    const changeB = createFileChange("B.md", "b1", "b2");

    await applyFileChange(app, changeA);
    await applyFileChange(app, changeB);
    files.set("A.md", "manual change");

    const target: ChatMessage = {
      role: "assistant",
      text: "First",
      changes: [changeA],
    };
    const session = createSession([
      { role: "user", text: "First" },
      target,
      { role: "user", text: "Second" },
      { role: "assistant", text: "Second", changes: [changeB] },
    ]);

    const result = await restoreCheckpoint(app, session, target);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("changed since this was applied");
    expect(files.get("A.md")).toBe("manual change");
    expect(files.get("B.md")).toBe("b2");
    expect(changeA.status).toBe("accepted");
    expect(changeB.status).toBe("accepted");
  });

  it("does not offer a restore when no change has been applied", () => {
    const change = createFileChange("A.md", "a1", "a2");
    const target: ChatMessage = {
      role: "assistant",
      text: "Pending",
      changes: [change],
    };
    const session = createSession([
      { role: "user", text: "Pending" },
      target,
    ]);

    expect(canRestoreCheckpoint(session, target)).toBe(false);
  });
});
