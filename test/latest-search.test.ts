import { TFile } from 'obsidian';
import { LatestSearch } from '../src/engine/LatestSearch';
import { Finder, SearchOutcome, SearchResult } from '../src/Finder';
import { SearchIndex } from '../src/engine/SearchIndex';
import { fakeApp, resetCommonCaches } from './helpers/fakeVault';

/* eslint-disable @typescript-eslint/no-explicit-any */

beforeAll(() => {
  (globalThis as any).window = { setTimeout, clearTimeout };
});

afterAll(() => {
  delete (globalThis as any).window;
});

function fakeFile(path: string): TFile {
  return { path } as unknown as TFile;
}

function controlledSource() {
  const pending = new Map<string, (results: SearchResult[]) => void>();
  const source = {
    getResults: (query: string) => new Promise<SearchResult[]>((resolve) => pending.set(query, resolve)),
  };

  return { source, release: (query: string) => pending.get(query)?.([fakeFile(query)]) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

async function settledOrPending<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([promise, flush().then(() => 'pending' as const)]);
}

describe('LatestSearch', () => {
  it('resolves the latest search with its own results', async () => {
    const { source, release } = controlledSource();
    const search = new LatestSearch(source, 0);

    const spring = search.run('spring');

    await flush();
    release('spring');

    expect(await spring).toEqual([fakeFile('spring')]);
  });

  it('never settles a superseded search that finishes after the newer one', async () => {
    const { source, release } = controlledSource();
    const search = new LatestSearch(source, 0);

    const spri = search.run('spri');

    await flush();
    const spring = search.run('spring');

    await flush();
    release('spring');
    release('spri');

    expect(await spring).toEqual([fakeFile('spring')]);
    expect(await settledOrPending(spri)).toBe('pending');
  });

  it('never settles the search in flight when cancelled', async () => {
    const { source, release } = controlledSource();
    const search = new LatestSearch(source, 0);

    const spring = search.run('spring');

    await flush();
    search.cancel();
    release('spring');

    expect(await settledOrPending(spring)).toBe('pending');
  });

  describe('while the Index is being built', () => {
    beforeEach(resetCommonCaches);

    it('settles only the latest search once the Index is ready', async () => {
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      const app = fakeApp({ 'recipe.md': 'pasta al pomodoro' });
      const search = new LatestSearch<SearchOutcome>(new Finder(app), 0);

      const past = search.run('past');

      await flush();
      const pasta = search.run('pasta');

      await flush();
      await SearchIndex.getInstance(app).buildIndex();

      expect((await pasta).parsed.freeText).toBe('pasta');
      expect(await settledOrPending(past)).toBe('pending');
    });
  });
});
