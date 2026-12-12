import { App, ListItemCache, TFile } from "obsidian";
import { SearchOutcome } from "../Finder";
import { ImagePreview } from "../component/ui/ImagePreview";
import { getFileTags } from "./fileTags";
import { isNote } from "./file-type/excalidraw";
import { showsOccurrences } from "./fileText";
import { fileTypeIcon, FileTypeIcon } from "./fileTypeIcon";
import { isDoneTask } from "./search-filters/TaskFilter";
import { matchesTag } from "./search-filters/TagsFilter";
import { HighlightCriterion, TaskStatus } from "./search-filters/types";

export interface ResultData {
  file: TFile;
  tags: string[];
  searchedTags: string[];
  typeIcon?: FileTypeIcon;
  taskInfo?: {
    done: number;
    total: number;
  };
  renderPreview?: boolean;
  snippetWords: string[];
  taskLines: TaskLine[];
  highlightCriterion?: HighlightCriterion;
  offersPreview: boolean;
}

export interface TaskLine {
  line: number;
  done: boolean;
}

/** Reads only cached metadata and the canvas tag common cache, never file contents. */
export function buildResultData(app: App, file: TFile, outcome: SearchOutcome): ResultData {
  const { parsed } = outcome;
  const tags = getFileTags(file, app);
  const searchedTags = tags.filter(tag => parsed.tags.some(queryTag => matchesTag(tag, queryTag)));
  const snippetWords = showsOccurrences(app, file) ? outcome.matchedWords.get(file.path) ?? [] : [];
  const tasks = parsed.taskFilter ? tasksOf(app, file) : [];
  const taskLines = isNote(app, file) && parsed.taskFilter ? pickTaskLines(tasks, parsed.taskFilter) : [];
  const highlightCriterion = isNote(app, file) ? parsed.highlightFilter : undefined;
  const showsOccurrencesOrHighlights = snippetWords.length > 0 || highlightCriterion !== undefined;

  return {
    file,
    tags,
    searchedTags,
    typeIcon: fileTypeIcon(app, file),
    taskInfo: parsed.taskFilter ? countTasks(tasks) : undefined,
    renderPreview: ImagePreview.hasPreview(app, file, { hasSnippet: showsOccurrencesOrHighlights || taskLines.length > 0 }),
    snippetWords,
    taskLines,
    highlightCriterion,
    offersPreview: showsOccurrencesOrHighlights && ImagePreview.hasPreview(app, file, { hasSnippet: false }),
  };
}

function tasksOf(app: App, file: TFile): ListItemCache[] {
  return app.metadataCache.getFileCache(file)?.listItems?.filter(i => i.task) || [];
}

function countTasks(tasks: ListItemCache[]): { done: number; total: number } {
  return { done: tasks.filter(t => isDoneTask(t.task)).length, total: tasks.length };
}

function pickTaskLines(tasks: ListItemCache[], status: TaskStatus): TaskLine[] {
  return tasks
    .map(task => ({ line: task.position.start.line, done: isDoneTask(task.task) }))
    .filter(task => status === 'all' || task.done === (status === 'done'));
}
