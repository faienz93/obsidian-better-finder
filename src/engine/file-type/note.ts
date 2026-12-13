import { App, TFile } from "obsidian";
import { isExcalidraw } from "./excalidraw";

export function isMarkdown(file: TFile): boolean {
  return file.extension.toLowerCase() === 'md';
}

export function isNote(app: App, file: TFile): boolean {
  return isMarkdown(file) && !isExcalidraw(app, file);
}
