import { describe, expect, it } from "vitest";
import { VaultIndex } from "../src/agent/vault-index";
import { createTestVault } from "./helpers/vault";

describe("VaultIndex", () => {
  it("searches text content and binary file names", async () => {
    const { app } = createTestVault({
      "Projects/Plan.md": "The project plan for the new vault.",
      "Notes/Other.md": "Unrelated text.",
      "Archive/Plan old.md": "Old project plan.",
      "Images/photo.png": "project plan in a binary file",
      ".obsidian/config.json": "project plan in a protected file",
    });
    const index = new VaultIndex(app);

    const response = await index.search("project plan");

    expect(response.total).toBe(2);
    expect(response.results.map((result) => result.path)).toContain(
      "Projects/Plan.md",
    );
    expect(response.results.map((result) => result.path)).toContain(
      "Archive/Plan old.md",
    );
    expect(response.results.every((result) => result.path !== "Images/photo.png")).toBe(
      true,
    );
    expect(
      response.results.every(
        (result) => result.path !== ".obsidian/config.json",
      ),
    ).toBe(true);
    expect(response.results[0].snippet).toContain("project plan");

    const byName = await index.search("photo");
    expect(byName.results.map((result) => result.path)).toContain(
      "Images/photo.png",
    );
  });

  it("lists folders and files with folders first", () => {
    const { app } = createTestVault(
      {
        "Notes/A.md": "A",
        "Root note.md": "Root",
        ".obsidian/config.json": "protected",
      },
      ["Projects"],
    );
    const index = new VaultIndex(app);

    const root = index.listFolder();
    expect(root.folderPath).toBe("/");
    expect(root.entries.map((entry) => entry.path)).toEqual([
      "Notes",
      "Projects",
      "Root note.md",
    ]);

    const notes = index.listFolder("Notes");
    expect(notes.entries).toEqual([
      {
        path: "Notes/A.md",
        name: "A.md",
        isFolder: false,
      },
    ]);
  });

  it("updates the index on modify, create and delete", async () => {
    const { app } = createTestVault({ "Notes/A.md": "alpha" });
    const index = new VaultIndex(app);

    expect((await index.search("alpha")).total).toBe(1);

    const file = app.vault.getAbstractFileByPath("Notes/A.md");
    await app.vault.modify(file, "beta");
    await index.onFileChanged(file);

    expect((await index.search("alpha")).total).toBe(0);
    expect((await index.search("beta")).total).toBe(1);

    const created = await app.vault.create("Notes/B.md", "gamma");
    await index.onFileChanged(created);
    expect((await index.search("gamma")).total).toBe(1);

    index.onFileDeleted(created);
    expect((await index.search("gamma")).total).toBe(0);
  });

  it("finds a pasted text reference across the whole vault index", async () => {
    const { app } = createTestVault({
      "Notes/A.md": "alpha\nbeta",
      "Notes/B.md": "gamma\ndelta",
    });
    const index = new VaultIndex(app);

    expect(index.isReady()).toBe(false);
    expect(index.findReference("delta")).toBeNull();

    await index.ensureBuilt();

    expect(index.isReady()).toBe(true);
    expect(index.findReference("delta")).toEqual({
      path: "Notes/B.md",
      name: "B.md",
      startLine: 2,
      endLine: 2,
      text: "delta",
    });
  });
});
