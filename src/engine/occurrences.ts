import { escapeRegExp } from "./escapeRegExp";
import { TaskLine } from "./ResultData";
import { Highlight, highlightsIn, matchesHighlight } from "./search-filters/HighlightFilter";
import { HighlightColour, HighlightCriterion } from "./search-filters/types";

export const OCCURRENCE_CONTEXT_WORDS = 5;

export const MAX_TASK_LINES = 3;

export const MAX_HIGHLIGHTS = 3;

/** One passage of a note around one or more searched words, never longer than its line. */
export interface Passage {
  line: number;
  text: string;
  highlights: Array<[number, number]>;
  cutStart: boolean;
  cutEnd: boolean;
}

export interface TaskText {
  done: boolean;
  text: string;
  highlights: Array<[number, number]>;
}

export interface HighlightSpan {
  start: number;
  end: number;
  colour?: HighlightColour;
}

/**
 * One passage of a note around one or more Highlights the query asked for, never longer than its
 * line. The `==` marks of every Highlight on the line are left out of `text`.
 */
// TODO questo dovrebbe essere gestito tramite un file appostio degli highlights
export interface HighlightPassage {
  line: number;
  text: string;
  highlights: HighlightSpan[];
  occurrences: Array<[number, number]>;
  cutStart: boolean;
  cutEnd: boolean;
}

/**
 * The text a Body draws from a note: its Highlights, its task lines and its Occurrences, in this
 * order, never the same line twice.
 */
export interface BodyText {
  highlights: HighlightPassage[];
  /** Highlights left out after the first `maxHighlights`, counted one by one, not by passage. */
  hiddenHighlights: number;
  passages: Passage[];
  tasks: TaskText[];
  hiddenTasks: number;
}

interface Span {
  start: number;
  end: number;
}

export function findOccurrences(text: string, words: string[]): Passage[] {
  return passagesIn(text.split('\n'), wordsPattern(words));
}

export function bodyText(
  content: string,
  words: string[],
  taskLines: TaskLine[],
  highlight?: HighlightCriterion,
  { maxTasks = MAX_TASK_LINES, maxHighlights = MAX_HIGHLIGHTS }: { maxTasks?: number; maxHighlights?: number } = {}
): BodyText {
  const lines = content.split('\n');
  const pattern = wordsPattern(words);
  const allHighlights = highlight ? highlightPassagesIn(lines, highlight, pattern) : [];
  const shownHighlights = firstHighlights(allHighlights, maxHighlights);
  const highlightLineNumbers = new Set(shownHighlights.map(passage => passage.line));
  const taskLinesLeft = taskLines.filter(task => !highlightLineNumbers.has(task.line));
  const shown = taskLinesLeft.slice(0, maxTasks);
  // Every matching Highlight line, shown or counted in "+N": an Occurrence there would show it raw, `==` and all.
  const shownLineNumbers = new Set([...allHighlights.map(passage => passage.line), ...shown.map(task => task.line)]);
  const tasks = shown
    .map(task => {
      const text = taskText(lines[task.line] ?? '');
      const highlights = pattern ? matchSpans(text, pattern).map((m): [number, number] => [m.start, m.end]) : [];

      return { done: task.done, text, highlights };
    })
    .filter(task => task.text.length > 0);

  return {
    highlights: shownHighlights,
    hiddenHighlights: countHighlights(allHighlights) - countHighlights(shownHighlights),
    passages: passagesIn(lines, pattern).filter(p => !shownLineNumbers.has(p.line)),
    tasks,
    hiddenTasks: taskLinesLeft.length - shown.length,
  };
}

/** The passages that start before `max` Highlights are shown: the last one may hold a few more. */
function firstHighlights(passages: HighlightPassage[], max: number): HighlightPassage[] {
  const shown: HighlightPassage[] = [];
  let count = 0;

  for (const passage of passages) {
    if (count >= max) break;

    shown.push(passage);
    count += passage.highlights.length;
  }

  return shown;
}

function countHighlights(passages: HighlightPassage[]): number {
  return passages.reduce((sum, passage) => sum + passage.highlights.length, 0);
}

