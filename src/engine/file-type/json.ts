import { TFile } from "obsidian";

export function isJson(file: TFile): boolean {
  return file.extension.toLowerCase() === 'json';
}
