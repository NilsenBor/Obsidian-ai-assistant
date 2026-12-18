import { describe, expect, it } from "vitest";
import { TFile } from "obsidian";
import {
  FileEditStaging,
  executeFileTool,
} from "../src/agent/file-tools";
import type { ToolCall } from "../src/types";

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
});