interface LineSpan extends HighlightSpan {
  occurrence?: boolean;
}

/**
 * The Highlights the criterion asks for, with context, in reading order. The searched words on their
 * lines come along, marked as Occurrences: the line is never shown again as one.
 */
function highlightPassagesIn(lines: string[], criterion: HighlightCriterion, pattern: RegExp | null): HighlightPassage[] {
  const byLine = new Map<number, Highlight[]>();

  for (const found of highlightsIn(lines.join('\n'))) {
    byLine.set(found.line, [...(byLine.get(found.line) ?? []), found]);
  }

  return [...byLine].flatMap(([line, onLine]) => {
    let text = '';
    let pos = 0;
    const spans: HighlightSpan[] = [];

    for (const found of onLine) {
      text += lines[line].slice(pos, found.start);

      const start = text.length;

      text += found.text;

      if (matchesHighlight(found, criterion)) spans.push({ start, end: text.length, colour: found.colour });

      pos = found.end;
    }

    text += lines[line].slice(pos);

    if (spans.length === 0) return [];

    const words: LineSpan[] = pattern ? matchSpans(text, pattern).map(span => ({ ...span, occurrence: true })) : [];
    const lineSpans: LineSpan[] = [...spans, ...words].sort((a, b) => a.start - b.start);

    return windowsAround(text, lineSpans).map(window => ({
      line,
      text: window.text,
      highlights: window.spans
        .filter(span => !span.occurrence)
        .map(span => ({ start: span.start, end: span.end, colour: span.colour })),
      occurrences: window.spans.filter(span => span.occurrence).map((span): [number, number] => [span.start, span.end]),
      cutStart: window.cutStart,
      cutEnd: window.cutEnd,
    }));
  });
}

function passagesIn(lines: string[], pattern: RegExp | null): Passage[] {
  if (!pattern) return [];

  return lines.flatMap((lineText, line) =>
    windowsAround(lineText, matchSpans(lineText, pattern)).map(window => ({
      line,
      text: window.text,
      highlights: window.spans.map((span): [number, number] => [span.start, span.end]),
      cutStart: window.cutStart,
      cutEnd: window.cutEnd,
    })));
}

interface Window<S extends Span> {
  text: string;
  spans: S[];
  cutStart: boolean;
  cutEnd: boolean;
}

function windowsAround<S extends Span>(lineText: string, spans: S[]): Array<Window<S>> {
  if (spans.length === 0) return [];

  const tokens = matchSpans(lineText, /\S+/g);
  const windows: Array<{ from: number; to: number; spans: S[] }> = [];

  for (const span of spans) {
    const first = tokens.findIndex(t => t.end > span.start);
    let last = first;

    while (last + 1 < tokens.length && tokens[last + 1].start < span.end) last++;
    const from = Math.max(0, first - OCCURRENCE_CONTEXT_WORDS);
    const to = Math.min(tokens.length - 1, last + OCCURRENCE_CONTEXT_WORDS);
    const previous = windows[windows.length - 1];

    if (previous && from <= previous.to + 1) {
      previous.to = Math.max(previous.to, to);
      previous.spans.push(span);
    } else {
      windows.push({ from, to, spans: [span] });
    }
  }

  return windows.map(({ from, to, spans: inWindow }) => {
    const offset = tokens[from].start;

    return {
      text: lineText.slice(offset, tokens[to].end),
      spans: inWindow.map(span => ({ ...span, start: span.start - offset, end: span.end - offset })),
      cutStart: from > 0,
      cutEnd: to < tokens.length - 1,
    };
  });
}

function taskText(lineText: string): string {
  return lineText.replace(/^\s*(?:[-*+]|\d+\.)\s*\[.\]\s*/, '').trim();
}

function matchSpans(lineText: string, pattern: RegExp): Span[] {
  return [...lineText.matchAll(pattern)].map(m => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length }));
}

/** One case-insensitive pattern for all the words, longest first so a word wins over its own prefix. */
function wordsPattern(words: string[]): RegExp | null {
  const alternatives = words
    .filter(word => word.length > 0)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);

  return alternatives.length > 0 ? new RegExp(alternatives.join('|'), 'gi') : null;
}
