import { SearchStrategyFactory } from "src/engine/SearchStrategy";
import "./FilterColour.css";

// Any of these can move the caret, and with it the input's horizontal scroll.
const SCROLL_EVENTS = ['scroll', 'keydown', 'keyup', 'select', 'mouseup', 'focus'];

/**
 * Colours the Filters of the Query inside the search box. The input stays the real one (focus,
 * caret, selection, IME, keys): its text goes transparent and a mirror drawn over it repeats the
 * text with the Filters wrapped in coloured spans. A contenteditable was rejected: it collapsed spaces and
 * its edits reached the views as untrusted input events, which the Moodboard history ignores.
 */
export class FilterColour {
  private mirrorEl: HTMLElement;
  private textEl: HTMLElement;
  private resizeObserver: ResizeObserver;
  private readonly render = () => this.draw();
  private readonly followScroll = () => requestAnimationFrame(() => this.alignToScroll());

  constructor(private inputEl: HTMLInputElement) {
    inputEl.parentElement?.addClass('finder-filter-colour-host');
    inputEl.addClass('finder-filter-colour-input');
    this.mirrorEl = createDiv({ cls: 'finder-filter-colour-mirror' });
    this.textEl = this.mirrorEl.createSpan({ cls: 'finder-filter-colour-text' });
    inputEl.insertAdjacentElement('afterend', this.mirrorEl);

    // Chip clicks, the history and the clear button all announce their rewrite with an input event.
    inputEl.addEventListener('input', this.render);
    SCROLL_EVENTS.forEach(type => inputEl.addEventListener(type, this.followScroll));
    this.resizeObserver = new ResizeObserver(this.render);
    this.resizeObserver.observe(inputEl);
    this.draw();
  }

  destroy(): void {
    this.inputEl.removeEventListener('input', this.render);
    SCROLL_EVENTS.forEach(type => this.inputEl.removeEventListener(type, this.followScroll));
    this.resizeObserver.disconnect();
    this.mirrorEl.remove();
    this.inputEl.removeClass('finder-filter-colour-input');
    this.inputEl.parentElement?.removeClass('finder-filter-colour-host');
  }

  private draw(): void {
    const style = getComputedStyle(this.inputEl);

    // The mirror lays the text out exactly as the input does, so each glyph sits over its caret position.
    Object.assign(this.mirrorEl.style, {
      left: `${this.inputEl.offsetLeft}px`,
      top: `${this.inputEl.offsetTop}px`,
      width: `${this.inputEl.offsetWidth}px`,
      height: `${this.inputEl.offsetHeight}px`,
      font: style.font,
      letterSpacing: style.letterSpacing,
      textIndent: style.textIndent,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      borderLeftWidth: style.borderLeftWidth,
      borderRightWidth: style.borderRightWidth,
    });
    this.fill(this.inputEl.value);
    this.alignToScroll();
    // A paste or an autocomplete scrolls the caret into view after the input event: follow it then too.
    this.followScroll();
  }

  private fill(query: string): void {
    this.textEl.empty();

    let at = 0;

    for (const [start, end] of SearchStrategyFactory.getInstance().filterRanges(query)) {
      if (start > at) this.textEl.appendText(query.slice(at, start));

      this.textEl.createSpan({ cls: 'finder-filter-coloured', text: query.slice(start, end) });
      at = end;
    }

    if (at < query.length) this.textEl.appendText(query.slice(at));
  }

  private alignToScroll(): void {
    this.textEl.style.transform = `translateX(${-this.inputEl.scrollLeft}px)`;
  }
}
