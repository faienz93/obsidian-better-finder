import { App, TFile } from "obsidian";
import { isMarkdown } from "./file-type/note";
import { isExcalidraw } from "./file-type/excalidraw";
import { Canvas, isCanvas } from "./file-type/canvas";
import { isJson } from "./file-type/json";
import { isBase } from "./file-type/base";
import { isSvg, svgText } from "./file-type/svg";
import { XbergExtractor } from "./XbergExtractor";

/** Whether a file's Text is read from the file itself, as opposed to extracted from it. */
function isReadAsText(file: TFile): boolean {
  return isMarkdown(file) || isCanvas(file) || isJson(file) || isBase(file) || isSvg(file);
}

/**
 * Whether a file has a Text: markdown files, Excalidraw drawings included, canvases, JSON, Base and
 * SVG files, and a PDF, image or Office file the extraction common cache holds text for. Every other
 * file is found by its title.
 */
export function hasText(app: App, file: TFile): boolean {
  return isReadAsText(file) || XbergExtractor.getInstance(app).extractedText(file) !== null;
}

/**
 * Whether a file found by free text shows Occurrences: any file with a Text but a drawing, whose
 * Text is its encoded scene: it shows its Preview instead.
 */
export function showsOccurrences(app: App, file: TFile): boolean {
  return hasText(app, file) && !isExcalidraw(app, file);
}

/**
 * The Text of a file, what free text and Occurrences work on, or null when it has none. A read
 * error is thrown to the caller, which decides what an unreadable file means for it.
 */
export async function getFileText(app: App, file: TFile): Promise<string | null> {
  if (!isReadAsText(file)) return XbergExtractor.getInstance(app).extractedText(file);

  const content = await app.vault.cachedRead(file);

  if (isCanvas(file)) return new Canvas(content).text;

  if (isSvg(file)) return svgText(content);

  return content;
}
