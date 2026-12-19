import { App, TFile } from "obsidian";
import { HintsType } from "src/component/ui/HintBar";
import { SearchIndex } from "./SearchIndex";
import { SearchEngine } from "./SearchEngine";
import {
  ParsedQuery, QueryField, QueryReader, QueryToken, Narrowing,
  TagsFilter, ModifiedFilter, CreatedFilter,
  FileTypeGroup, PdfFilter, ImageFilter, CanvasFilter, JsonFilter, BaseFilter,
  TitleFilter, CommandFilter, TaskFilter, PathFilter, ExcalidrawFilter, HighlightFilter,
  NegationFilter, MetadataFilter,
} from "./search-filters";

export type { ParsedQuery, DateRange, TaskStatus, HighlightCriterion, HighlightColour } from "./search-filters";
export { SearchFilter } from "./search-filters";

export interface FreeTextResults {
  files: TFile[];
  matchedWords: Map<string, string[]>;
}

const TOKEN = /(?:[^\s"]+|"[^"]*"?)+/g;
const KEY_VALUE = /^([a-zA-Z][\w-]*):([\s\S]*)$/;

type Reader = QueryReader<QueryField>;

interface Owner {
  reader: Reader;
  token: QueryToken;
}

// A stretch of the Query, in [start, end) offsets, that a Filter owns.
interface FilterWord {
  filter: HintsType;
  start: number;
  end: number;
}

function unquote(value: string): string {
  return value.replace(/^"|"$/g, '');
}

// Generic so that the field written and the value read keep one type.
function readInto<K extends QueryField>(parsed: ParsedQuery, reader: QueryReader<K>, token: QueryToken): void {
  parsed[reader.field] = reader.read(token, parsed[reader.field]);
}

function narrow<K extends QueryField>(files: TFile[], narrowing: Narrowing<K>, parsed: ParsedQuery, app: App): TFile[] {
  return narrowing.filter(files, parsed[narrowing.field], app);
}

export class SearchStrategyFactory {
  private readonly command = new CommandFilter();
  private readonly tags = new TagsFilter();
  private readonly negation = new NegationFilter();
  private readonly created = new CreatedFilter();
  private readonly modified = new ModifiedFilter();
  private readonly pdf = new PdfFilter();
  private readonly image = new ImageFilter();
  private readonly canvas = new CanvasFilter();
  private readonly json = new JsonFilter();
  private readonly base = new BaseFilter();
  private readonly excalidraw = new ExcalidrawFilter();
  private readonly title = new TitleFilter();
  private readonly task = new TaskFilter();
  private readonly path = new PathFilter();
  private readonly highlightFilter = new HighlightFilter();
  private readonly metadata = new MetadataFilter();

  /** Every Filter that reads tokens. A `key:value` whose key none of them owns is a property. */
  private readonly readers: Reader[] = [
    this.tags, this.negation, this.created, this.modified,
    this.pdf, this.image, this.canvas, this.json, this.base, this.excalidraw,
    this.title, this.task, this.path, this.highlightFilter,
  ];

  /**
   * Applied in turn to the files. Highlight and the title Scope are not here: highlight reads file
   * contents, so it narrows asynchronously before the free text; the title Scope narrows it.
   */
  private readonly narrowings: Array<Narrowing<QueryField>> = [
    this.tags, this.created, this.modified, this.path, new FileTypeGroup(), this.metadata, this.negation, this.task,
  ];

  private readonly byPrefix = new Map<string, Reader>();
  private readonly byKey = new Map<string, Reader>();
  private readonly byKeyword = new Map<string, Reader>();
  private static _instance: SearchStrategyFactory;

  private constructor() {
    for (const reader of this.readers) {
      if (reader.prefix) this.register(this.byPrefix, reader.prefix, reader);

      reader.keys.forEach(key => this.register(this.byKey, key, reader));
      reader.keywords.forEach(keyword => this.register(this.byKeyword, keyword, reader));
    }
  }

  /** The hint bar chips, in the order they are shown. */
  get hints(): HintsType[] {
    return [
      this.tags, this.created, this.modified, this.command, this.title, this.task,
      this.pdf, this.image, this.canvas, this.json, this.base, this.path, this.excalidraw,
      this.negation, this.metadata, this.highlightFilter,
    ];
  }

  public static getInstance(): SearchStrategyFactory {
    if (!SearchStrategyFactory._instance) {
      SearchStrategyFactory._instance = new SearchStrategyFactory();
    }

    return SearchStrategyFactory._instance;
  }

  /** Two Filters owning one shape would make the result depend on registration order. */
  private register(owners: Map<string, Reader>, shape: string, reader: Reader): void {
    if (owners.has(shape)) {
      throw new Error(`Query shape owned twice: ${shape}`);
    }

    owners.set(shape, reader);
  }

  filter(files: TFile[], parsed: ParsedQuery, app: App): TFile[] {
    const results = this.narrowings.reduce((kept, narrowing) => narrow(kept, narrowing, parsed, app), files);

    if (parsed.scope === 'title') {
      return this.title.filter(results, parsed.freeText, app);
    }

    return results;
  }

  async filterFreeText(files: TFile[], parsed: ParsedQuery, app: App): Promise<FreeTextResults> {
    // Reads file contents, so it narrows here, asynchronously, before the free text runs.
    if (parsed.highlightFilter) {
      files = await this.highlightFilter.filterAsync(files, parsed.highlightFilter, app);
    }

    if (!parsed.freeText) {
      return { files: files.sort((a, b) => b.stat.mtime - a.stat.mtime), matchedWords: new Map() };
    }

    const searchIndex = SearchIndex.getInstance(app);

    // A Query typed while the Index is built waits for it: there is no second way of matching.
    await searchIndex.whenReady();

    // Filters only narrowed the candidates: the Search engine matches them whatever the filters were.
    const engine: SearchEngine = searchIndex;
    const matches = await engine.match(parsed.freeText, files);

    return {
      files: matches.map(m => m.file),
      matchedWords: new Map<string, string[]>(matches.map(m => [m.file.path, m.words])),
    };
  }

  parse(input: string): ParsedQuery {
    const trimmedInput = input.trim();
    const result: ParsedQuery = {
      rawInput: trimmedInput,
      isCommandMode: false,
      tags: [],
      fileTypes: [],
      negations: { extensions: [], tags: [] },
      metadataFilters: [],
      freeText: '',
    };
    const command = this.command.extract(trimmedInput);

    if (command.isCommandMode) {
      result.isCommandMode = true;
      result.commandText = command.commandText;

      return result;
    }

    const { owners, freeWords } = this.tokenize(trimmedInput);

    for (const { reader, token } of owners) {
      readInto(result, reader, token);
    }

    result.freeText = freeWords.join(' ');

    return result;
  }

  /** The chips the Query switches on: every Filter that owns one of its words, even half typed. */
  activeHints(query: string): HintsType[] {
    return [...new Set(this.filterWords(query).map(word => word.filter))];
  }

  /**
   * The [start, end) offsets of the Query coloured as Filters: the same words that light a chip, so
   * the colour and the chips cannot disagree.
   */
  filterRanges(query: string): Array<[number, number]> {
    return this.filterWords(query).map(({ start, end }) => [start, end]);
  }

  /**
   * Where each Filter sits in the Query, in offsets of the untrimmed Query: every word whose shape a
   * Filter owns, plus the next word a bare key owns as its value. In command mode, only the `>`.
   */
  private filterWords(query: string): FilterWord[] {
    if (this.command.extract(query).isCommandMode) {
      const at = query.indexOf('>');

      return [{ filter: this.command, start: at, end: at + 1 }];
    }

    const words = [...query.matchAll(TOKEN)].map(match => {
      const start = match.index ?? 0;

      return { word: match[0], start, end: start + match[0].length };
    });
    const found: FilterWord[] = [];

    for (let i = 0; i < words.length; i++) {
      const { word, start, end } = words[i];
      const owner = this.ownerOf(word);

      if (!owner) continue;

      found.push({ filter: owner.reader, start, end });

      const next = words[i + 1];

      if (next !== undefined && this.ownsNextWord(owner, next.word)) {
        found.push({ filter: owner.reader, start: next.start, end: next.end });
        i++;
      }
    }

    return found;
  }

  /**
   * The words of the Query without those the Filter labelled `label` owns, values included: the
   * same words that light its chip, so the chip goes off.
   */
  withoutFilter(query: string, label: string): string[] {
    const trimmed = query.trim();

    if (label === this.command.label) {
      const command = this.command.extract(trimmed);

      return command.isCommandMode ? command.commandText?.match(TOKEN) ?? [] : trimmed.match(TOKEN) ?? [];
    }

    const target = this.hints.find(hint => hint.label === label);
    const words = trimmed.match(TOKEN) ?? [];
    const kept: string[] = [];

    for (let i = 0; i < words.length; i++) {
      const owner = this.ownerOf(words[i]);

      if (!owner || owner.reader !== target) {
        kept.push(words[i]);
        continue;
      }

      if (this.ownsNextWord(owner, words[i + 1])) i++;
    }

    return kept;
  }

  /** Splits the Query into the tokens Filters own and the words left for the free text. */
  private tokenize(query: string): { owners: Owner[]; freeWords: string[] } {
    const words = query.match(TOKEN) ?? [];
    const owners: Owner[] = [];
    const freeWords: string[] = [];

    for (let i = 0; i < words.length; i++) {
      const owner = this.ownerOf(words[i]);

      if (!owner) {
        freeWords.push(words[i]);
        continue;
      }

      const { reader, token } = owner;

      if (token.value === '' && reader.takesValue) {
        const next = words[i + 1];

        if (this.ownsNextWord(owner, next)) {
          token.value = unquote(next);
          i++;
        } else if (!reader.valueOptional) {
          continue;
        }
      } else if (!reader.accepts(token.value)) {
        continue;
      }

      owners.push(owner);

      const kept = reader.freeTextOf(token);

      if (kept) freeWords.push(kept);
    }

    return { owners, freeWords };
  }

  /** A bare key takes the next word as its value, as long as no Filter owns it and it is a value it reads. */
  private ownsNextWord(owner: Owner, next: string | undefined): next is string {
    return owner.token.value === '' && owner.reader.takesValue && next !== undefined
      && !this.ownerOf(next) && owner.reader.accepts(unquote(next));
  }

  /** The Filter a word belongs to by its shape, or nothing when it is free text. */
  private ownerOf(word: string): Owner | undefined {
    const prefixed = this.byPrefix.get(word[0]);

    if (prefixed) {
      const value = word.slice(1);

      return prefixed.accepts(value) ? { reader: prefixed, token: { key: word[0], value } } : undefined;
    }

    const keyValue = KEY_VALUE.exec(word);

    if (keyValue) {
      const key = keyValue[1].toLowerCase();
      const value = unquote(keyValue[2]);
      const keyed = this.byKey.get(key);

      if (keyed) return { reader: keyed, token: { key, value } };

      return this.metadata.accepts(value) ? { reader: this.metadata, token: { key, value } } : undefined;
    }

    const keyword = this.byKeyword.get(word.toLowerCase());

    return keyword ? { reader: keyword, token: { key: '', value: word } } : undefined;
  }
}
