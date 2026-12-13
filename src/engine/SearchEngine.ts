import { TFile } from "obsidian";

/**
 * A file the free text matched, with the words found in it as they appear in the file: a prefix
 * or a near spelling is not the word typed, and the Occurrences need the word as written.
 */
export interface FreeTextMatch {
  file: TFile;
  words: string[];
}

/** The distinct words of the free text, in lower case: what a match reports when it cannot tell which words it found. */
export function freeTextWords(freeText: string): string[] {
  return [...new Set(freeText.toLowerCase().split(/\s+/))];
}

/** Matches free text against the Index. One at a time, interchangeable without touching the filters. */
export interface SearchEngine {
  /** The candidate files the free text matches, best first. Files outside `files` never come back. */
  match(freeText: string, files: TFile[]): Promise<FreeTextMatch[]>;
}
