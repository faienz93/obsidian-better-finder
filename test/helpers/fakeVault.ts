import * as childProcess from "child_process";
import { App, Command, FileSystemAdapter, TFile } from "obsidian";
import { CanvasTagCache } from "../../src/engine/CanvasTagCache";
import { SearchIndex } from "../../src/engine/SearchIndex";
import { XbergExtractor } from "../../src/engine/XbergExtractor";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * One file of a fake Vault. `cache` is what `metadataCache.getFileCache` returns: tags are plain
 * strings (`tags: ['#idea']`, as the `getAllTags` mock reads them), plus `frontmatter` and
 * `listItems` (`[{ task: ' ' }]`). A string stands for `{ content }`.
 */
export interface FakeNote {
  content?: string;
  cache?: any;
  mtime?: number;
}

export function fakeFile(path: string, mtime = 0): TFile {
  const name = path.split('/').pop() ?? path;

  return Object.assign(new TFile(), {
    path,
    basename: name.replace(/\.\w+$/, ''),
    extension: name.includes('.') ? name.split('.').pop() as string : '',
    parent: { path: path.split('/').slice(0, -1).join('/') },
    stat: { mtime, ctime: mtime },
  });
}

export function fakeApp(vault: Record<string, FakeNote | string>, commands: Command[] = []): App {
  const notes = new Map(Object.entries(vault).map(([path, note]) => [path, toNote(note)]));
  const files = [...notes].map(([path, note]) => fakeFile(path, note.mtime));
  const app = {
    vault: {
      getFiles: () => files,
      getMarkdownFiles: () => files.filter(f => f.extension === 'md'),
      getAbstractFileByPath: (path: string) => files.find(f => f.path === path) ?? null,
      cachedRead: (file: TFile) => Promise.resolve(notes.get(file.path)?.content ?? ''),
      on: () => ({}),
      offref: () => undefined,
    },
    metadataCache: { getFileCache: (file: TFile) => notes.get(file.path)?.cache ?? null },
    commands: { listCommands: () => commands },
  } as unknown as App;

  vaults.set(app, { notes, files });

  return app;
}

interface FakeVaultState {
  notes: Map<string, FakeNote>;
  files: TFile[];
}

const vaults = new WeakMap<App, FakeVaultState>();

function toNote(note: FakeNote | string): FakeNote {
  return typeof note === 'string' ? { content: note } : note;
}

function vaultOf(app: App): FakeVaultState {
  const vault = vaults.get(app);

  if (!vault) throw new Error('Not an App built by fakeApp');

  return vault;
}

export function writeFakeFile(app: App, path: string, note: FakeNote | string): TFile {
  const { notes, files } = vaultOf(app);
  const value = toNote(note);
  const existing = files.find(f => f.path === path);

  notes.set(path, value);

  if (existing) {
    existing.stat.mtime = value.mtime ?? existing.stat.mtime;

    return existing;
  }

  const file = fakeFile(path, value.mtime);

  files.push(file);

  return file;
}

export function deleteFakeFile(app: App, path: string): TFile {
  const { notes, files } = vaultOf(app);
  const index = files.findIndex(f => f.path === path);

  if (index < 0) throw new Error(`No file at ${path}`);

  notes.delete(path);

  return files.splice(index, 1)[0];
}

/** Moves a file of a fake Vault and returns it with its new path, as the Vault would hand it to an event handler. */
export function renameFakeFile(app: App, oldPath: string, newPath: string): TFile {
  const note = vaultOf(app).notes.get(oldPath) ?? {};

  deleteFakeFile(app, oldPath);

  return writeFakeFile(app, newPath, note);
}

/** The common caches are singletons bound to the first App they see; call before each test. */
export function resetCommonCaches(): void {
  (SearchIndex as any)._instance = null;
  (CanvasTagCache as any)._instance = null;
  (XbergExtractor as any)._instance = null;
}

/**
 * Stands for the Sidecar having extracted `text` from a file of a fake Vault: the extraction common
 * cache holds it and hands it to the Index, as `XbergExtractor.indexAll` does. Call after the Index
 * is built.
 */
export function fakeExtraction(app: App, path: string, text: string): void {
  const file = app.vault.getAbstractFileByPath(path);

  if (!(file instanceof TFile)) throw new Error(`No file at ${path}`);

  (XbergExtractor.getInstance(app) as any).cache.set(path, { mtime: file.stat.mtime, text });
  SearchIndex.getInstance(app).addExternalDocument(file, text);
}

/**
 * Stands for an installed Sidecar that extracts `text` from every file it is given. Unlike
 * `fakeExtraction`, the text goes through the extraction itself: the binary answers, the Vault sits
 * on disk, and `xberg-cache.json` holds `storedCache` when one is given. Returns the function that
 * undoes the fakes; call it after the test.
 */
export function fakeSidecar(app: App, text: string, storedCache?: string): () => void {
  const hadWindow = 'window' in globalThis;

  // The extractor saves its cache with window.setTimeout, absent in Node: this timer never fires.
  if (!hadWindow) (globalThis as any).window = { setTimeout: () => 0, clearTimeout: () => undefined };

  (app.vault as any).adapter = Object.assign(new FileSystemAdapter(), {
    getFullPath: (path: string) => `/vault/${path}`,
    exists: async () => storedCache !== undefined,
    read: async () => storedCache,
    write: async () => undefined,
  });

  const execFile = jest.spyOn(childProcess, 'execFile').mockImplementation(((
    _binary: string,
    args: string[],
    _options: unknown,
    callback: (error: Error | null, stdout: string) => void,
  ) => {
    callback(null, args[0] === 'extract' ? JSON.stringify({ text }) : '');
  }) as any);

  return () => {
    execFile.mockRestore();

    if (!hadWindow) delete (globalThis as any).window;
  };
}
