import { describe, expect, it, vi } from "vitest";
import { applyFileChange } from "../src/agent/change-actions";
import { createMoveChange } from "../src/agent/diff";
import { FileEditStaging } from "../src/agent/file-edit-staging";
import { executeFileTool } from "../src/agent/file-tools";
import { VaultIndex } from "../src/agent/vault-index";
import { createTestVault } from "./helpers/vault";

describe("vault path protection", () => {
  function setup() {
    const fixture = createTestVault({
      "System/Profiles/Secrets.md": "private token",
      "System/Profiles Archive/Public.md": "public token",
    });
    const app = {
      ...fixture.app,
      vault: { ...fixture.app.vault, configDir: "System/Profiles" },
    };
    const staging = new FileEditStaging(app);
    const index = new VaultIndex(app);
    const call = (name: string, args: Record<string, unknown>) =>
      executeFileTool({ id: "test", name, arguments: JSON.stringify(args) }, staging, index);
    return { app, staging, index, call };
  }

  it("excludes a custom config directory from reads, listings, search and references", async () => {
    const { app, index, call } = setup();
    const read = vi.spyOn(app.vault, "read");
    const path = "System/Profiles/Secrets.md";

    expect(await call("read_file", { path })).toContain("protected system path");
    expect(await call("read_file", { path: path.toUpperCase() })).toContain("protected system path");
    expect(await call("list_files", { path: "System/Profiles" })).toContain("protected system path");
    expect(index.listFolder("System").entries.map((entry) => entry.path))
      .toEqual(["System/Profiles Archive"]);
    expect((await index.search("token")).results.map((result) => result.path))
      .toEqual(["System/Profiles Archive/Public.md"]);
    expect(index.findReference("private token")).toBeNull();
    expect(read.mock.calls.map(([file]) => file.path)).not.toContain(path);
  });

  it("rejects folder operations that would touch the protected subtree", async () => {
    const { app, staging, call } = setup();
    const read = vi.spyOn(app.vault, "read");
    expect(await call("move_folder", { path: "System", new_path: "Other" }))
      .toContain("protected system path");
    expect(await call("duplicate_folder", { path: "System", new_path: "Copy" }))
      .toContain("Protected snapshot entry");
    const restored = createMoveChange("Other", "System", "move-folder");
    expect((await applyFileChange(app, restored)).ok).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(staging.getChanges()).toEqual([]);
  });
});
