import { App, TFile } from "obsidian";

/**
 * Whether a file has a Text. Only markdown files do for now, Excalidraw drawings included; every
 * other file type is found by its title.
 */
export function hasText(file: TFile): boolean {
  return file.extension.toLowerCase() === 'md';
}

/**
 * The Text of a file, what free text and Occurrences work on, or null when it has none. A read
 * error is thrown to the caller, which decides what an unreadable file means for it.
 */
export async function getFileText(app: App, file: TFile): Promise<string | null> {
  if (!hasText(file)) return null;

  return app.vault.cachedRead(file);
}
