import { App, TFile } from "obsidian";
import { isNote } from "./file-type/excalidraw";
import { canvasText, isCanvas } from "./file-type/canvas";

/**
 * Whether a file has a Text: markdown files, Excalidraw drawings included, and canvases. Every
 * other file type is found by its title.
 */
export function hasText(file: TFile): boolean {
  return file.extension.toLowerCase() === 'md' || isCanvas(file);
}

/**
 * Whether a file found by free text shows Occurrences: one whose Text is words a person wrote, a
 * note or a canvas. A drawing's Text is its encoded scene: it shows its Preview instead.
 */
export function showsOccurrences(app: App, file: TFile): boolean {
  return isNote(app, file) || isCanvas(file);
}

/**
 * The Text of a file, what free text and Occurrences work on, or null when it has none. A read
 * error is thrown to the caller, which decides what an unreadable file means for it.
 */
export async function getFileText(app: App, file: TFile): Promise<string | null> {
  if (!hasText(file)) return null;

  const content = await app.vault.cachedRead(file);

  return isCanvas(file) ? canvasText(content) : content;
}
