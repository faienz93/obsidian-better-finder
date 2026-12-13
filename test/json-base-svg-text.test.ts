import { App, TFile } from "obsidian";
import { Finder, SearchResult } from "../src/Finder";
import { CommonCache } from "../src/engine/CommonCache";
import { SearchIndex } from "../src/engine/SearchIndex";
import { deleteFakeFile, fakeApp, renameFakeFile, resetCommonCaches, writeFakeFile } from "./helpers/fakeVault";

// Matching belongs to MiniSearch itself, so this file uses the real one.
jest.mock('minisearch', () => ({
  __esModule: true,
  default: jest.requireActual('../node_modules/minisearch/dist/cjs/index.cjs'),
}));

const paths = (results: SearchResult[]) => results.map(r => (r as TFile).path);

async function search(vault: Record<string, string>, query: string): Promise<string[]> {
  resetCommonCaches();
  const app = fakeApp(vault);

  await SearchIndex.getInstance(app).buildIndex();

  return paths((await new Finder(app).getResults(query)).results);
}

describe('JSON, Base and SVG found by their Text', () => {
  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    resetCommonCaches();
  });

  describe('JSON and Base', () => {
    it('finds a JSON file and a Base file whose content holds the word', async () => {
      const vault = {
        'data.json': JSON.stringify({ greeting: 'ciao a tutti' }),
        'views.base': 'views:\n  - type: table\n    name: ciao board\n',
        'other.json': JSON.stringify({ greeting: 'arrivederci' }),
      };

      expect((await search(vault, 'ciao')).sort()).toEqual(['data.json', 'views.base']);
    });

    it('finds a JSON file by a key name', async () => {
      const vault = { 'data.json': JSON.stringify({ kubernetes: 1 }) };

      expect(await search(vault, 'kubernetes')).toEqual(['data.json']);
    });
  });

  describe('SVG', () => {
    function svg(body: string): string {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
    }

    it('finds an SVG whose <text> holds the word', async () => {
      const vault = {
        'diagram.svg': svg('<text x="10" y="20">ciao a tutti</text>'),
        'other.svg': svg('<text x="10" y="20">arrivederci</text>'),
      };

      expect(await search(vault, 'ciao')).toEqual(['diagram.svg']);
    });

    it('finds the words of the <tspan> lines of a <text>, each on its own', async () => {
      const vault = {
        'diagram.svg': svg('<text x="0" y="0"><tspan x="0" dy="1em">foo</tspan><tspan x="0" dy="1em">bar</tspan></text>'),
      };

      expect(await search(vault, 'foo bar')).toEqual(['diagram.svg']);
      expect(await search(vault, 'foobar')).toEqual([]);
    });

    it.each([
      ['an attribute of a <text>', '<text class="kubernetes" x="0" y="0">ciao</text>'],
      ['an attribute of a <tspan>', '<text x="0" y="0"><tspan font-family="kubernetes">ciao</tspan></text>'],
      ['the id of a shape', '<rect id="kubernetes" width="10" height="10"/>'],
      ['a <title>', '<title>kubernetes</title>'],
    ])('does not find an SVG by %s', async (_, body) => {
      const vault = { 'diagram.svg': svg(body) };

      expect(await search(vault, 'kubernetes')).toEqual([]);
    });

    it('does not find an SVG by its path data', async () => {
      const vault = { 'diagram.svg': svg('<path d="M10 10 L90 90 Z"/>') };

      expect(await search(vault, 'M10')).toEqual([]);
    });

    it('reads character entities in a <text> as the characters they stand for', async () => {
      const vault = { 'diagram.svg': svg('<text x="0" y="0">Tom &amp; Jerry &#99;iao</text>') };

      expect(await search(vault, 'ciao')).toEqual(['diagram.svg']);
      expect(await search(vault, 'amp')).toEqual([]);
    });

    it('reads nothing past an empty self-closing <text/>', async () => {
      const vault = { 'diagram.svg': svg('<text x="0"/><desc>kubernetes</desc><text>ciao</text>') };

      expect(await search(vault, 'kubernetes')).toEqual([]);
      expect(await search(vault, 'ciao')).toEqual(['diagram.svg']);
    });

    it('does not find an SVG by a <text> inside a comment', async () => {
      const vault = { 'diagram.svg': svg('<!-- <text>kubernetes</text> --><text>ciao</text>') };

      expect(await search(vault, 'kubernetes')).toEqual([]);
    });

    it('reads the content of a CDATA section in a <text>, not its markers', async () => {
      const vault = { 'diagram.svg': svg('<text><![CDATA[ciao a tutti]]></text>') };

      expect(await search(vault, 'ciao')).toEqual(['diagram.svg']);
      expect(await search(vault, 'CDATA')).toEqual([]);
    });

    it('still finds an SVG with an invalid character reference', async () => {
      const vault = { 'diagram.svg': svg('<text>ciao &#99999999;</text>') };

      expect(await search(vault, 'ciao')).toEqual(['diagram.svg']);
    });
  });

  describe.each([
    ['JSON', 'json', (word: string) => JSON.stringify({ greeting: word })],
    ['Base', 'base', (word: string) => `views:\n  - type: table\n    name: ${word}\n`],
    ['SVG', 'svg', (word: string) => `<svg xmlns="http://www.w3.org/2000/svg"><text>${word}</text></svg>`],
  ])('a %s file as the Vault changes', (_, extension, fileWith) => {
    const path = `file.${extension}`;

    // Free text reads only the Index, so only the Index hears the event, through handles() as in main.ts.
    async function dispatch(app: App, file: TFile, apply: (cache: CommonCache) => Promise<void>, oldPath?: string): Promise<void> {
      const index = SearchIndex.getInstance(app);

      if (index.handles(file, oldPath)) await apply(index);
    }

    async function setUp(): Promise<{ app: App; results: (query: string) => Promise<string[]> }> {
      resetCommonCaches();
      const app = fakeApp({ [path]: { content: fileWith('ciao'), mtime: 1 } });

      await SearchIndex.getInstance(app).buildIndex();

      return { app, results: async (query) => paths((await new Finder(app).getResults(query)).results) };
    }

    it('is found once created', async () => {
      const { app, results } = await setUp();
      const file = writeFakeFile(app, `new.${extension}`, fileWith('salve'));

      await dispatch(app, file, cache => cache.onCreate(file));

      expect(await results('salve')).toEqual([`new.${extension}`]);
    });

    it('is found by its new words only once modified', async () => {
      const { app, results } = await setUp();
      const file = writeFakeFile(app, path, { content: fileWith('salve'), mtime: 2 });

      await dispatch(app, file, cache => cache.onUpdate(file));

      expect(await results('salve')).toEqual([path]);
      expect(await results('ciao')).toEqual([]);
    });

    it('is found at its new path once renamed', async () => {
      const { app, results } = await setUp();
      const file = renameFakeFile(app, path, `moved.${extension}`);

      await dispatch(app, file, cache => cache.onRename(file, path), path);

      expect(await results('ciao')).toEqual([`moved.${extension}`]);
    });

    it('is no longer found once deleted', async () => {
      const { app, results } = await setUp();
      const file = deleteFakeFile(app, path);

      await dispatch(app, file, cache => cache.onDelete(file));

      expect(await results('ciao')).toEqual([]);
    });
  });
});
