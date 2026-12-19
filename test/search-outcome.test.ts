import { Command, TFile } from "obsidian";
import MiniSearch from "minisearch";
import { Finder, SearchResult } from "../src/Finder";
import { SearchIndex } from "../src/engine/SearchIndex";
import { XbergExtractor } from "../src/engine/XbergExtractor";
import { fakeApp, fakeSidecar, resetCommonCaches } from "./helpers/fakeVault";

// The fuzzy and prefix matching under test belong to MiniSearch itself, so this file uses the real one.
jest.mock('minisearch', () => ({
  __esModule: true,
  default: jest.requireActual('../node_modules/minisearch/dist/cjs/index.cjs'),
}));

const paths = (results: SearchResult[]) => results.map(r => (r as TFile).path);

// Where the extraction cache is stored; its value does not matter to these tests.
const PLUGIN_DIR = '.obsidian/plugins/refind';

// About 14 000 characters: well past where the Index once cut a Text.
const LONG_TEXT = `${'filler '.repeat(2000)}zanzibar`;

const VAULT = {
  'layers.md': 'Notes on software architettura and layers',
  'greeting.md': 'ciao a tutti\n\nrighe in mezzo\n\nil mondo intero',
  'recipe.md': 'pasta al pomodoro',
  'architettura-diagram.png': '',
};

async function finderWithIndex(contentByPath: Record<string, string>): Promise<Finder> {
  const app = fakeApp(contentByPath);

  await SearchIndex.getInstance(app).buildIndex();

  return new Finder(app);
}

