import { describe, expect, it } from "vitest";
import { TFile } from "obsidian";
import {
  FILE_TOOLS,
  FileEditStaging,
  executeFileTool,
} from "../src/agent/file-tools";
import type { ToolCall } from "../src/types";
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
  it("exposes create and delete tools", () => {
    expect(FILE_TOOLS.map((tool) => tool.name)).toEqual([
      "read_file",
      "edit_file",
      "create_file",
      "create_folder",
      "delete_file",
      "delete_folder",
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

  it("rejects invalid paths, missing files and binary files", async () => {
    const staging = new FileEditStaging(createApp({}));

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
    expect(
      await executeFileTool(
        call("read_file", { path: "image.png" }),
        staging,
      ),
    ).toContain("binary file");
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
});
