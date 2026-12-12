import { App, TFile } from "obsidian";
import { Finder } from "../src/Finder";
import { buildResultData, ResultData } from "../src/engine/ResultData";
import { CanvasTagCache } from "../src/engine/CanvasTagCache";
import { SearchIndex } from "../src/engine/SearchIndex";
import { fakeApp, fakeExtraction, resetCommonCaches } from "./helpers/fakeVault";

// Which words a free text search matched is decided by MiniSearch itself, so this file uses the real one.
jest.mock('minisearch', () => ({
  __esModule: true,
  default: jest.requireActual('../node_modules/minisearch/dist/cjs/index.cjs'),
}));

async function search(app: App, query: string, { withIndex = false } = {}): Promise<Map<string, ResultData>> {
  if (withIndex) {
    await SearchIndex.getInstance(app).buildIndex();
  }

  const outcome = await new Finder(app).getResults(query);
  const dataByPath = new Map<string, ResultData>();

  for (const result of outcome.results) {
    const file = result as TFile;

    dataByPath.set(file.path, buildResultData(app, file, outcome));
  }

  return dataByPath;
}

const onLine = (line: number, task?: string) => ({ task, position: { start: { line } } });

const ALPHA = {
  content: 'alpha\n- [ ] ciao a Marco\n- [x] scrivere il piano\n- [ ] rileggere\n- una lista\n\nciao da alpha',
  cache: {
    tags: ['#project/alpha', '#idea'],
    listItems: [onLine(1, ' '), onLine(2, 'x'), onLine(3, ' '), onLine(4)],
  },
};

