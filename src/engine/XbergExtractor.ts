import { execFile } from "child_process";
import { App, FileSystemAdapter, TFile } from "obsidian";
import { SearchIndex } from "./SearchIndex";
import { CommonCache } from "./CommonCache";

const PDF_EXTENSIONS = ['pdf'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'];
const OFFICE_EXTENSIONS = ['docx', 'xlsx'];

export const XBERG_EXTENSIONS = [...PDF_EXTENSIONS, ...IMAGE_EXTENSIONS, ...OFFICE_EXTENSIONS];

// The project is moving from kreuzberg to xberg: try both names.
const BINARY_CANDIDATES = ['xberg', 'kreuzberg'];

const EXTRACT_TIMEOUT_MS = 60_000;

const CACHE_FILE = 'xberg-cache.json';

// Bump when stored text would differ from what extraction gives now: a cache of another version is
// dropped and its files extracted again. 2: text is no longer cut at 10 000 characters.
const CACHE_VERSION = 2;

interface CacheEntry {
  mtime: number;
  text: string;
}

interface CacheFile {
  version: number;
  entries: Record<string, CacheEntry>;
}

/**
 * Extraction through the Xberg CLI (sidecar): text from PDFs, OCR from images.
 * The extracted text enters the MiniSearch index as an external document.
 * Without the binary installed the plugin degrades gracefully: nothing is extracted.
 */
export class XbergExtractor implements CommonCache {
  private static _instance: XbergExtractor | null;
  private app: App;
  private binary: string | null | undefined;
  private cache = new Map<string, CacheEntry>();
  // In-flight extractions by path: saving a file twice in a row must not spawn
  // two OCR processes (the mtime cache only helps once the first one is done).
  private inFlight = new Map<string, Promise<string | null>>();
  private saveTimer: number | null = null;
  // Set by indexAll(): the plugin folder depends on the plugin id and on the vault's config folder.
  private cachePath: string | null = null;

  private constructor(app: App) {
    this.app = app;
  }

  public static getInstance(app: App): XbergExtractor {
    if (!XbergExtractor._instance) {
      XbergExtractor._instance = new XbergExtractor(app);
    }

    return XbergExtractor._instance;
  }

  async detectBinary(): Promise<string | null> {
    if (this.binary !== undefined) return this.binary;

    for (const candidate of BINARY_CANDIDATES) {
      const ok = await new Promise<boolean>((resolve) => {
        execFile(candidate, ['--version'], { timeout: 5_000 }, (error) => resolve(!error));
      });

      if (ok) {
        this.binary = candidate;
        console.log(`[XbergExtractor] Found binary: ${candidate}`);

        return candidate;
      }
    }

    this.binary = null;
    console.log('[XbergExtractor] No xberg/kreuzberg binary found — PDF/OCR indexing disabled');

    return null;
  }

  /**
   * Indexes every PDF and image of the vault, lazily in the background.
   * Call it after the markdown index is built, with the plugin folder (`manifest.dir`),
   * where the extraction cache is stored.
   */
  async indexAll(pluginDir: string): Promise<void> {
    this.cachePath = `${pluginDir}/${CACHE_FILE}`;

    const binary = await this.detectBinary();

    if (!binary) return;

    await this.loadCache();

    const files = this.app.vault.getFiles().filter(f => this.handles(f));
    const searchIndex = SearchIndex.getInstance(this.app);

    for (const file of files) {
      const text = await this.extractText(file);

      if (text) {
        searchIndex.addExternalDocument(file, text);
      }
    }

    this.scheduleSaveCache();
    console.log(`[XbergExtractor] Indexed ${files.length} PDF/image files`);
  }

  async indexFile(file: TFile): Promise<void> {
    if (!this.handles(file)) return;

    const binary = await this.detectBinary();

    if (!binary) return;

    const text = await this.extractText(file);

    if (text) {
      SearchIndex.getInstance(this.app).addExternalDocument(file, text);
      this.scheduleSaveCache();
    }
  }

  /** Extraction takes up to 60s: it must not block the event handler. */
  readonly deferred = true;

  handles(file: TFile): boolean {
    return XBERG_EXTENSIONS.includes(file.extension.toLowerCase());
  }

  async onCreate(file: TFile): Promise<void> {
    await this.indexFile(file);
  }

  async onUpdate(file: TFile): Promise<void> {
    await this.indexFile(file);
  }

  /**
   * Drops the extracted text so xberg-cache.json does not keep orphaned entries.
   * The index cleans up its own copy: main.ts notifies every cache.
   */
  async onDelete(file: TFile): Promise<void> {
    if (!this.handles(file)) return;

    if (this.cache.delete(file.path)) {
      this.scheduleSaveCache();
    }
  }

  /**
   * Same file: move the entry to the new path instead of re-extracting, which
   * would rerun the OCR (up to 60s) on an unchanged file.
   */
  async onRename(file: TFile, oldPath: string): Promise<void> {
    if (!this.handles(file)) return;

    const entry = this.cache.get(oldPath);

    if (!entry) {
      await this.indexFile(file);

      return;
    }

    this.cache.delete(oldPath);
    this.cache.set(file.path, entry);
    this.scheduleSaveCache();
    // The index discarded the document under the old path: re-add it with the
    // text we already hold, without going through the sidecar.
    SearchIndex.getInstance(this.app).addExternalDocument(file, entry.text);
  }

  /**
   * The text this cache holds for the file as it is now, without extracting: the file's Text. Text
   * extracted from an earlier version is not: until a re-extraction succeeds the file has none.
   */
  extractedText(file: TFile): string | null {
    if (!this.handles(file)) return null;

    const entry = this.cache.get(file.path);

    return entry && entry.mtime === file.stat.mtime ? entry.text : null;
  }

  async getText(file: TFile): Promise<string | null> {
    if (!this.handles(file)) return null;

    const binary = await this.detectBinary();

    if (!binary) return null;

    const text = await this.extractText(file);

    if (text) this.scheduleSaveCache();

    return text;
  }

  private async extractText(file: TFile): Promise<string | null> {
    const cached = this.cache.get(file.path);

    if (cached && cached.mtime === file.stat.mtime) return cached.text;

    const running = this.inFlight.get(file.path);

    if (running) return running;

    const extraction = this.runExtraction(file).finally(() => {
      this.inFlight.delete(file.path);
    });

    this.inFlight.set(file.path, extraction);

    return extraction;
  }

  private async runExtraction(file: TFile): Promise<string | null> {
    const fullPath = this.getFullPath(file);

    if (!fullPath || !this.binary) return null;

    const text = await new Promise<string | null>((resolve) => {
      // NOTE: confirm the CLI flags against the Xberg docs on first real use
      // (the project is moving from kreuzberg to xberg).
      execFile(this.binary as string, ['extract', fullPath, '--format', 'json'],
        { timeout: EXTRACT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
        (error, stdout) => {
          if (error) {
            console.error(`[XbergExtractor] Extraction failed for ${file.path}:`, error.message);
            resolve(null);

            return;
          }

          resolve(this.parseOutput(stdout));
        });
    });

    if (text) {
      this.cache.set(file.path, { mtime: file.stat.mtime, text });
    }

    return text;
  }

  /** JSON output when possible (its text/content field), otherwise the raw stdout. */
  private parseOutput(stdout: string): string | null {
    const raw = stdout.trim();

    if (!raw) return null;

    try {
      const json = JSON.parse(raw);
      const text = json.text ?? json.content ?? null;

      return typeof text === 'string' && text.trim() ? text : null;
    } catch {
      return raw;
    }
  }

  private getFullPath(file: TFile): string | null {
    const adapter = this.app.vault.adapter;

    return adapter instanceof FileSystemAdapter ? adapter.getFullPath(file.path) : null;
  }

  private async loadCache(): Promise<void> {
    const cachePath = this.cachePath;

    if (!cachePath) return;

    try {
      if (await this.app.vault.adapter.exists(cachePath)) {
        const raw = await this.app.vault.adapter.read(cachePath);
        const stored = JSON.parse(raw) as Partial<CacheFile>;

        this.cache = stored.version === CACHE_VERSION ? new Map(Object.entries(stored.entries ?? {})) : new Map();
      }
    } catch (error) {
      console.error('[XbergExtractor] Failed to load cache:', error);
      this.cache = new Map();
    }
  }

  private scheduleSaveCache(): void {
    const cachePath = this.cachePath;

    if (!cachePath) return;

    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);

    this.saveTimer = window.setTimeout(async () => {
      this.saveTimer = null;

      try {
        const stored: CacheFile = { version: CACHE_VERSION, entries: Object.fromEntries(this.cache) };

        await this.app.vault.adapter.write(cachePath, JSON.stringify(stored));
      } catch (error) {
        console.error('[XbergExtractor] Failed to save cache:', error);
      }
    }, 2_000);
  }
}
