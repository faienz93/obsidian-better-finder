import { TFile } from "obsidian";

export function isBase(file: TFile): boolean {
  return file.extension.toLowerCase() === 'base';
}
