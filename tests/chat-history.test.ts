import { describe, expect, it, vi } from "vitest";
import { ChatHistoryStore } from "../src/history/chat-history-store";

function createStorageApp() {
  const storage: Record<string, unknown> = {};
  const app = {
    loadLocalStorage(key: string) {
      return storage[key]
        ? JSON.parse(JSON.stringify(storage[key]))
        : null;
    },
    saveLocalStorage(key: string, value: unknown) {
      storage[key] = JSON.parse(JSON.stringify(value));
    },
  } as any;

  return { app, storage };
}

describe("ChatHistoryStore", () => {
  it("stores sessions, messages and the active chat", () => {
    const { app } = createStorageApp();
    const store = new ChatHistoryStore(app);
    const session = store.createSession();

    store.appendMessage(session.id, {
      role: "user",
      text: "Hello   history world",
    });
    store.appendMessage(session.id, {
      role: "assistant",
      text: "Hi there",
    });
    store.flush();

    const restored = new ChatHistoryStore(app);
    const active = restored.getActiveSession();

    expect(session.title).toBe("Hello history world");
    expect(active?.messages).toHaveLength(2);
    expect(restored.getSessions()).toHaveLength(1);
    expect(restored.getActiveId()).toBe(session.id);
  });

  it("persists file change cards and status updates", () => {
    const { app } = createStorageApp();
    const store = new ChatHistoryStore(app);
    const session = store.createSession();

    store.appendMessage(session.id, {
      role: "assistant",
      text: "Done",
      changes: [
        {
          path: "Notes/A.md",
          diff: "@@ -1 +1 @@\n-old\n+new",
          additions: 1,
          deletions: 1,
          status: "pending",
          before: "old",
          after: "new",
        },
      ],
    });
    store.flush();

    const restored = new ChatHistoryStore(app);
    const change = restored.getActiveSession()?.messages[0].changes?.[0];
    expect(change?.status).toBe("pending");
    expect(change?.before).toBe("old");

    if (change) {
      change.status = "accepted";
      delete change.before;
      delete change.after;
    }

    restored.markDirty();
    restored.flush();

    const afterAccept = new ChatHistoryStore(app)
      .getActiveSession()
      ?.messages[0].changes?.[0];
    expect(afterAccept?.status).toBe("accepted");
    expect(afterAccept?.before).toBeUndefined();

    if (change) {
      change.status = "reverted";
      restored.markDirty();
      restored.flush();
    }

    const afterRevert = new ChatHistoryStore(app)
      .getActiveSession()
      ?.messages[0].changes?.[0];
    expect(afterRevert?.status).toBe("reverted");
  });

  it("drops images and keeps text when storage is full", () => {
    const storage: Record<string, unknown> = {};
    const warnings: string[] = [];
    const app = {
      loadLocalStorage(key: string) {
        return storage[key]
          ? JSON.parse(JSON.stringify(storage[key]))
          : null;
      },
      saveLocalStorage(key: string, value: unknown) {
        const json = JSON.stringify(value);

        if (json.includes("data:image")) {
          throw new Error("QuotaExceededError");
        }

        storage[key] = JSON.parse(json);
      },
    } as any;

    const store = new ChatHistoryStore(app, (message) =>
      warnings.push(message),
    );
    const session = store.createSession();
    store.appendMessage(session.id, {
      role: "user",
      text: "Describe this",
      images: ["data:image/png;base64,AAAA"],
    });
    store.flush();

    const saved = storage["ai-assistant-chat-history"] as any;
    expect(saved.sessions[0].messages[0].text).toBe("Describe this");
    expect(saved.sessions[0].messages[0].images).toBeUndefined();
    expect(warnings).toHaveLength(1);
  });

  it("preserves live sessions if writing trimmed history fails", () => {
    const { app } = createStorageApp();
    const warn = vi.fn();
    const store = new ChatHistoryStore(app, warn, () => 500);
    const old = store.createSession();
    store.appendMessage(old.id, { role: "user", text: "x".repeat(600) });
    const current = store.createSession();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(app, "saveLocalStorage").mockImplementationOnce(() => {
      throw new Error("Storage unavailable");
    });

    try {
      store.flush();
      expect(store.getSession(old.id)).toBe(old);
      expect(store.getActiveSession()).toBe(current);
      expect(warn).toHaveBeenCalledExactlyOnceWith("Could not save chat history.");

      store.flush();
      expect(store.getSession(old.id)).toBeUndefined();
      expect(new ChatHistoryStore(app).getActiveId()).toBe(current.id);
    } finally {
      log.mockRestore();
    }
  });

  it("saves attachments again once history fits the configured limit", () => {
    const { app } = createStorageApp();
    let limit = 500;
    const store = new ChatHistoryStore(app, undefined, () => limit);
    const session = store.createSession();
    const images = ["data:image/png;base64," + "A".repeat(600)];
    store.appendMessage(session.id, { role: "user", text: "Image", images });

    store.flush();
    expect(new ChatHistoryStore(app).getActiveSession()?.messages[0].images)
      .toBeUndefined();
    expect(session.messages[0].images).toEqual(images);

    limit = 2000;
    store.flush();
    expect(new ChatHistoryStore(app).getActiveSession()?.messages[0].images)
      .toEqual(images);
  });

  it("keeps the active chat and fits UTF-8 history at the exact byte limit", () => {
    const { app, storage } = createStorageApp();
    let limit = 10000;
    const store = new ChatHistoryStore(app, undefined, () => limit);
    const active = store.createSession();
    store.appendMessage(active.id, { role: "user", text: "Meeting notes!" });
    const recent = store.createSession();
    store.appendMessage(recent.id, { role: "user", text: "📚" });
    store.setActive(active.id);
    store.flush();
    const expected = storage["ai-assistant-chat-history"];
    limit = new TextEncoder().encode(JSON.stringify(expected)).byteLength;

    const stale = store.createSession();
    store.appendMessage(stale.id, { role: "user", text: "Previous chat notes" });
    stale.updatedAt = 1;
    store.setActive(active.id);
    store.flush();
    expect(storage["ai-assistant-chat-history"]).toEqual(expected);
  });

  it("trims oldest chats when history exceeds the size limit", () => {
    const { app } = createStorageApp();
    const warnings: string[] = [];
    const store = new ChatHistoryStore(
      app,
      (message) => warnings.push(message),
      () => 2000,
    );
    const sessions = [];

    for (let index = 0; index < 6; index += 1) {
      const session = store.createSession();
      store.appendMessage(session.id, {
        role: "user",
        text: `${index} ${"x".repeat(300)}`,
      });
      session.updatedAt = index + 1;
      sessions.push(session);
    }

    store.flush();

    const saved = store.getSessions();
    expect(saved.length).toBeLessThan(6);
    expect(saved.some((session) => session.id === sessions[0].id)).toBe(false);
    expect(saved.some((session) => session.id === sessions[5].id)).toBe(true);
    expect(warnings.some((warning) => warning.includes("oldest chat"))).toBe(
      true,
    );
  });

  it("persists folder deletion snapshots", () => {
    const { app } = createStorageApp();
    const store = new ChatHistoryStore(app);
    const session = store.createSession();

    store.appendMessage(session.id, {
      role: "assistant",
      text: "Delete folder",
      changes: [
        {
          path: "Folder",
          kind: "delete-folder",
          diff: "@@ delete folder Folder\n- Folder/A.md\n",
          additions: 0,
          deletions: 1,
          status: "pending",
          files: [{ path: "Folder/A.md", content: "A" }],
          folders: ["Folder"],
        },
      ],
    });
    store.flush();

    const change = new ChatHistoryStore(app)
      .getActiveSession()
      ?.messages[0].changes?.[0];

    expect(change?.kind).toBe("delete-folder");
    expect(change?.files?.[0]).toEqual({
      path: "Folder/A.md",
      content: "A",
    });
    expect(change?.folders).toEqual(["Folder"]);
  });

  it("persists pasted file references and uses them for the title", () => {
    const { app } = createStorageApp();
    const store = new ChatHistoryStore(app);
    const session = store.createSession();

    store.appendMessage(session.id, {
      role: "user",
      text: "",
      references: [
        {
          path: "Notes/A.md",
          name: "A.md",
          startLine: 1,
          endLine: 3,
          text: "alpha\nbeta",
        },
      ],
    });
    store.flush();

    const active = new ChatHistoryStore(app).getActiveSession();

    expect(active?.title).toBe("A.md");
    expect(active?.messages[0].references).toEqual([
      {
        path: "Notes/A.md",
        name: "A.md",
        startLine: 1,
        endLine: 3,
        text: "alpha\nbeta",
      },
    ]);
  });

  it("persists chat summary metadata", () => {
    const { app } = createStorageApp();
    const store = new ChatHistoryStore(app);
    const session = store.createSession();

    session.summary = "## Summary\n- Point";
    session.summaryPath = "AI Assistant Chats/Test - abc.md";
    store.markDirty();
    store.flush();

    const restored = new ChatHistoryStore(app).getActiveSession();

    expect(restored?.summary).toBe("## Summary\n- Point");
    expect(restored?.summaryPath).toBe(
      "AI Assistant Chats/Test - abc.md",
    );
  });

  it("ignores malformed stored history", () => {
    const { app, storage } = createStorageApp();
    storage["ai-assistant-chat-history"] = {
      activeId: "missing",
      sessions: [{ id: "bad" }],
    };

    const store = new ChatHistoryStore(app);
    expect(store.getSessions()).toEqual([]);
    expect(store.getActiveId()).toBeNull();
  });
});
