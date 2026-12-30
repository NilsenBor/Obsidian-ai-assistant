import { describe, expect, it } from "vitest";
import {
  applyFileChange,
  applyPendingChanges,
  undoFileChange,
} from "../src/agent/change-actions";
import {
  createFileChange,
  createFolderChange,
  createMoveChange,
} from "../src/agent/diff";
import { executeFileTool } from "../src/agent/file-tools";
import { FileEditStaging } from "../src/agent/file-edit-staging";
import { createTestVault } from "./helpers/vault";

describe("file change actions", () => {
  it("keeps the proposal state unchanged on invalid transitions and conflicts", async () => {
    const { app, files } = createTestVault({ "Note.md": "old" });
    const change = createFileChange("Note.md", "old", "new");

    expect((await undoFileChange(app, change)).ok).toBe(false);
    expect(change.status).toBe("pending");
    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect((await applyFileChange(app, change)).ok).toBe(false);

    files.set("Note.md", "manual edit");
    expect((await undoFileChange(app, change)).ok).toBe(false);
    expect(change.status).toBe("accepted");
    expect(files.get("Note.md")).toBe("manual edit");
  });

  it("applies and undoes an edit with a conflict check", async () => {
    const { app } = createTestVault({ "Notes/A.md": "old" });
    const change = createFileChange("Notes/A.md", "old", "new");

    const applied = await applyFileChange(app, change);
    expect(applied.ok).toBe(true);
    expect(change.status).toBe("accepted");
    expect(await app.vault.read(app.vault.getAbstractFileByPath("Notes/A.md"))).toBe(
      "new",
    );

    const undone = await undoFileChange(app, change);
    expect(undone.ok).toBe(true);
    expect(change.status).toBe("pending");
    expect(await app.vault.read(app.vault.getAbstractFileByPath("Notes/A.md"))).toBe(
      "old",
    );

    const file = app.vault.getAbstractFileByPath("Notes/A.md");
    await app.vault.modify(file, "external change");
    const conflict = await applyFileChange(app, change);
    expect(conflict.ok).toBe(false);
    expect(conflict.message).toContain("changed since this proposal");
  });

  it("creates and removes a file", async () => {
    const { app, files } = createTestVault();
    const change = createFileChange("New/Note.md", "", "Hello", "create");

    const applied = await applyFileChange(app, change);
    expect(applied.ok).toBe(true);
    expect(files.get("New/Note.md")).toBe("Hello");

    const undone = await undoFileChange(app, change);
    expect(undone.ok).toBe(true);
    expect(files.has("New/Note.md")).toBe(false);
    expect(change.status).toBe("pending");
  });

  it("deletes and restores a file", async () => {
    const { app, files } = createTestVault({ "Notes/A.md": "Old content" });
    const change = createFileChange(
      "Notes/A.md",
      "Old content",
      "",
      "delete",
    );

    const applied = await applyFileChange(app, change);
    expect(applied.ok).toBe(true);
    expect(files.has("Notes/A.md")).toBe(false);

    const undone = await undoFileChange(app, change);
    expect(undone.ok).toBe(true);
    expect(files.get("Notes/A.md")).toBe("Old content");
    expect(change.status).toBe("pending");
  });

  it("creates and removes a folder", async () => {
    const { app } = createTestVault();
    const change = createFolderChange("Projects/New", "create-folder");

    const applied = await applyFileChange(app, change);
    expect(applied.ok).toBe(true);
    expect(app.vault.getAbstractFileByPath("Projects/New")).not.toBeNull();

    const undone = await undoFileChange(app, change);
    expect(undone.ok).toBe(true);
    expect(app.vault.getAbstractFileByPath("Projects/New")).toBeNull();
    expect(change.status).toBe("pending");
  });

  it("deletes and restores a folder with its contents", async () => {
    const { app, files } = createTestVault({
      "Folder/A.md": "A",
      "Folder/Sub/B.md": "B",
    });
    const staging = new FileEditStaging(app);
    await executeFileTool(
      {
        id: "call-1",
        name: "delete_folder",
        arguments: JSON.stringify({ path: "Folder", recursive: true }),
      },
      staging,
    );
    const change = staging.getChanges()[0];

    const applied = await applyFileChange(app, change);
    expect(applied.ok).toBe(true);
    expect(files.has("Folder/A.md")).toBe(false);
    expect(app.vault.getAbstractFileByPath("Folder")).toBeNull();

    const undone = await undoFileChange(app, change);
    expect(undone.ok).toBe(true);
    expect(files.get("Folder/A.md")).toBe("A");
    expect(files.get("Folder/Sub/B.md")).toBe("B");
    expect(app.vault.getAbstractFileByPath("Folder/Sub")).not.toBeNull();
    expect(change.status).toBe("pending");
  });

  it("refuses to delete a folder that changed after the proposal", async () => {
    const { app, files } = createTestVault({ "Folder/A.md": "A" });
    const staging = new FileEditStaging(app);
    await executeFileTool(
      {
        id: "call-1",
        name: "delete_folder",
        arguments: JSON.stringify({ path: "Folder", recursive: true }),
      },
      staging,
    );
    const change = staging.getChanges()[0];
    files.set("Folder/A.md", "changed after proposal");

    const result = await applyFileChange(app, change);
    expect(result.ok).toBe(false);
    expect(result.message).toContain("changed since this proposal");
    expect(files.get("Folder/A.md")).toBe("changed after proposal");
  });

  it("moves and restores a file", async () => {
    const { app, files } = createTestVault({ "Notes/A.md": "A" });
    const change = createMoveChange(
      "Archive/A.md",
      "Notes/A.md",
      "move-file",
    );

    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.has("Notes/A.md")).toBe(false);
    expect(files.get("Archive/A.md")).toBe("A");

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.get("Notes/A.md")).toBe("A");
    expect(files.has("Archive/A.md")).toBe(false);
    expect(change.status).toBe("pending");
  });

  it("moves and restores a folder with its contents", async () => {
    const { app, files } = createTestVault({ "Folder/A.md": "A" });
    const change = createMoveChange(
      "Archive/Folder",
      "Folder",
      "move-folder",
    );

    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.has("Folder/A.md")).toBe(false);
    expect(files.get("Archive/Folder/A.md")).toBe("A");

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.get("Folder/A.md")).toBe("A");
    expect(files.has("Archive/Folder/A.md")).toBe(false);
  });

  it("duplicates and removes a file", async () => {
    const { app, files } = createTestVault({ "Notes/A.md": "A" });
    const change = createFileChange(
      "Notes/A copy.md",
      "",
      "A",
      "duplicate-file",
      "Notes/A.md",
    );

    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.get("Notes/A.md")).toBe("A");
    expect(files.get("Notes/A copy.md")).toBe("A");

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.has("Notes/A copy.md")).toBe(false);
    expect(change.status).toBe("pending");
  });

  it("duplicates and removes a folder with its contents", async () => {
    const { app, files } = createTestVault({ "Folder/A.md": "A" });
    const staging = new FileEditStaging(app);
    await executeFileTool(
      {
        id: "call-1",
        name: "duplicate_folder",
        arguments: JSON.stringify({
          path: "Folder",
          new_path: "Folder copy",
        }),
      },
      staging,
    );
    const change = staging.getChanges()[0];

    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.get("Folder copy/A.md")).toBe("A");

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.has("Folder copy/A.md")).toBe(false);
    expect(change.status).toBe("pending");
  });

  it("deletes and restores a binary file", async () => {
    const { app, files } = createTestVault({
      "Images/photo.png": "PNGDATA",
    });
    const staging = new FileEditStaging(app);
    await executeFileTool(
      {
        id: "call-1",
        name: "delete_file",
        arguments: JSON.stringify({ path: "Images/photo.png" }),
      },
      staging,
    );
    const change = staging.getChanges()[0];

    expect(change.binary).toBe(true);
    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.has("Images/photo.png")).toBe(false);

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.get("Images/photo.png")).toBe("PNGDATA");
  });

  it("duplicates and removes a binary file", async () => {
    const { app, files } = createTestVault({
      "Images/photo.png": "PNGDATA",
    });
    const staging = new FileEditStaging(app);
    await executeFileTool(
      {
        id: "call-1",
        name: "duplicate_file",
        arguments: JSON.stringify({
          path: "Images/photo.png",
          new_path: "Images/copy.png",
        }),
      },
      staging,
    );
    const change = staging.getChanges()[0];

    expect(change.binary).toBe(true);
    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.get("Images/copy.png")).toBe("PNGDATA");

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.has("Images/copy.png")).toBe(false);
  });

  it("deletes and restores a folder containing binary files", async () => {
    const { app, files } = createTestVault({
      "Assets/photo.png": "PNGDATA",
    });
    const staging = new FileEditStaging(app);
    await executeFileTool(
      {
        id: "call-1",
        name: "delete_folder",
        arguments: JSON.stringify({
          path: "Assets",
          recursive: true,
        }),
      },
      staging,
    );
    const change = staging.getChanges()[0];

    expect(change.files?.[0].binary).toBe(true);
    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.has("Assets/photo.png")).toBe(false);

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.get("Assets/photo.png")).toBe("PNGDATA");
  });

  it("duplicates and removes a folder containing binary files", async () => {
    const { app, files } = createTestVault({
      "Assets/photo.png": "PNGDATA",
    });
    const staging = new FileEditStaging(app);
    await executeFileTool(
      {
        id: "call-1",
        name: "duplicate_folder",
        arguments: JSON.stringify({
          path: "Assets",
          new_path: "Assets copy",
        }),
      },
      staging,
    );
    const change = staging.getChanges()[0];

    expect(change.files?.[0].binary).toBe(true);
    expect((await applyFileChange(app, change)).ok).toBe(true);
    expect(files.get("Assets copy/photo.png")).toBe("PNGDATA");

    expect((await undoFileChange(app, change)).ok).toBe(true);
    expect(files.has("Assets copy/photo.png")).toBe(false);
  });

  it("applies pending changes in order and skips non-pending changes", async () => {
    const { app, files } = createTestVault({ "A.md": "old" });
    const edit = createFileChange("A.md", "old", "new");
    const created = createFileChange("B.md", "", "B", "create");
    const rejected = createFileChange("C.md", "", "C", "create");
    rejected.status = "rejected";

    const result = await applyPendingChanges(app, [edit, rejected, created]);

    expect(result.applied).toBe(2);
    expect(result.firstError).toBeUndefined();
    expect(files.get("A.md")).toBe("new");
    expect(files.get("B.md")).toBe("B");
    expect(files.has("C.md")).toBe(false);
    expect(edit.status).toBe("accepted");
    expect(created.status).toBe("accepted");
    expect(rejected.status).toBe("rejected");
  });
});
