import { App, TFile } from "obsidian";
import { Finder, SearchResult } from "../src/Finder";
import { CanvasTagCache } from "../src/engine/CanvasTagCache";
import { CommonCache } from "../src/engine/CommonCache";
import { SearchIndex } from "../src/engine/SearchIndex";
import { deleteFakeFile, fakeApp, renameFakeFile, resetCommonCaches, writeFakeFile } from "./helpers/fakeVault";

// Matching belongs to MiniSearch itself, so this file uses the real one.
jest.mock('minisearch', () => ({
  __esModule: true,
  default: jest.requireActual('../node_modules/minisearch/dist/cjs/index.cjs'),
}));

const paths = (results: SearchResult[]) => results.map(r => (r as TFile).path);

function canvas(data: { nodes?: object[]; edges?: object[] }): string {
  return JSON.stringify({ nodes: [], edges: [], ...data });
}

/** Builds the common caches as main.ts does at startup, then runs the Query. */
async function search(vault: Record<string, string>, query: string): Promise<string[]> {
  resetCommonCaches();
  const app = fakeApp(vault);

  await SearchIndex.getInstance(app).buildIndex();
  await CanvasTagCache.getInstance(app).buildCache();

  return paths((await new Finder(app).getResults(query)).results);
}

describe('Canvas found by its Text', () => {
  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    resetCommonCaches();
  });

  it('finds a canvas whose text node holds the word', async () => {
    const vault = {
      'board.canvas': canvas({ nodes: [{ id: 'a1', type: 'text', text: 'ciao a tutti', x: 0, y: 0 }] }),
      'other.canvas': canvas({ nodes: [{ id: 'b1', type: 'text', text: 'arrivederci', x: 0, y: 0 }] }),
    };

    expect(await search(vault, 'ciao')).toEqual(['board.canvas']);
  });

  it('finds a canvas by a group label and by an edge label', async () => {
    const vault = {
      'board.canvas': canvas({
        nodes: [
          { id: 'g1', type: 'group', label: 'Backlog', x: 0, y: 0 },
          { id: 'a1', type: 'text', text: 'one', x: 0, y: 0 },
          { id: 'a2', type: 'text', text: 'two', x: 0, y: 0 },
        ],
        edges: [{ id: 'e1', fromNode: 'a1', toNode: 'a2', label: 'depends' }],
      }),
    };

    expect(await search(vault, 'backlog')).toEqual(['board.canvas']);
    expect(await search(vault, 'depends')).toEqual(['board.canvas']);
  });

  it('does not find a canvas by the note a file node shows nor by a link node URL', async () => {
    const vault = {
      'board.canvas': canvas({
        nodes: [
          { id: 'f1', type: 'file', file: 'Projects/Roadmap.md', x: 0, y: 0 },
          { id: 'l1', type: 'link', url: 'https://example.com/kubernetes', x: 0, y: 0 },
        ],
      }),
    };

    expect(await search(vault, 'roadmap')).toEqual([]);
    expect(await search(vault, 'kubernetes')).toEqual([]);
  });

  it.each(['text', 'type', 'color', 'nodes', 'edges', 'fromNode'])('does not find a canvas by its JSON structure: %s', async (word) => {
    const vault = {
      'board.canvas': canvas({
        nodes: [{ id: 'a1', type: 'text', text: 'ciao', color: '1', x: 0, y: 0 }],
        edges: [{ id: 'e1', fromNode: 'a1', toNode: 'a1' }],
      }),
    };

    expect(await search(vault, word)).toEqual([]);
  });

  it('finds words written on different lines of one text node', async () => {
    const vault = {
      'board.canvas': canvas({ nodes: [{ id: 'a1', type: 'text', text: 'ciao\ncome\nstai', x: 0, y: 0 }] }),
    };

    expect(await search(vault, 'ciao stai')).toEqual(['board.canvas']);
  });

  it('keeps the words of two nodes apart', async () => {
    const vault = {
      'board.canvas': canvas({
        nodes: [
          { id: 'a1', type: 'text', text: 'foo', x: 0, y: 0 },
          { id: 'a2', type: 'text', text: 'bar', x: 0, y: 0 },
        ],
      }),
    };

    expect(await search(vault, 'foobar')).toEqual([]);
    expect(await search(vault, 'foo bar')).toEqual(['board.canvas']);
  });

  describe('tags', () => {
    it('finds a canvas by a tag written in a text node or a group label', async () => {
      const vault = {
        'node.canvas': canvas({ nodes: [{ id: 'a1', type: 'text', text: 'todo #idea', x: 0, y: 0 }] }),
        'group.canvas': canvas({ nodes: [{ id: 'g1', type: 'group', label: 'Area #idea', x: 0, y: 0 }] }),
        'file.canvas': canvas({ nodes: [{ id: 'f1', type: 'file', file: '#idea.md', x: 0, y: 0 }] }),
      };

      expect((await search(vault, '#idea')).sort()).toEqual(['group.canvas', 'node.canvas']);
    });

    it('finds a canvas by a tag written into it after it was edited', async () => {
      resetCommonCaches();
      const app = fakeApp({ 'board.canvas': { content: canvas({ nodes: [] }), mtime: 1 } });
      const tags = CanvasTagCache.getInstance(app);

      await tags.buildCache();
      const file = writeFakeFile(app, 'board.canvas', {
        content: canvas({ nodes: [{ id: 'a1', type: 'text', text: 'todo #idea', x: 0, y: 0 }] }),
        mtime: 2,
      });

      await tags.onUpdate(file);

      expect(paths((await new Finder(app).getResults('#idea')).results)).toEqual(['board.canvas']);
    });
  });

  describe('as the Vault changes', () => {
    const board = (text: string) => canvas({ nodes: [{ id: 'a1', type: 'text', text, x: 0, y: 0 }] });

    // Free text reads only the Index, so only the Index hears the event, through handles() as in main.ts.
    async function dispatch(app: App, file: TFile, apply: (cache: CommonCache) => Promise<void>, oldPath?: string): Promise<void> {
      const index = SearchIndex.getInstance(app);

      if (index.handles(file, oldPath)) await apply(index);
    }

    async function setUp(): Promise<{ app: App; results: (query: string) => Promise<string[]> }> {
      resetCommonCaches();
      const app = fakeApp({ 'board.canvas': { content: board('ciao'), mtime: 1 } });

      await SearchIndex.getInstance(app).buildIndex();

      return { app, results: async (query) => paths((await new Finder(app).getResults(query)).results) };
    }

    it('finds a created canvas', async () => {
      const { app, results } = await setUp();
      const file = writeFakeFile(app, 'new.canvas', board('salve'));

      await dispatch(app, file, cache => cache.onCreate(file));

      expect(await results('salve')).toEqual(['new.canvas']);
    });

    it('finds a modified canvas by its new words only', async () => {
      const { app, results } = await setUp();
      const file = writeFakeFile(app, 'board.canvas', { content: board('salve'), mtime: 2 });

      await dispatch(app, file, cache => cache.onUpdate(file));

      expect(await results('salve')).toEqual(['board.canvas']);
      expect(await results('ciao')).toEqual([]);
    });

    it('finds a renamed canvas at its new path', async () => {
      const { app, results } = await setUp();
      const file = renameFakeFile(app, 'board.canvas', 'moved.canvas');

      await dispatch(app, file, cache => cache.onRename(file, 'board.canvas'), 'board.canvas');

      expect(await results('ciao')).toEqual(['moved.canvas']);
    });

    it('no longer finds a deleted canvas', async () => {
      const { app, results } = await setUp();
      const file = deleteFakeFile(app, 'board.canvas');

      await dispatch(app, file, cache => cache.onDelete(file));

      expect(await results('ciao')).toEqual([]);
    });

    it('finds a canvas created empty once words are written in it', async () => {
      const { app, results } = await setUp();
      const file = writeFakeFile(app, 'new.canvas', { content: '', mtime: 1 });

      await dispatch(app, file, cache => cache.onCreate(file));
      writeFakeFile(app, 'new.canvas', { content: board('salve'), mtime: 2 });
      await dispatch(app, file, cache => cache.onUpdate(file));

      expect(await results('salve')).toEqual(['new.canvas']);
    });
  });
});
