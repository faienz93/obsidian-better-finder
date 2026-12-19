import { App, Component, SuggestModal } from "obsidian";
import { Finder, SearchOutcome, SearchResult, isCommand } from "./Finder";
import { ModalUI } from "./component/Modal/ModalUI";
import { SearchUIHelper } from "./SearchUIHelper";
import { SearchHistory } from "./engine/SearchHistory";
import { LatestSearch } from "./engine/LatestSearch";
import { buildResultData } from "./engine/ResultData";
import { HighlightColour } from "./engine/SearchStrategy";
import { Body } from "./component/ui/Body";
import { FilterColour } from "./component/ui/FilterColour";
import { i18n } from "./const";
import "./FinderModal.css";

class FinderModal extends SuggestModal<SearchResult> {
  private core: Finder;
  private latestSearch: LatestSearch;
  private uiHelper!: SearchUIHelper;
  // Rows are drawn from the search that settled, not from the input, which may already hold a newer query.
  private outcome: SearchOutcome | null = null;
  // Owns the markdown rendered by Previews, so it is released when the Modal closes.
  private previewComponent = new Component();
  private body: Body;
  private filterColour: FilterColour | null = null;

  constructor(app: App) {
    super(app);
    this.core = new Finder(app);
    this.latestSearch = new LatestSearch(this.core);
    this.body = new Body(app, this.previewComponent);
  }

  onOpen(): void {
    this.previewComponent.load();
    this.modalEl.addClass('better-finder-modal');
    const promptEl = this.modalEl.querySelector('.prompt-input-container');

    if (promptEl) {
      const hintWrapper = createDiv();

      promptEl.insertAdjacentElement('afterend', hintWrapper);
      this.uiHelper = new SearchUIHelper(this.app, this.core, hintWrapper, {
        onHintClick: (label) => this.appendToQuery(label),
        onDateFilterClick: (value) => this.applyDateValue(value),
        onHighlightColourClick: (colour) => this.toggleHighlightColour(colour),
      });
    }

    this.inputEl.addEventListener('input', () => {
      this.uiHelper?.onInput(this.inputEl.value, this.inputEl);
    });
    this.filterColour = new FilterColour(this.inputEl);
  }

  onClose(): void {
    super.onClose();
    this.filterColour?.destroy();
    this.filterColour = null;
    this.latestSearch.cancel();
    this.body.reset();
    this.previewComponent.unload();
    this.core.dispose();
  }

  async getSuggestions(query: string): Promise<SearchResult[]> {
    if (this.core.waitsForIndex(query)) {
      this.showIndexing();
    }

    this.outcome = await this.latestSearch.run(query);
    // Obsidian redraws every Item for the new results: the old ones no longer need reading.
    this.body.reset();

    return this.outcome.results;
  }

  /** Drops the old Items, so Enter cannot open one, and says the Index is being built until the search settles. */
  private showIndexing(): void {
    const emptyStateText = this.emptyStateText;

    this.emptyStateText = i18n.indexing;
    this.onNoSuggestion();
    this.emptyStateText = emptyStateText;
  }

  renderSuggestion(result: SearchResult, el: HTMLElement) {
    this.renderResult(result, el);
  }

  renderModalItem(result: SearchResult, el: HTMLElement) {
    this.renderResult(result, el);
  }

  onChooseSuggestion(result: SearchResult) {
    SearchHistory.getInstance().add(this.inputEl.value);
    this.core.openResult(result);
  }

  private renderResult(result: SearchResult, el: HTMLElement): void {
    el.empty();

    if (isCommand(result)) {
      this.core.renderCommand(result, el);

      return;
    }

    if (!this.outcome) return;

    new ModalUI(el, this.body).render(buildResultData(this.app, result, this.outcome));
  }

  private appendToQuery(token: string): void {
    this.inputEl.value = SearchUIHelper.toggleFilter(this.inputEl.value, token);
    this.inputEl.dispatchEvent(new Event('input'));
    this.inputEl.focus();
  }

  private applyDateValue(value: string): void {
    this.inputEl.value = SearchUIHelper.toggleDateValue(this.inputEl.value, value);
    this.inputEl.dispatchEvent(new Event('input'));
    this.inputEl.focus();
  }

  private toggleHighlightColour(colour: HighlightColour): void {
    this.inputEl.value = SearchUIHelper.toggleHighlightColour(this.inputEl.value, colour);
    this.inputEl.dispatchEvent(new Event('input'));
    this.inputEl.focus();
  }
}

export default FinderModal;
