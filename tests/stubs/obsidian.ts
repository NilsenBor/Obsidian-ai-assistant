export class App {}

export class Component {
  load(): void {}
  unload(): void {}
}

export class ItemView {
  app: App | undefined;
  contentEl: HTMLElement = {} as HTMLElement;
  leaf: unknown;
  constructor(leaf?: unknown) {
    this.leaf = leaf;
  }
}

export class Modal {
  app: App | undefined;
  contentEl: HTMLElement = {} as HTMLElement;
  modalEl: HTMLElement = {} as HTMLElement;
  constructor(app?: App) {
    this.app = app;
  }
  onOpen(): void {}
  onClose(): void {}
  close(): void {}
  setTitle(): this {
    return this;
  }
}

export class Plugin {
  app: App;
  manifest: unknown;

  constructor(app: App, manifest: unknown) {
    this.app = app;
    this.manifest = manifest;
  }

  async loadData(): Promise<unknown> {
    return null;
  }

  async saveData(_data: unknown): Promise<void> {}
  addSettingTab(): void {}
  registerView(): void {}
  addRibbonIcon(): void {}
  addCommand(): void {}
  registerEvent(): void {}
}

export class Notice {
  constructor(_message?: string) {}
}

export class PluginSettingTab {
  app: App;
  plugin: unknown;
  containerEl: HTMLElement = {} as HTMLElement;

  constructor(app: App, plugin: unknown) {
    this.app = app;
    this.plugin = plugin;
  }

  display(): void {}
}

export class Setting {
  setName(): this {
    return this;
  }
  setDesc(): this {
    return this;
  }
  setClass(): this {
    return this;
  }
  setHeading(): this {
    return this;
  }
  addText(): this {
    return this;
  }
  addTextArea(): this {
    return this;
  }
  addDropdown(): this {
    return this;
  }
  addToggle(): this {
    return this;
  }
  addButton(): this {
    return this;
  }
}

export class MarkdownRenderer {
  static async render(): Promise<void> {}
}

export function setIcon(): void {}

export class TFile {
  path: string;
  name: string;
  basename: string;
  extension: string;
  stat = { ctime: 0, mtime: 0, size: 0 };

  constructor(path: string) {
    this.path = path;
    this.name = path.split("/").pop() ?? "";
    const dot = this.name.lastIndexOf(".");
    this.extension = dot === -1 ? "" : this.name.slice(dot + 1);
    this.basename = dot === -1 ? this.name : this.name.slice(0, dot);
  }
}

export class TFolder {
  path: string;
  name: string;
  children: Array<TFile | TFolder> = [];

  constructor(path: string) {
    this.path = path;
    this.name = path.split("/").pop() ?? "";
  }

  isRoot(): boolean {
    return this.path === "/";
  }
}

export class MarkdownView extends ItemView {
  file: TFile | null = null;
  editor: any = null;
}

export function normalizePath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+|\/+$/g, "");
}
