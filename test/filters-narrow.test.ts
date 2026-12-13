import { App, TFile } from "obsidian";
import { Finder, SearchResult } from "../src/Finder";
import { SearchIndex } from "../src/engine/SearchIndex";
import { XbergExtractor } from "../src/engine/XbergExtractor";
import { isBase } from "../src/engine/file-type/base";
import { isCanvas } from "../src/engine/file-type/canvas";
import { isExcalidraw } from "../src/engine/file-type/excalidraw";
import { isJson } from "../src/engine/file-type/json";
import { fakeApp, fakeExtraction, FakeNote, resetCommonCaches } from "./helpers/fakeVault";

// Matching belongs to MiniSearch itself, so this file uses the real one.
jest.mock('minisearch', () => ({
  __esModule: true,
  default: jest.requireActual('../node_modules/minisearch/dist/cjs/index.cjs'),
}));

const paths = (results: SearchResult[]) => results.map(r => (r as TFile).path).sort();

const board = { nodes: [{ id: 'a1', type: 'text', text: 'ciao a tutti', x: 0, y: 0 }], edges: [] };

/** One file of every type that has a Text, each holding the free text, plus one of each without it. */
const VAULT: Record<string, FakeNote | string> = {
  'note.md': 'ciao a tutti',
  'other.md': 'pasta al pomodoro',
  'drawing.md': { content: 'ciao a tutti', cache: { frontmatter: { 'excalidraw-plugin': 'parsed' } } },
  'board.canvas': JSON.stringify(board),
  'empty.canvas': JSON.stringify({ nodes: [], edges: [] }),
  'data.json': JSON.stringify({ greeting: 'ciao a tutti' }),
  'views.base': 'views:\n  - type: table\n    name: ciao a tutti\n',
  'diagram.svg': '<svg xmlns="http://www.w3.org/2000/svg"><text>ciao a tutti</text></svg>',
  'tutti ciao.png': '',
  'photo.png': '',
};

async function finderWithIndex(app: App): Promise<Finder> {
  await SearchIndex.getInstance(app).buildIndex();

  return new Finder(app);
}

describe('Filters only narrow: free text is matched the same way whatever the filters', () => {
  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    resetCommonCaches();
  });

  // The words come in reverse order: each word is matched on its own, not as one phrase.
  const FREE_TEXT = 'tutti ciao';

  it.each([
    ['canvas', (_: App, f: TFile) => isCanvas(f)],
    ['json', (_: App, f: TFile) => isJson(f)],
    ['base', (_: App, f: TFile) => isBase(f)],
    ['image', (_: App, f: TFile) => f.extension === 'png'],
    ['excalidraw', isExcalidraw],
  ])('%s with free text returns exactly the files of that type the free text alone returns', async (filter, isOfTypeIn) => {
    const app = fakeApp(VAULT);
    const finder = await finderWithIndex(app);
    const isOfType = (f: TFile) => isOfTypeIn(app, f);

    const alone = (await finder.getResults(FREE_TEXT)).results as TFile[];
    const filtered = await finder.getResults(`${filter} ${FREE_TEXT}`);

    expect(alone.filter(isOfType).length).toBeGreaterThan(0);
    expect(paths(filtered.results)).toEqual(paths(alone.filter(isOfType)));
  });

  it('-canvas with free text returns what the free text alone returns minus the canvases', async () => {
    const finder = await finderWithIndex(fakeApp(VAULT));

    const alone = (await finder.getResults(FREE_TEXT)).results as TFile[];
    const negated = await finder.getResults(`-canvas ${FREE_TEXT}`);

    expect(alone.some(isCanvas)).toBe(true);
    expect(paths(negated.results)).toEqual(paths(alone.filter(f => !isCanvas(f))));
  });

  describe('every other filter narrows the matches of the free text alone', () => {
    const NOTES: Record<string, FakeNote | string> = {
      'work/kept.md': {
        content: 'ciao a tutti\n- [ ] ==ciao== Marco',
        mtime: Date.now(),
        cache: {
          tags: ['#project'],
          frontmatter: { status: 'draft' },
          listItems: [{ task: ' ', position: { start: { line: 1 } } }],
        },
      },
      'home/dropped.md': { content: 'ciao a tutti', mtime: 0, cache: {} },
      'work/unrelated.md': { content: 'pasta', mtime: Date.now(), cache: { tags: ['#project'], frontmatter: { status: 'draft' } } },
    };

    it.each([
      ['tags', '#project'],
      ['path', 'path:work'],
      ['modified date', 'modified:today'],
      ['frontmatter', 'status:draft'],
      ['task', 'task:'],
      ['highlight', 'highlight:ciao'],
    ])('%s', async (_, filter) => {
      const finder = await finderWithIndex(fakeApp(NOTES));

      const alone = paths((await finder.getResults(FREE_TEXT)).results);
      const narrowed = paths((await finder.getResults(`${filter} ${FREE_TEXT}`)).results);

      expect(alone).toEqual(['home/dropped.md', 'work/kept.md']);
      expect(narrowed).toEqual(['work/kept.md']);
    });
  });

  describe('a PDF is matched by its extracted text', () => {
    const PDFS = { 'scan.pdf': '', 'fattura-marzo.pdf': '', 'manual.pdf': '' };

    async function finderWithExtraction(): Promise<Finder> {
      const app = fakeApp(PDFS);
      const finder = await finderWithIndex(app);

      fakeExtraction(app, 'scan.pdf', 'Fattura numero 42 del 3 marzo');

      return finder;
    }

    it('pdf fattura returns the PDF whose extracted text holds the word, and the one titled with it', async () => {
      const finder = await finderWithExtraction();

      const outcome = await finder.getResults('pdf fattura');

      expect(paths(outcome.results)).toEqual(['fattura-marzo.pdf', 'scan.pdf']);
    });

    it('a PDF without extracted text is found by its title only', async () => {
      const finder = await finderWithExtraction();

      expect(paths((await finder.getResults('pdf numero')).results)).toEqual(['scan.pdf']);
      expect(paths((await finder.getResults('pdf marzo')).results)).toEqual(['fattura-marzo.pdf', 'scan.pdf']);
    });

    it('a PDF whose text is extracted but not yet in the Index is still found by its title', async () => {
      const app = fakeApp(PDFS);
      const finder = await finderWithIndex(app);

      // At startup the extraction cache loads its saved texts before it hands each one to the Index.
      (XbergExtractor.getInstance(app) as any).cache.set('fattura-marzo.pdf', { mtime: 0, text: 'Totale 42' });

      expect(paths((await finder.getResults('pdf fattura')).results)).toEqual(['fattura-marzo.pdf']);
    });

    it('pdf with free text returns exactly the PDFs the free text alone returns', async () => {
      const finder = await finderWithExtraction();

      const alone = paths((await finder.getResults('fattura')).results);

      expect(paths((await finder.getResults('pdf fattura')).results)).toEqual(alone);
    });
  });
});
