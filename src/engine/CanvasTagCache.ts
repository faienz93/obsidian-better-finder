import { App, TFile } from "obsidian";
import { CommonCache } from "./CommonCache";
import { isCanvas } from "./file-type/canvas";
import { getFileText } from "./fileText";

interface CanvasTagEntry {
  mtime: number;
  tags: string[];
}

/**
 * Tags written in the Text of .canvas files. Canvases never reach Obsidian's metadataCache, so the
 * tags are read from their Text; the cache makes the lookup synchronous for TagsFilter.
 * Built at startup (main.ts) and kept current by vault events.
 */
export class CanvasTagCache implements CommonCache {
  private static _instance: CanvasTagCache | null;
  private app: App;
  private cache = new Map<string, CanvasTagEntry>();

  private constructor(app: App) {
    this.app = app;
  }

  public static getInstance(app: App): CanvasTagCache {
    if (!CanvasTagCache._instance) {
      CanvasTagCache._instance = new CanvasTagCache(app);
    }

    return CanvasTagCache._instance;
  }

  async buildCache(): Promise<void> {
    const canvases = this.app.vault.getFiles().filter(isCanvas);

    for (const file of canvases) {
      await this.updateFile(file);
    }
  }

  async updateFile(file: TFile): Promise<void> {
    if (!isCanvas(file)) return;

    try {
      const text = await getFileText(this.app, file);

      this.cache.set(file.path, { mtime: file.stat.mtime, tags: this.extractTags(text ?? '') });
    } catch (error) {
      console.error(`[CanvasTagCache] Error reading ${file.path}:`, error);
      this.cache.delete(file.path);
    }
  }

  removeFile(path: string): void {
    this.cache.delete(path);
  }

  async renameFile(file: TFile, oldPath: string): Promise<void> {
    this.cache.delete(oldPath);
    await this.updateFile(file);
  }

  // --- CommonCache ---

  handles(file: TFile): boolean {
    return isCanvas(file);
  }

  async onCreate(file: TFile): Promise<void> {
    await this.updateFile(file);
  }

  async onUpdate(file: TFile): Promise<void> {
    await this.updateFile(file);
  }

  async onDelete(file: TFile): Promise<void> {
    this.cache.delete(file.path);
  }

  /** Same canvas: move the tags to the new path instead of re-reading it. */
  async onRename(file: TFile, oldPath: string): Promise<void> {
    const entry = this.cache.get(oldPath);

    this.cache.delete(oldPath);

    if (entry) {
      this.cache.set(file.path, entry);

      return;
    }

    await this.updateFile(file);
  }

  /**
   * The canvas tags, synchronously. A stale entry (mtime changed) starts a background refresh,
   * so the next search sees the new tags.
   */
  getTags(file: TFile): string[] {
    const entry = this.cache.get(file.path);

    if (!entry || entry.mtime !== file.stat.mtime) {
      this.updateFile(file).catch(console.error);

      return entry?.tags ?? [];
    }

    return entry.tags;
  }

  private extractTags(text: string): string[] {
    return [...new Set(text.match(/#([a-zA-Z0-9][\w\-/]*)/g) ?? [])];
  }
}
