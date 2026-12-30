import { TFile } from "obsidian";
import { arrayBufferToBase64 } from "../utils/binary";

import { type StagingContext } from "./staging-context";

export async function read(context: StagingContext, path: string): Promise<{ exists: boolean; content: string }> {
  if (context.staged.isUnderDeletedFolder(path)) {
    return { exists: false, content: "" };
  }

  const staged = context.staged.files.get(path);

  if (staged) {
    return staged.working === null
      ? { exists: false, content: "" }
      : { exists: true, content: staged.working };
  }

  const file = context.app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) {
    return { exists: false, content: "" };
  }

  const content = await context.app.vault.read(file);

  context.staged.files.set(path, {
    original: content,
    working: content,
  });

  return { exists: true, content };
}

export async function describe(
  context: StagingContext,
  path: string,
): Promise<{
  exists: boolean;
  size: number;
  extension: string;
  mtime: number;
}> {
  if (context.staged.isUnderDeletedFolder(path)) {
    return { exists: false, size: 0, extension: "", mtime: 0 };
  }

  const staged = context.staged.files.get(path);

  if (staged) {
    if (staged.working === null) {
      return { exists: false, size: 0, extension: "", mtime: 0 };
    }

    return {
      exists: true,
      size: new TextEncoder().encode(staged.working).byteLength,
      extension: getExtension(path),
      mtime: 0,
    };
  }

  const file = context.app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) {
    return { exists: false, size: 0, extension: "", mtime: 0 };
  }

  return {
    exists: true,
    size: file.stat?.size ?? 0,
    extension: file.extension || getExtension(path),
    mtime: file.stat?.mtime ?? 0,
  };
}

export async function readBinary(
  context: StagingContext,
  path: string,
): Promise<{ exists: boolean; content: string }> {
  if (context.staged.isUnderDeletedFolder(path)) {
    return { exists: false, content: "" };
  }

  const staged = context.staged.files.get(path);

  if (staged) {
    if (staged.working === null) {
      return { exists: false, content: "" };
    }

    if (staged.binary) {
      return { exists: true, content: staged.working };
    }
  }

  const file = context.app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) {
    return { exists: false, content: "" };
  }

  const buffer = await context.app.vault.readBinary(file);
  return { exists: true, content: arrayBufferToBase64(buffer) };
}

function getExtension(path: string): string {
const name = path.split("/").pop() ?? "";
const dot = name.lastIndexOf(".");
return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}
