import { ItemView, WorkspaceLeaf, TFile, Menu } from "obsidian";
import { Finder, SearchOutcome, SearchResult, isCommand } from "./Finder";
import { i18n } from "./const";
import { CardUI } from "./component/Card/CardUI";
import { SearchBar } from "./component/ui/SearchBar";
import { SearchUIHelper } from "./SearchUIHelper";
import { SearchHistory } from "./engine/SearchHistory";
import { LatestSearch } from "./engine/LatestSearch";
import { buildResultData } from "./engine/ResultData";
import { HighlightColour } from "./engine/SearchStrategy";
import { FilterColour } from "./component/ui/FilterColour";

export const FINDER_VIEW_TYPE = "better-finder-view";

const PAGE_SIZE = 20;

export class FinderMoodboard extends ItemView {
  private core: Finder;
  private latestSearch: LatestSearch;
  private cardContainer!: CardUI;
  private searchBar!: SearchBar;
  private uiHelper!: SearchUIHelper;
  private outcome: SearchOutcome | null = null;
  private renderedCount = 0;
  private sentinel: HTMLElement | null = null;
  private observer: IntersectionObserver | null = null;
  private historyIndex = -1;
  private filterColour: FilterColour | null = null;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
    this.core = new Finder(this.app);
    this.latestSearch = new LatestSearch(this.core);
    this.navigation = true;
  }

  getViewType(): string {
    return FINDER_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Better Finder";
  }

  getIcon(): string {
    return "search";
  }

  async onOpen(): Promise<void> {
    this.buildUI();
  }

  async onClose(): Promise<void> {
    this.filterColour?.destroy();
    this.filterColour = null;
    this.latestSearch.cancel();
    this.destroyObserver();
    this.cardContainer?.empty();
    this.core.dispose();
    this.contentEl.empty();
  }

  private buildUI(): void {
    this.searchBar = new SearchBar(this.contentEl);
    this.uiHelper = new SearchUIHelper(this.app, this.core, this.searchBar.containerEl, {
      onHintClick: (label) => this.appendToQuery(label),
      onDateFilterClick: (value) => this.applyDateValue(value),
      onHighlightColourClick: (colour) => this.toggleHighlightColour(colour),
    });

    const toggle = this.searchBar.createToggle();

    this.searchBar.createActionButton('⤓', i18n.exportButtonTitle, () => {
      this.core.exportResults(this.allResults, this.outcome?.parsed.rawInput ?? '').catch(console.error);
    });

    this.cardContainer = new CardUI(this.searchBar.containerEl, toggle, this.app, this);
    this.searchBar.onInput((event) => {
      // Typing by hand (a trusted event) leaves history navigation.
      if (event?.isTrusted) {
        this.historyIndex = -1;
      }

      this.onSearch();
    });
    this.searchBar.onClear(() => {
      this.historyIndex = -1;
    });
    this.attachHistoryNavigation();
    this.filterColour = new FilterColour(this.searchBar.getInputEl());
  }

  private attachHistoryNavigation(): void {
    this.searchBar.getInputEl().addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;

      const history = SearchHistory.getInstance().getAll();

      if (history.length === 0) return;

      event.preventDefault();

      if (event.key === 'ArrowUp') {
        this.historyIndex = Math.min(this.historyIndex + 1, history.length - 1);
      } else {
        this.historyIndex = Math.max(this.historyIndex - 1, -1);
      }

      this.searchBar.setValue(this.historyIndex === -1 ? '' : history[this.historyIndex]);
    });
  }

  private async onSearch(): Promise<void> {
    this.uiHelper.onInput(this.searchBar.getValue(), this.searchBar.getInputEl());

    if (this.core.waitsForIndex(this.searchBar.getValue())) {
      this.showIndexing();
    }

    const outcome = await this.latestSearch.run(this.searchBar.getValue());

    this.prepareScrollResult(outcome);
  }

  /** Drops the old Cards and says the Index is being built; the settled search replaces it. */
  private showIndexing(): void {
    this.clearResults(null);
    this.cardContainer.getElement().createDiv({ cls: 'finder-indexing', text: i18n.indexing });
    this.searchBar.setCounterElement(i18n.indexing);
  }

  private clearResults(outcome: SearchOutcome | null): void {
    this.destroyObserver();
    this.outcome = outcome;
    this.renderedCount = 0;
    this.cardContainer.empty();
    this.sentinel = null;
  }

  private get allResults(): SearchResult[] {
    return this.outcome?.results ?? [];
  }

  private prepareScrollResult(outcome: SearchOutcome): void {
    const results = outcome.results;

    this.clearResults(outcome);
    this.searchBar.setCounterElement(`${results.length} ${i18n.results}`);
    this.loadMoreItems();
  }

  private handleIntersection(entries: IntersectionObserverEntry[]): void {
    if (entries[0].isIntersecting) {
      this.loadMoreItems();
    }
  }

  private loadMoreItems(): void {
    const batch = this.allResults.slice(this.renderedCount, this.renderedCount + PAGE_SIZE);

    batch.forEach(result => this.renderResult(result));
    this.renderedCount += batch.length;

    if (this.renderedCount < this.allResults.length) {
      this.attachSentinel();
    } else if (this.sentinel) {
      this.sentinel.remove();
      this.sentinel = null;
    }
  }

  private renderResult(result: SearchResult): void {
    if (isCommand(result)) {
      this.core.renderCommand(result, this.cardContainer.getElement().createDiv());

      return;
    }

    if (!this.outcome) return;

    this.cardContainer.render(
      buildResultData(this.app, result, this.outcome),
      () => {
        SearchHistory.getInstance().add(this.searchBar.getValue());
        this.core.openResult(result);
      },
      (event) => this.showContextMenu(event, result)
    );
  }

  private showContextMenu(event: MouseEvent, file: TFile): void {
    event.preventDefault();
    const menu = new Menu();

    this.app.workspace.trigger('file-menu', menu, file, 'file-explorer-context-menu');
    menu.showAtMouseEvent(event);
  }

  private attachSentinel(): void {
    if (this.sentinel) {
      this.sentinel.remove();
    }

    this.sentinel = this.cardContainer.getElement().createDiv({ cls: 'finder-scroll-sentinel' });
    this.observer = new IntersectionObserver(this.handleIntersection.bind(this), { threshold: 0 });
    this.observer.observe(this.sentinel);
  }

  private appendToQuery(token: string): void {
    this.searchBar.setValue(SearchUIHelper.toggleFilter(this.searchBar.getValue(), token));
  }

  private applyDateValue(value: string): void {
    this.searchBar.setValue(SearchUIHelper.toggleDateValue(this.searchBar.getValue(), value));
  }

  private toggleHighlightColour(colour: HighlightColour): void {
    this.searchBar.setValue(SearchUIHelper.toggleHighlightColour(this.searchBar.getValue(), colour));
  }

  private destroyObserver(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }
}
