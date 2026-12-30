import type { App } from "obsidian";
import type { StagedChanges } from "./staged-changes";

export interface StagingContext {
  app: App;
  staged: StagedChanges;
  maxSnapshotBytes: number;
}

export function textBytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function base64Bytes(value: string): number {
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return Math.floor((value.length * 3) / 4) - padding;
}

export function snapshotLimitError(context: StagingContext, path: string): string {
  const limitKb = Math.max(1, Math.round(context.maxSnapshotBytes / 1024));
  return `Snapshot for ${path} exceeds the limit of ${limitKb} KB. Increase the snapshot limit in AI Assistant settings or use Obsidian for this operation.`;
}
