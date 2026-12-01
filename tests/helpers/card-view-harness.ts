/** Fixtures for driving CardViewShared: a minimal constructed view, and the shared reveal methods for a plain stub that calls a view's own method. */

import { CardViewShared } from '../../src/bases/card-view-shared';
import type { RevealCatchUp } from '../../src/bases/card-view-shared';
import type { VirtualItem } from '../../src/core/virtual-scroll';

/**
 * The smallest constructed CardViewShared: it runs the shared field initializers, which a prototype stub never does, so arrow-function fields such as the key watch exist.
 *
 * The mock Component registers nothing, so registerDomEvent is forwarded to the element: the key-scroll guard's scrollend listener goes through it.
 */
export class CardViewHarness extends CardViewShared {
  readonly type = 'card-view-harness';
  protected readonly viewKind = 'grid' as const;

  constructor(scrollEl: HTMLElement, containerEl: HTMLElement) {
    super({} as never);
    this.scrollEl = scrollEl;
    this.containerEl = containerEl;
    this.registerScrollSourceWatch();
  }

  // One loose signature that every overload of the real method is assignable to
  registerDomEvent(
    el: EventTarget,
    type: string,
    callback: (ev: never) => unknown,
    options?: boolean | AddEventListenerOptions
  ): void {
    el.addEventListener(type, callback, options);
  }

  onDataUpdated(): void {}
  protected teardownObservers(): void {}
  protected invalidateCardMetrics(): void {}
  protected resolveInGroupSuccessor(): number | null {
    return null;
  }
  protected mountVirtualItemByIndex(): HTMLElement | null {
    return null;
  }
  protected onEmbedPaneResize(): void {}
  protected evictGroupItems(): void {}
  protected drawExpandedGroup(): void {}
  protected isBatchLoading(): boolean {
    return false;
  }
  protected requestFillCheck(): void {}

  get running(): boolean {
    return this.isKeyScrollRunning();
  }

  /** What a keyboard-nav reveal reports as it issues a smooth scroll of `scroller`. */
  reportRevealScroll(scroller: HTMLElement): void {
    this.noteRevealScroll(scroller);
  }

  /** The three key-scroll stamps, read past their privacy. */
  get stamps(): {
    edgeKeyAt: number;
    scrollInputAt: number;
    keyScrollAt: number;
  } {
    const self = this as unknown as Record<string, number>;
    return {
      edgeKeyAt: self.edgeKeyAt,
      scrollInputAt: self.scrollInputAt,
      keyScrollAt: self.keyScrollAt,
    };
  }

  indexOf(el: HTMLElement, renderedIndex: number): number | undefined {
    return this.currentIndexOf(el, renderedIndex);
  }

  setItems(items: VirtualItem[]): void {
    this.virtualItems = items;
  }
}

const shared = CardViewShared.prototype as unknown as {
  clearContentHidden: (el: HTMLElement) => void;
  unhideCard: (el: HTMLElement, revealed: RevealCatchUp) => void;
  catchUpResponsiveClasses: (
    revealed: RevealCatchUp,
    compactBreakpoint: number
  ) => void;
  catchUpRevealedPasses: (revealed: RevealCatchUp) => void;
};

/** CardViewShared's content-hidden reveal, which a view's scroll sync and unmount call on `this`: spread into a plain stub so the real reveal runs. None of the four reads the view's own state. */
export const contentHiddenReveal = {
  clearContentHidden: shared.clearContentHidden,
  unhideCard: shared.unhideCard,
  catchUpResponsiveClasses: shared.catchUpResponsiveClasses,
  catchUpRevealedPasses: shared.catchUpRevealedPasses,
};
