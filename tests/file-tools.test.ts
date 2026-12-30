import { describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { executeFileTool } from "../src/agent/file-tools";
import { FileEditStaging } from "../src/agent/file-edit-staging";
import { FILE_TOOLS } from "../src/agent/file-tool-definitions";
import type { ToolCall } from "../src/types";
import { VaultIndex } from "../src/agent/vault-index";
import { createTestVault } from "./helpers/vault";

function createApp(files: Record<string, string>) {
  return {
    vault: {
      getAbstractFileByPath(path: string) {
        return path in files ? new TFile(path) : null;
      },
      async read(file: TFile) {
        return files[file.path];
      },
      async modify(file: TFile, content: string) {
        files[file.path] = content;
      },
    },
  } as any;
}

function call(name: string, args: unknown): ToolCall {
  return {
    id: "call-1",
    name,
    arguments: JSON.stringify(args),
  };
}

describe("file tools", () => {
  it("exposes file tools", () => {
    expect(FILE_TOOLS.map((tool) => tool.name)).toEqual([
      "read_file",
      "search_vault",
      "list_files",
      "edit_file",
      "create_file",
      "create_folder",
      "delete_file",
      "delete_folder",
      "move_file",
      "move_folder",
      "duplicate_file",
      "duplicate_folder",
    ]);
  });

  it("reads a file and stages an edit without touching the vault", async () => {
    const files = {
      "Notes/A.md": "Hello world\nSecond line",
    };
    const app = createApp(files);
    const staging = new FileEditStaging(app);

    const content = await executeFileTool(
      call("read_file", { path: "Notes/A.md" }),
      staging,
    );
    expect(content).toBe("Hello world\nSecond line");

    const result = await executeFileTool(
      call("edit_file", {
        path: "Notes/A.md",
        old_string: "world",
        new_string: "agent",
      }),
      staging,
    );
    expect(result).toContain("Edit staged");

    const changes = staging.getChanges();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      path: "Notes/A.md",
      additions: 1,
      deletions: 1,
      status: "pending",
      before: "Hello world\nSecond line",
      after: "Hello agent\nSecond line",
    });
    expect(changes[0].diff).toContain("-Hello world");
    expect(changes[0].diff).toContain("+Hello agent");
    expect(files["Notes/A.md"]).toBe("Hello world\nSecond line");
  });

  it("rejects ambiguous and missing replacements", async () => {
    const files = {
      "Notes/A.md": "Same Same",
    };
    const staging = new FileEditStaging(createApp(files));

    const ambiguous = await executeFileTool(
      call("edit_file", {
        path: "Notes/A.md",
        old_string: "Same",
        new_string: "Different",
      }),
      staging,
    );
    expect(ambiguous).toContain("appears 2 times");

    const replaced = await executeFileTool(
      call("edit_file", {
        path: "Notes/A.md",
        old_string: "Same",
        new_string: "Different",
        replace_all: true,
      }),
      staging,
    );
    expect(replaced).toContain("Edit staged");
    expect(staging.getChanges()[0].after).toBe("Different Different");
  });

  it("reports binary metadata and rejects text editing", async () => {
    const { app } = createTestVault({ "image.png": "binary-data" });
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(
        call("read_file", { path: "../secret.md" }),
        staging,
      ),
    ).toContain("invalid file path");
    expect(
      await executeFileTool(
        call("read_file", { path: "Notes/Missing.md" }),
        staging,
      ),
    ).toContain("file not found");

    const metadata = await executeFileTool(
      call("read_file", { path: "image.png" }),
      staging,
    );
    expect(metadata).toContain("Binary file: image.png");
    expect(metadata).toContain("Type: png");
    expect(metadata).toContain("Size:");

    expect(
      await executeFileTool(
        call("edit_file", {
          path: "image.png",
          old_string: "binary",
          new_string: "text",
        }),
        staging,
      ),
    ).toContain("cannot be edited as text");

    expect(
      await executeFileTool(
        { id: "call-1", name: "read_file", arguments: "not json" },
        staging,
      ),
    ).toContain("valid JSON");
  });

  it("stages new files and allows editing them before approval", async () => {
    const { app } = createTestVault();
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(
        call("create_file", {
          path: "New/Note.md",
          content: "Hello\nWorld",
        }),
        staging,
      ),
    ).toContain("staged");

    expect(
      await executeFileTool(
        call("edit_file", {
          path: "New/Note.md",
          old_string: "World",
          new_string: "Vault",
        }),
        staging,
      ),
    ).toContain("staged");

    expect(
      await executeFileTool(call("read_file", { path: "New/Note.md" }), staging),
    ).toBe("Hello\nVault");

    const changes = staging.getChanges();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      kind: "create",
      path: "New/Note.md",
      after: "Hello\nVault",
      status: "pending",
    });
    expect(app.vault.getAbstractFileByPath("New/Note.md")).toBeNull();

    expect(
      await executeFileTool(call("delete_file", { path: "New/Note.md" }), staging),
    ).toContain("staged");
    expect(staging.getChanges()).toHaveLength(0);
  });

  it("stages folder and file creation", async () => {
    const { app } = createTestVault();
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(call("create_folder", { path: "Projects/New" }), staging),
    ).toContain("staged");
    expect(
      await executeFileTool(
        call("create_file", {
          path: "Projects/New/Plan.md",
          content: "Plan",
        }),
        staging,
      ),
    ).toContain("staged");

    const changes = staging.getChanges();
    expect(changes).toHaveLength(2);
    expect(changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "create-folder", path: "Projects/New" }),
        expect.objectContaining({ kind: "create", path: "Projects/New/Plan.md" }),
      ]),
    );
    expect(app.vault.getAbstractFileByPath("Projects")).toBeNull();
  });

  it("stages file deletion without removing it", async () => {
    const { app, files } = createTestVault({ "Notes/A.md": "Old content" });
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(call("delete_file", { path: "Notes/A.md" }), staging),
    ).toContain("staged");
    expect(
      await executeFileTool(call("read_file", { path: "Notes/A.md" }), staging),
    ).toContain("file not found");

    const changes = staging.getChanges();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      kind: "delete",
      path: "Notes/A.md",
      before: "Old content",
      status: "pending",
    });
    expect(files.get("Notes/A.md")).toBe("Old content");
  });

  it("stages empty and recursive folder deletion", async () => {
    const { app, files } = createTestVault(
      {
        "Folder/A.md": "A",
        "Folder/Sub/B.md": "B",
      },
      ["Empty"],
    );
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(call("delete_folder", { path: "Folder" }), staging),
    ).toContain("not empty");
    expect(
      await executeFileTool(
        call("delete_folder", { path: "Folder", recursive: true }),
        staging,
      ),
    ).toContain("staged");
    expect(
      await executeFileTool(call("delete_folder", { path: "Empty" }), staging),
    ).toContain("staged");

    const changes = staging.getChanges();
    expect(changes).toHaveLength(2);
    const folderDelete = changes.find((change) => change.path === "Folder");

    expect(folderDelete?.kind).toBe("delete-folder");
    expect(folderDelete?.files?.map((file) => file.path).sort()).toEqual([
      "Folder/A.md",
      "Folder/Sub/B.md",
    ]);
    expect(files.get("Folder/A.md")).toBe("A");
  });

  it("protects internal system paths", async () => {
    const staging = new FileEditStaging(createTestVault().app);

    expect(
      await executeFileTool(
        call("create_file", {
          path: ".obsidian/settings.md",
          content: "x",
        }),
        staging,
      ),
    ).toContain("protected");
  });

  it("searches the vault without dumping file contents", async () => {
    const { app } = createTestVault({
      "Projects/Plan.md": "Project plan details and milestones.",
      "Notes/Other.md": "Unrelated text.",
    });
    const staging = new FileEditStaging(app);
    const index = new VaultIndex(app);

    const result = await executeFileTool(
      call("search_vault", { query: "project plan" }),
      staging,
      index,
    );

    expect(result).toContain("Found 1 match");
    expect(result).toContain("Projects/Plan.md");
    expect(result).toContain("Project plan details");
    expect(result).not.toContain("Unrelated text");
    expect(result.length).toBeLessThan(1000);
  });

  it("lists folder contents", async () => {
    const { app } = createTestVault(
      { "Notes/A.md": "A" },
      ["Notes"],
    );
    const staging = new FileEditStaging(app);
    const index = new VaultIndex(app);

    const result = await executeFileTool(
      call("list_files", { path: "Notes" }),
      staging,
      index,
    );

    expect(result).toContain("Folder Notes (1 item)");
    expect(result).toContain("[file] A.md");
  });

  it("pages through large files", async () => {
    const content = Array.from(
      { length: 250 },
      (_, index) => `line ${index + 1}`,
    ).join("\n");
    const { app } = createTestVault({ "Large.md": content });
    const staging = new FileEditStaging(app);

    const first = await executeFileTool(
      call("read_file", { path: "Large.md" }),
      staging,
    );

    expect(first).toContain("Lines 1-200 of 250");
    expect(first).toContain("line 1");
    expect(first).not.toContain("line 201");

    const second = await executeFileTool(
      call("read_file", {
        path: "Large.md",
        start_line: 201,
        max_lines: 100,
      }),
      staging,
    );

    expect(second).toContain("Lines 201-250 of 250");
    expect(second).toContain("line 250");
  });

  it("stages moving and renaming files and folders", async () => {
    const { app } = createTestVault({
      "Notes/A.md": "A",
      "Folder/B.md": "B",
    });
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(
        call("move_file", {
          path: "Notes/A.md",
          new_path: "Archive/A-renamed.md",
        }),
        staging,
      ),
    ).toContain("staged");
    expect(
      await executeFileTool(
        call("move_folder", {
          path: "Folder",
          new_path: "Archive/Folder moved",
        }),
        staging,
      ),
    ).toContain("staged");

    const changes = staging.getChanges();
    expect(changes).toHaveLength(2);
    expect(changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "move-file",
          fromPath: "Notes/A.md",
          path: "Archive/A-renamed.md",
        }),
        expect.objectContaining({
          kind: "move-folder",
          fromPath: "Folder",
          path: "Archive/Folder moved",
        }),
      ]),
    );
    expect(app.vault.getAbstractFileByPath("Notes/A.md")).not.toBeNull();
    expect(app.vault.getAbstractFileByPath("Archive/A-renamed.md")).toBeNull();
  });

  it("stages duplicating files and folders", async () => {
    const { app } = createTestVault({
      "Notes/A.md": "A",
      "Folder/B.md": "B",
    });
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(
        call("duplicate_file", {
          path: "Notes/A.md",
          new_path: "Notes/A copy.md",
        }),
        staging,
      ),
    ).toContain("staged");
    expect(
      await executeFileTool(
        call("duplicate_folder", {
          path: "Folder",
          new_path: "Folder copy",
        }),
        staging,
      ),
    ).toContain("staged");

    const changes = staging.getChanges();
    expect(changes).toHaveLength(2);

    const fileChange = changes.find((change) => change.kind === "duplicate-file");
    expect(fileChange).toMatchObject({
      path: "Notes/A copy.md",
      fromPath: "Notes/A.md",
      after: "A",
    });

    const folderChange = changes.find(
      (change) => change.kind === "duplicate-folder",
    );
    expect(folderChange).toMatchObject({
      path: "Folder copy",
      fromPath: "Folder",
    });
    expect(folderChange?.files).toEqual([
      { path: "Folder copy/B.md", content: "B" },
    ]);
    expect(folderChange?.folders).toEqual(["Folder copy"]);
    expect(app.vault.getAbstractFileByPath("Notes/A copy.md")).toBeNull();
    expect(app.vault.getAbstractFileByPath("Folder copy")).toBeNull();
  });

  it("rejects invalid move and duplicate destinations", async () => {
    const { app } = createTestVault({
      "Folder/B.md": "B",
      "Notes/A.md": "A",
    });
    const staging = new FileEditStaging(app);

    expect(
      await executeFileTool(
        call("move_folder", {
          path: "Folder",
          new_path: "Folder/Inside",
        }),
        staging,
      ),
    ).toContain("into itself");
    expect(
      await executeFileTool(
        call("duplicate_file", {
          path: "Notes/A.md",
          new_path: "Folder/B.md",
        }),
        staging,
      ),
    ).toContain("Destination already exists");
    expect(
      await executeFileTool(
        call("duplicate_folder", {
          path: "Folder",
          new_path: "Folder/Inside",
        }),
        staging,
      ),
    ).toContain("into itself");
  });

  it("rejects file snapshots above the configured limit", async () => {
    const { app } = createTestVault({
      "A.md": "small",
      "photo.png": "x".repeat(100),
    });
    const staging = new FileEditStaging(app, 32);

    const created = await staging.createFile("Big.md", "x".repeat(100));
    expect(created.ok).toBe(false);
    expect(created.ok ? "" : created.error).toContain("exceeds the limit");

    const edited = await staging.applyEdit("A.md", "small", "x".repeat(100), false);
    expect(edited.ok).toBe(false);
    expect(edited.ok ? "" : edited.error).toContain("exceeds the limit");

    const deleted = await staging.deleteFile("photo.png");
    expect(deleted.ok).toBe(false);
    expect(deleted.ok ? "" : deleted.error).toContain("exceeds the limit");

    const duplicated = await staging.duplicateFile("photo.png", "copy.png");
    expect(duplicated.ok).toBe(false);
    expect(duplicated.ok ? "" : duplicated.error).toContain("exceeds the limit");
    expect(staging.getChanges()).toEqual([]);
  });

  it("shares the snapshot budget across nested folders before reading attachments", async () => {
    const { app } = createTestVault({
      "Notes/A.md": "ёж",
      "Notes/Media/photo.png": "12345",
    });
    const readBinary = vi.spyOn(app.vault, "readBinary");
    const staging = new FileEditStaging(app, 8);

    expect((await staging.deleteFolder("Notes", true)).ok).toBe(false);
    expect((await staging.duplicateFolder("Notes", "Copy")).ok).toBe(false);
    expect(readBinary).not.toHaveBeenCalled();
    expect(staging.getChanges()).toEqual([]);
  });

  it("checks actual content when file metadata understates the size", async () => {
    const { app } = createTestVault({ "Notes/A.md": "a" });
    vi.spyOn(app.vault, "read").mockResolvedValue("longer than expected");
    const staging = new FileEditStaging(app, 4);

    expect((await staging.deleteFolder("Notes", true)).ok).toBe(false);
    expect(staging.getChanges()).toEqual([]);
  });

  it("counts binary bytes without base64 padding at the snapshot limit", async () => {
    const { app } = createTestVault({ "Media/icon.png": "abcd" });
    const file = new FileEditStaging(app, 4);
    const folder = new FileEditStaging(app, 4);

    expect((await file.duplicateFile("Media/icon.png", "copy.png")).ok).toBe(true);
    expect((await folder.duplicateFolder("Media", "Copy")).ok).toBe(true);
  });

  it("rejects folder snapshots above the configured limit", async () => {
    const { app } = createTestVault({
      "Folder/A.md": "x".repeat(20),
      "Folder/B.md": "y".repeat(20),
    });
    const staging = new FileEditStaging(app, 32);

    const deleted = await staging.deleteFolder("Folder", true);
    expect(deleted.ok).toBe(false);
    expect(deleted.ok ? "" : deleted.error).toContain("exceeds the limit");

    const duplicated = await staging.duplicateFolder("Folder", "Folder copy");
    expect(duplicated.ok).toBe(false);
    expect(duplicated.ok ? "" : duplicated.error).toContain("exceeds the limit");
    expect(staging.getChanges()).toEqual([]);
  });
});