describe('Finder.getResults: search outcome', () => {
  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    resetCommonCaches();
  });

  describe('through the Index', () => {
    it('carries the parsed query', async () => {
      const finder = await finderWithIndex(VAULT);

      const outcome = await finder.getResults('#project ciao');

      expect(outcome.parsed.tags).toEqual(['#project']);
      expect(outcome.parsed.freeText).toBe('ciao');
    });

    it('reports the terms MiniSearch matched for each file', async () => {
      const finder = await finderWithIndex(VAULT);

      const outcome = await finder.getResults('ciao mondo');

      expect(paths(outcome.results)).toEqual(['greeting.md']);
      expect(outcome.matchedWords.get('greeting.md')?.sort()).toEqual(['ciao', 'mondo']);
    });

    it('reports the correctly spelt term for a misspelt long word', async () => {
      const finder = await finderWithIndex(VAULT);

      const outcome = await finder.getResults('architetura');

      expect(paths(outcome.results)).toContain('layers.md');
      expect(outcome.matchedWords.get('layers.md')).toEqual(['architettura']);
    });

    it('reports the full word a prefix matched', async () => {
      const finder = await finderWithIndex(VAULT);

      const outcome = await finder.getResults('pomo');

      expect(outcome.matchedWords.get('recipe.md')).toEqual(['pomodoro']);
    });

    it('finds a word deep in a long note', async () => {
      const finder = await finderWithIndex({ ...VAULT, 'long.md': LONG_TEXT });

      const outcome = await finder.getResults('zanzibar');

      expect(paths(outcome.results)).toEqual(['long.md']);
    });

    it('reports the free text words for a non-markdown file found by its name', async () => {
      const finder = await finderWithIndex(VAULT);

      const outcome = await finder.getResults('diagram');

      expect(paths(outcome.results)).toEqual(['architettura-diagram.png']);
      expect(outcome.matchedWords.get('architettura-diagram.png')).toEqual(['diagram']);
    });
  });

  describe('with the Sidecar installed', () => {
    let undoSidecar: () => void;

    afterEach(() => {
      undoSidecar();
    });

    it('finds a word deep in the long extracted text of a PDF', async () => {
      const app = fakeApp({ 'notes.md': 'nothing here', 'invoice.pdf': '' });

      undoSidecar = fakeSidecar(app, LONG_TEXT);
      await SearchIndex.getInstance(app).buildIndex();
      await XbergExtractor.getInstance(app).indexAll(PLUGIN_DIR);

      const outcome = await new Finder(app).getResults('zanzibar');

      expect(paths(outcome.results)).toEqual(['invoice.pdf']);
    });

    it('extracts again a file whose stored text was cut before the whole Text was kept', async () => {
      const app = fakeApp({ 'notes.md': 'nothing here', 'invoice.pdf': '' });
      const cutCache = JSON.stringify({ 'invoice.pdf': { mtime: 0, text: LONG_TEXT.slice(0, 10_000) } });

      undoSidecar = fakeSidecar(app, LONG_TEXT, cutCache);
      await SearchIndex.getInstance(app).buildIndex();
      await XbergExtractor.getInstance(app).indexAll(PLUGIN_DIR);

      const outcome = await new Finder(app).getResults('zanzibar');

      expect(paths(outcome.results)).toEqual(['invoice.pdf']);
    });

    it('keeps the stored text of an unchanged file instead of extracting it again', async () => {
      const app = fakeApp({ 'notes.md': 'nothing here', 'invoice.pdf': '' });
      const storedCache = JSON.stringify({ version: 2, entries: { 'invoice.pdf': { mtime: 0, text: 'stored fattura' } } });

      undoSidecar = fakeSidecar(app, 'fresh extraction', storedCache);
      await SearchIndex.getInstance(app).buildIndex();
      await XbergExtractor.getInstance(app).indexAll(PLUGIN_DIR);

      const finder = new Finder(app);

      expect(paths((await finder.getResults('fattura')).results)).toEqual(['invoice.pdf']);
      expect(paths((await finder.getResults('fresh')).results)).toEqual([]);
    });
  });

  describe('while the Index is being built', () => {
    const pendingOrSettled = <T>(promise: Promise<T>) =>
      Promise.race([promise.then(() => 'settled' as const), new Promise(resolve => setTimeout(() => resolve('pending'), 5))]);

    it('waits for the Index, then returns what the same Query returns afterwards', async () => {
      const app = fakeApp(VAULT);
      const finder = new Finder(app);

      const early = finder.getResults('pasta pomodoro');

      expect(await pendingOrSettled(early)).toBe('pending');

      await SearchIndex.getInstance(app).buildIndex();

      const later = await finder.getResults('pasta pomodoro');

      expect(paths((await early).results)).toEqual(['recipe.md']);
      expect(paths((await early).results)).toEqual(paths(later.results));
      expect((await early).matchedWords).toEqual(later.matchedWords);
    });

    it('settles a waiting Query even when the build fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const addAll = jest.spyOn(MiniSearch.prototype, 'addAll').mockImplementation(() => {
        throw new Error('broken');
      });
      const app = fakeApp(VAULT);
      const early = new Finder(app).getResults('pasta');

      await expect(SearchIndex.getInstance(app).buildIndex()).rejects.toThrow('broken');
      addAll.mockRestore();

      expect(await pendingOrSettled(early)).toBe('settled');
    });

    it('tells the views which Query waits for the Index', async () => {
      const app = fakeApp(VAULT);
      const finder = new Finder(app);

      expect(finder.waitsForIndex('pasta')).toBe(true);
      expect(finder.waitsForIndex('png')).toBe(false);
      expect(finder.waitsForIndex('> toggle')).toBe(false);

      await SearchIndex.getInstance(app).buildIndex();

      expect(finder.waitsForIndex('pasta')).toBe(false);
    });

    it('answers a Query without free text at once', async () => {
      const finder = new Finder(fakeApp(VAULT));

      expect(await pendingOrSettled(finder.getResults('png'))).toBe('settled');
    });
  });

  describe('words with regex metacharacters match literally', () => {
    it('finds c++', async () => {
      const finder = await finderWithIndex({
        'cpp.md': 'Guida al linguaggio c++ e alla STL',
        'altro.md': 'Testo senza il termine',
      });

      expect(paths((await finder.getResults('c++')).results)).toEqual(['cpp.md']);
    });

    it('does not read the dot as a wildcard (3.5 is not 315)', async () => {
      const finder = await finderWithIndex({
        'esatto.md': 'versione 3.5 stabile',
        'falso.md': 'codice 315 di errore',
      });

      expect(paths((await finder.getResults('3.5')).results)).toEqual(['esatto.md']);
    });

    it('finds report(2024)', async () => {
      const finder = await finderWithIndex({
        'note.md': 'funzione report(2024) chiamata qui',
        'altro.md': 'report annuale',
      });

      expect(paths((await finder.getResults('report(2024)')).results)).toEqual(['note.md']);
    });
  });

  it('reports no words when the query has no free text', async () => {
    const finder = new Finder(fakeApp(VAULT));

    const outcome = await finder.getResults('');

    expect(outcome.results.length).toBeGreaterThan(0);
    expect(outcome.matchedWords.size).toBe(0);
  });

  it('keeps returning commands in command mode', async () => {
    const command = { id: 'app:toggle', name: 'Toggle sidebar' } as Command;
    const finder = new Finder(fakeApp(VAULT, [command]));

    const outcome = await finder.getResults('> toggle');

    expect(outcome.parsed.isCommandMode).toBe(true);
    expect(outcome.results).toEqual([command]);
    expect(outcome.matchedWords.size).toBe(0);
  });
});
