import { TFile, TFolder } from "obsidian";

function parentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

export function createTestVault(
  initialFiles: Record<string, string> = {},
  initialFolders: string[] = [],
) {
  const files = new Map<string, string>(Object.entries(initialFiles));
  const fileObjects = new Map<string, TFile>();
  const folderObjects = new Map<string, TFolder>();
  const root = new TFolder("/");
  folderObjects.set("/", root);

  function getParentFolder(path: string): TFolder | undefined {
    const parent = parentPath(path);
    return parent ? folderObjects.get(parent) : root;
  }

  function removeChild(path: string): void {
    const parent = getParentFolder(path);
    const fileName = path.split("/").pop();

    if (!parent || !fileName) {
      return;
    }

    parent.children = parent.children.filter(
      (child) => child.path !== path && child.name !== fileName,
    );
  }

  function ensureFolderChain(path: string): TFolder | undefined {
    if (!path) {
      return undefined;
    }

    const parts = path.split("/");
    let current = "";
    let folder: TFolder | undefined;

    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const existing = folderObjects.get(current);

      if (existing) {
        folder = existing;
        continue;
      }

      const created = new TFolder(current);
      folderObjects.set(current, created);
      const parent = getParentFolder(current);

      if (parent) {
        parent.children.push(created);
      }

      folder = created;
    }

    return folder;
  }

  function addFile(path: string, content: string): TFile {
    ensureFolderChain(parentPath(path));
    const file = new TFile(path);
    file.stat.size = new TextEncoder().encode(content).byteLength;
    fileObjects.set(path, file);
    files.set(path, content);
    getParentFolder(path)?.children.push(file);
    return file;
  }

  for (const folder of [...initialFolders].sort(
    (left, right) => left.split("/").length - right.split("/").length,
  )) {
    ensureFolderChain(folder);
  }

  for (const [path, content] of files) {
    addFile(path, content);
  }

  function moveFile(file: TFile, newPath: string): void {
    const content = files.get(file.path) ?? "";
    removeChild(file.path);
    files.delete(file.path);
    fileObjects.delete(file.path);
    addFile(newPath, content);
  }

  function moveFolder(folder: TFolder, newPath: string): void {
    const prefix = `${folder.path}/`;
    const movedFiles = [...files.entries()]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, content]) => ({
        path,
        relativePath: path.slice(folder.path.length),
        content,
      }));
    const movedFolders = [...folderObjects.keys()].filter(
      (path) => path === folder.path || path.startsWith(prefix),
    );

    removeChild(folder.path);

    for (const path of movedFolders) {
      folderObjects.delete(path);
    }

    for (const file of movedFiles) {
      files.delete(file.path);
      fileObjects.delete(file.path);
    }

    for (const path of movedFolders) {
      ensureFolderChain(newPath + path.slice(folder.path.length));
    }

    for (const file of movedFiles) {
      addFile(newPath + file.relativePath, file.content);
    }
  }

  const app = {
    fileManager: {
      async renameFile(file: TFile | TFolder, newPath: string) {
        if (file instanceof TFile) {
          moveFile(file, newPath);
        } else {
          moveFolder(file, newPath);
        }
      },
    },
    vault: {
      getRoot() {
        return root;
      },
      getFiles() {
        return [...fileObjects.values()];
      },
      getAbstractFileByPath(path: string) {
        return fileObjects.get(path) ?? folderObjects.get(path) ?? null;
      },
      async read(file: TFile) {
        return files.get(file.path) ?? "";
      },
      async cachedRead(file: TFile) {
        return files.get(file.path) ?? "";
      },
      async readBinary(file: TFile) {
        return new TextEncoder().encode(files.get(file.path) ?? "").buffer;
      },
      async process(file: TFile, update: (current: string) => string) {
        const current = files.get(file.path);
        if (current === undefined) throw new Error("Missing file");
        const next = update(current);
        files.set(file.path, next);
        file.stat.size = new TextEncoder().encode(next).byteLength;
        return next;
      },
      async modify(file: TFile, content: string) {
        files.set(file.path, content);
        file.stat.size = new TextEncoder().encode(content).byteLength;
      },
      async create(path: string, content: string) {
        if (fileObjects.has(path) || folderObjects.has(path)) {
          throw new Error(`File or folder already exists: ${path}`);
        }

        return addFile(path, content);
      },
      async createBinary(path: string, data: ArrayBuffer) {
        if (fileObjects.has(path) || folderObjects.has(path)) {
          throw new Error(`File or folder already exists: ${path}`);
        }

        return addFile(path, new TextDecoder().decode(data));
      },
      async createFolder(path: string) {
        if (fileObjects.has(path) || folderObjects.has(path)) {
          throw new Error(`File or folder already exists: ${path}`);
        }

        ensureFolderChain(parentPath(path));
        const folder = new TFolder(path);
        folderObjects.set(path, folder);
        getParentFolder(path)?.children.push(folder);
        return folder;
      },
      async trash(file: TFile | TFolder) {
        if (file instanceof TFile) {
          files.delete(file.path);
          fileObjects.delete(file.path);
          removeChild(file.path);
          return;
        }

        const prefix = `${file.path}/`;

        for (const path of [...files.keys()]) {
          if (path.startsWith(prefix)) {
            files.delete(path);
            fileObjects.delete(path);
          }
        }

        for (const path of [...folderObjects.keys()]) {
          if (path === file.path || path.startsWith(prefix)) {
            folderObjects.delete(path);
          }
        }

        removeChild(file.path);
      },
      async delete(file: TFile | TFolder) {
        await this.trash(file);
      },
    },
  };

  return { app, files, fileObjects, folderObjects };
}