describe('buildResultData: what a result shows for a query', () => {
  beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    resetCommonCaches();
  });

  it('with #project, #project/alpha is searched and #idea is not', async () => {
    const app = fakeApp({ 'alpha.md': ALPHA });

    const data = (await search(app, '#project')).get('alpha.md');

    expect(data?.tags).toEqual(['#project/alpha', '#idea']);
    expect(data?.searchedTags).toEqual(['#project/alpha']);
  });

  it('tags keep the case they were saved with and match the query whatever its case', async () => {
    const app = fakeApp({ 'waf.md': { cache: { tags: ['#WAF/Rules', '#Idea'] } } });

    const data = (await search(app, '#waf')).get('waf.md');

    expect(data?.tags).toEqual(['#WAF/Rules', '#Idea']);
    expect(data?.searchedTags).toEqual(['#WAF/Rules']);
  });

  it('a canvas found by #project shows its tags with #project searched', async () => {
    const board = { nodes: [{ type: 'text', text: 'kickoff #project and #Meeting' }] };
    const app = fakeApp({ 'board.canvas': { content: JSON.stringify(board) } });

    await CanvasTagCache.getInstance(app).buildCache();
    const data = (await search(app, '#project')).get('board.canvas');

    expect(data?.tags.sort()).toEqual(['#Meeting', '#project']);
    expect(data?.searchedTags).toEqual(['#project']);
  });

  it.each(['task:', 'task-todo:', 'task-done:'])('with %s the task count is shown', async (query) => {
    const app = fakeApp({ 'alpha.md': ALPHA });

    const data = (await search(app, query)).get('alpha.md');

    expect(data?.taskInfo).toEqual({ done: 1, total: 3 });
  });

  it('without a task filter the task count is not shown', async () => {
    const app = fakeApp({ 'alpha.md': ALPHA });

    const data = (await search(app, '#idea')).get('alpha.md');

    expect(data?.taskInfo).toBeUndefined();
  });

  it('a tag plus a task filter shows both the searched tag and the task count', async () => {
    const app = fakeApp({ 'alpha.md': ALPHA });

    const data = (await search(app, '#project task:')).get('alpha.md');

    expect(data?.searchedTags).toEqual(['#project/alpha']);
    expect(data?.taskInfo).toEqual({ done: 1, total: 3 });
  });

  describe('the file type icon', () => {
    it.each([
      ['report.canvas', 'layout-dashboard', 'canvas'],
      ['report.pdf', 'book-open', 'pdf'],
      ['report.png', 'image', 'png'],
      ['report.JPG', 'image', 'jpg'],
      ['report.docx', 'file-text', 'docx'],
      ['report.xlsx', 'table', 'xlsx'],
      ['report.json', 'braces', 'json'],
      ['report.base', 'database', 'base'],
      ['report.zip', 'file', 'zip'],
    ])('%s shows the %s icon labelled %s', async (path, icon, label) => {
      const app = fakeApp({ [path]: {} });

      const data = (await search(app, 'report')).get(path);

      expect(data?.typeIcon).toEqual({ icon, label });
    });

    it('an Excalidraw drawing shows an icon labelled excalidraw, not md', async () => {
      const app = fakeApp({ 'sketch.md': { cache: { frontmatter: { 'excalidraw-plugin': 'parsed' } } } });

      const data = (await search(app, 'sketch')).get('sketch.md');

      expect(data?.typeIcon).toEqual({ icon: 'pencil', label: 'excalidraw' });
    });

    it('a note shows no icon', async () => {
      const app = fakeApp({ 'alpha.md': ALPHA });

      const data = (await search(app, 'alpha')).get('alpha.md');

      expect(data).toBeDefined();
      expect(data?.typeIcon).toBeUndefined();
    });
  });

  describe('the Body', () => {
    it('with ciao mondo, a note shows the Occurrences of both words and no Preview', async () => {
      const app = fakeApp({ 'greeting.md': { content: 'ciao a tutti\n\nil mondo intero' } });

      const data = (await search(app, 'ciao mondo', { withIndex: true })).get('greeting.md');

      expect(data?.snippetWords).toEqual(['ciao', 'mondo']);
      expect(data?.renderPreview).toBe(false);
    });

    it('a note showing Occurrences offers its Preview on request', async () => {
      const app = fakeApp({ 'greeting.md': { content: 'ciao a tutti' } });

      const data = (await search(app, 'ciao', { withIndex: true })).get('greeting.md');

      expect(data?.offersPreview).toBe(true);
    });

    it('with a misspelt word, the Occurrences look for the word the search accepted', async () => {
      const app = fakeApp({ 'layers.md': { content: 'Notes on software architettura and layers' } });

      const data = (await search(app, 'architetura', { withIndex: true })).get('layers.md');

      expect(data?.snippetWords).toEqual(['architettura']);
    });

    it('with the start of a word, the Occurrences look for the full word', async () => {
      const app = fakeApp({ 'recipe.md': { content: 'pasta al pomodoro' } });

      const data = (await search(app, 'pomo', { withIndex: true })).get('recipe.md');

      expect(data?.snippetWords).toEqual(['pomodoro']);
    });

    it('without free text, a note shows its Preview and no Occurrences', async () => {
      const app = fakeApp({ 'alpha.md': ALPHA });

      const data = (await search(app, '#idea')).get('alpha.md');

      expect(data?.snippetWords).toEqual([]);
      expect(data?.renderPreview).toBe(true);
    });

    it('an Excalidraw drawing found by free text shows its Preview, not Occurrences', async () => {
      const app = fakeApp({
        'sketch.md': { content: 'ciao drawing data', cache: { frontmatter: { 'excalidraw-plugin': 'parsed' } } },
      });

      const data = (await search(app, 'ciao', { withIndex: true })).get('sketch.md');

      expect(data?.snippetWords).toEqual([]);
      expect(data?.renderPreview).toBe(true);
    });

    it('with task:, a note shows the lines of its tasks and no Preview', async () => {
      const app = fakeApp({ 'alpha.md': ALPHA });

      const data = (await search(app, 'task:')).get('alpha.md');

      expect(data?.taskLines).toEqual([
        { line: 1, done: false },
        { line: 2, done: true },
        { line: 3, done: false },
      ]);
      expect(data?.snippetWords).toEqual([]);
      expect(data?.renderPreview).toBe(false);
      expect(data?.offersPreview).toBe(false);
    });

    it('with task-todo:, a note shows only the lines of its open tasks', async () => {
      const app = fakeApp({ 'alpha.md': ALPHA });

      const data = (await search(app, 'task-todo:')).get('alpha.md');

      expect(data?.taskLines).toEqual([{ line: 1, done: false }, { line: 3, done: false }]);
    });

    it('with ciao task:, a note shows both its Occurrences and its task lines', async () => {
      const app = fakeApp({ 'alpha.md': ALPHA });

      const data = (await search(app, 'ciao task:', { withIndex: true })).get('alpha.md');

      expect(data?.snippetWords).toEqual(['ciao']);
      expect(data?.taskLines.map(t => t.line)).toEqual([1, 2, 3]);
    });

    it('without a task filter, a note shows no task lines', async () => {
      const app = fakeApp({ 'alpha.md': ALPHA });

      const data = (await search(app, '#idea')).get('alpha.md');

      expect(data?.taskLines).toEqual([]);
    });

    it('with highlight:kafka, a note looks for its Highlights containing kafka and offers its Preview', async () => {
      const app = fakeApp({ 'streams.md': { content: 'read about ==Kafka streams== today' } });

      const data = (await search(app, 'highlight:kafka')).get('streams.md');

      expect(data?.highlightCriterion).toEqual({ colours: [], word: 'kafka' });
      expect(data?.renderPreview).toBe(false);
      expect(data?.offersPreview).toBe(true);
    });

    it('without the highlight filter, a note looks for no Highlights', async () => {
      const app = fakeApp({ 'alpha.md': ALPHA });

      const data = (await search(app, '#idea')).get('alpha.md');

      expect(data?.highlightCriterion).toBeUndefined();
    });

    it('an Excalidraw drawing never looks for Highlights, even under the highlight filter', async () => {
      const app = fakeApp({
        'sketch.md': { content: '==kafka==', cache: { frontmatter: { 'excalidraw-plugin': 'parsed' } } },
      });
      const sketch = app.vault.getAbstractFileByPath('sketch.md') as TFile;
      // The filter already leaves drawings out of the results: build the Data of one directly.
      const outcome = await new Finder(app).getResults('highlight:');

      const data = buildResultData(app, sketch, outcome);

      expect(data.highlightCriterion).toBeUndefined();
      expect(data.renderPreview).toBe(true);
      expect(data.offersPreview).toBe(false);
    });

    it('a canvas found by free text shows the Occurrences of its node text and offers its Preview on request', async () => {
      const board = { nodes: [{ id: 'a1', type: 'text', text: 'ciao a tutti', x: 0, y: 0 }], edges: [] };
      const app = fakeApp({ 'board.canvas': { content: JSON.stringify(board) } });

      const data = (await search(app, 'ciao', { withIndex: true })).get('board.canvas');

      expect(data?.snippetWords).toEqual(['ciao']);
      expect(data?.renderPreview).toBe(false);
      expect(data?.offersPreview).toBe(true);
    });

    it.each([
      ['JSON', 'data.json', JSON.stringify({ greeting: 'ciao a tutti' })],
      ['Base', 'views.base', 'views:\n  - type: table\n    name: ciao a tutti\n'],
      ['SVG', 'diagram.svg', '<svg xmlns="http://www.w3.org/2000/svg"><text>ciao a tutti</text></svg>'],
    ])('a %s file found by free text shows its Occurrences and offers its Preview on request', async (_, path, content) => {
      const app = fakeApp({ [path]: { content } });

      const data = (await search(app, 'ciao', { withIndex: true })).get(path);

      expect(data?.snippetWords).toEqual(['ciao']);
      expect(data?.renderPreview).toBe(false);
      expect(data?.offersPreview).toBe(true);
    });

    it('a PDF found by its extracted text shows its Occurrences and offers its Preview on request', async () => {
      const app = fakeApp({ 'scan.pdf': {} });

      await SearchIndex.getInstance(app).buildIndex();
      fakeExtraction(app, 'scan.pdf', 'Fattura numero 42');

      const data = (await search(app, 'pdf fattura')).get('scan.pdf');

      expect(data?.snippetWords).toEqual(['fattura']);
      expect(data?.renderPreview).toBe(false);
      expect(data?.offersPreview).toBe(true);
    });

    it('a PDF without extracted text, found by its title, shows its Preview, not Occurrences', async () => {
      const app = fakeApp({ 'fattura.pdf': {} });

      const data = (await search(app, 'pdf fattura', { withIndex: true })).get('fattura.pdf');

      expect(data?.snippetWords).toEqual([]);
      expect(data?.renderPreview).toBe(true);
      expect(data?.offersPreview).toBe(false);
    });

    it('a non-markdown file found by free text shows its Preview, not Occurrences', async () => {
      const app = fakeApp({ 'ciao-diagram.png': {} });

      const data = (await search(app, 'ciao', { withIndex: true })).get('ciao-diagram.png');

      expect(data?.snippetWords).toEqual([]);
      expect(data?.renderPreview).toBe(true);
      expect(data?.offersPreview).toBe(false);
    });
  });
});
