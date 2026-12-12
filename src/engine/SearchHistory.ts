import { HISTORY_MAX_ENTRIES } from "src/const";

export class SearchHistory {
  private static _instance: SearchHistory | null;
  private entries: string[] = [];
  private persist: (entries: string[]) => void = () => {};

  public static getInstance(): SearchHistory {
    if (!SearchHistory._instance) {
      SearchHistory._instance = new SearchHistory();
    }

    return SearchHistory._instance;
  }

  init(entries: string[], persist: (entries: string[]) => void): void {
    this.entries = entries.slice(0, HISTORY_MAX_ENTRIES);
    this.persist = persist;
  }

  add(query: string): void {
    const trimmed = query.trim();

    if (!trimmed) return;

    this.entries = [trimmed, ...this.entries.filter(e => e !== trimmed)].slice(0, HISTORY_MAX_ENTRIES);
    this.persist(this.entries);
  }

  getAll(): string[] {
    return [...this.entries];
  }
}
