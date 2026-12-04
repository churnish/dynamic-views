import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App } from 'obsidian';

import {
  createCardDragHandler,
  createExternalLinkDragHandler,
  createTagDragHandler,
  createUrlButtonDragHandlers,
} from '../../src/core/drag';
import { setInteractSource } from '../../src/core/hover-and-touch';
import { Platform } from '../__mocks__/obsidian';

/** Minimal App stand-in — only dragManager is reached by the drag factories. */
function makeApp(): App {
  return {
    dragManager: {
      onDragStart: vi.fn(),
      onDragEnd: vi.fn(),
      dragLink: vi.fn(() => ({ type: 'link' })),
      draggable: {},
      ghostEl: null,
    },
  } as unknown as App;
}

/**
 * jsdom implements no DragEvent, so a plain Event carries a stub DataTransfer.
 * `currentTarget` is defined explicitly too — jsdom only populates it during a
 * real dispatch, and these handlers are invoked directly.
 */
function makeDragEventOn(el: HTMLElement | null): DragEvent {
  const event = new Event('dragstart', { bubbles: true });
  if (el) Object.defineProperty(event, 'currentTarget', { value: el });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      clearData: vi.fn(),
      setData: vi.fn(),
      types: [],
      effectAllowed: '',
    },
  });
  return event as DragEvent;
}

/** A card holding both hover-derived classes, with a draggable descendant of the given class. */
function makeDragEvent(descendantClass: string): {
  card: HTMLElement;
  el: HTMLElement;
  event: DragEvent;
} {
  const card = document.createElement('div');
  card.className = 'card';
  setInteractSource(card, 'hover', true);
  card.classList.add('poster-hover-active');

  const el = document.createElement('a');
  el.className = descendantClass;
  card.appendChild(el);

  return { card, el, event: makeDragEventOn(el) };
}

// The tag handler stops propagation, which keeps DragManager's window dragstart listener from registering its dragend cleanup, so the handler registers it on the drag source itself
describe('tag drag cleanup', () => {
  it('ends the DragManager drag once when the drag source fires dragend', () => {
    const app = makeApp();
    const { el, event } = makeDragEvent('tag');
    el.addEventListener('dragstart', createTagDragHandler(app, 'project'));

    el.dispatchEvent(event);
    el.dispatchEvent(new Event('dragend'));
    el.dispatchEvent(new Event('dragend'));

    expect(app.dragManager.onDragEnd).toHaveBeenCalledTimes(1);
  });
});

// WebKit fades a drag source's text but not its backgrounds, so the card carries a class for the stylesheet to fade the image area backgrounds alongside it
describe('card drag source class', () => {
  afterEach(() => {
    Platform.isIosApp = false;
  });

  it('marks the card for the length of its own drag on WebKit', () => {
    Platform.isIosApp = true;
    const card = document.createElement('div');
    card.className = 'card';

    createCardDragHandler(makeApp(), 'note.md')(makeDragEventOn(card));
    expect(card.classList.contains('dynamic-views-drag-source')).toBe(true);

    card.dispatchEvent(new Event('dragend'));
    expect(card.classList.contains('dynamic-views-drag-source')).toBe(false);
  });

  // Whether dragend reaches the card in Obsidian's WKWebView is unchecked, so a drop in its document clears the class too, and whichever comes first leaves the other nothing to do
  describe('dragend and drop, whichever arrives first', () => {
    afterEach(() => {
      document.body.replaceChildren();
    });

    /** A connected card marked by its own drag, so a document drop can reach the listener. */
    function startCardDrag(): HTMLElement {
      Platform.isIosApp = true;
      const card = document.body.createDiv('card');
      createCardDragHandler(makeApp(), 'note.md')(makeDragEventOn(card));
      return card;
    }

    it('clears the class on dragend, and a later drop finds nothing to clear', () => {
      const card = startCardDrag();

      card.dispatchEvent(new Event('dragend'));
      expect(card.classList.contains('dynamic-views-drag-source')).toBe(false);

      // Re-added by hand: a listener still attached would take it off again
      card.classList.add('dynamic-views-drag-source');
      document.body.dispatchEvent(new Event('drop', { bubbles: true }));
      expect(card.classList.contains('dynamic-views-drag-source')).toBe(true);
    });

    it('clears the class on a drop in its document, and a later dragend finds nothing to clear', () => {
      const card = startCardDrag();

      document.body.dispatchEvent(new Event('drop', { bubbles: true }));
      expect(card.classList.contains('dynamic-views-drag-source')).toBe(false);

      card.classList.add('dynamic-views-drag-source');
      card.dispatchEvent(new Event('dragend'));
      expect(card.classList.contains('dynamic-views-drag-source')).toBe(true);
    });

    // A drop target that stops propagation must not keep the drop from the listener
    it('clears the class on a drop whose target stops its propagation', () => {
      const card = startCardDrag();
      const target = document.body.createDiv();
      target.addEventListener('drop', (e) => e.stopPropagation());

      target.dispatchEvent(new Event('drop', { bubbles: true }));

      expect(card.classList.contains('dynamic-views-drag-source')).toBe(false);
    });
  });

  it('leaves the card unmarked for a title link drag', () => {
    Platform.isIosApp = true;
    const { card, event } = makeDragEvent('card-title-text');

    createCardDragHandler(makeApp(), 'note.md')(event);

    expect(card.classList.contains('dynamic-views-drag-source')).toBe(false);
  });

  it('leaves the card unmarked off WebKit', () => {
    const card = document.createElement('div');
    card.className = 'card';

    createCardDragHandler(makeApp(), 'note.md')(makeDragEventOn(card));

    expect(card.classList.contains('dynamic-views-drag-source')).toBe(false);
  });
});

describe('drag hover cleanup', () => {
  let app: App;

  beforeEach(() => {
    app = makeApp();
  });

  // A drag captures the pointer, so pointerleave never arrives. Every drag that
  // starts on an element inside the card owes the card that missing exit.
  it.each([
    ['card', (a: App) => createCardDragHandler(a, 'note.md'), 'card-title'],
    ['tag', (a: App) => createTagDragHandler(a, 'project'), 'tag'],
    [
      'property link',
      (a: App) => createExternalLinkDragHandler(a, 'Docs', 'https://x.test'),
      'external-link',
    ],
  ])('%s dragstart releases the card hover source', (_name, make, cls) => {
    const { card, event } = makeDragEvent(cls);

    make(app)(event);

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact')).toBe(false);
    expect(card.classList.contains('poster-hover-active')).toBe(false);
  });

  it('a drag does not release a press another source is holding', () => {
    const { card, event } = makeDragEvent('tag');
    setInteractSource(card, 'press', true);

    createTagDragHandler(app, 'project')(event);

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact-press')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
  });

  it('URL button dragstart releases the hover source synchronously and poster-hover-active later', () => {
    vi.useFakeTimers();
    try {
      const { card, el } = makeDragEvent('card-url-button');

      createUrlButtonDragHandlers(app, el, 'https://x.test').onDragStart(
        makeDragEventOn(null)
      );

      expect(card.classList.contains('interact-hover')).toBe(false);
      expect(card.classList.contains('interact')).toBe(false);
      // Synchronous removal would set pointer-events: none on .card-content and
      // abort the drag, so this one stays deferred.
      expect(card.classList.contains('poster-hover-active')).toBe(true);

      vi.runAllTimers();
      expect(card.classList.contains('poster-hover-active')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('blinds the URL button to hit-testing for its own drag, from after dragstart until dragend', () => {
    vi.useFakeTimers();
    try {
      const { el } = makeDragEvent('card-url-button');
      const handlers = createUrlButtonDragHandlers(app, el, 'https://x.test');

      handlers.onDragStart(makeDragEventOn(null));
      // Deferred with poster-hover-active, for the same drag abort
      expect(el.classList.contains('dynamic-views-url-button-dragging')).toBe(
        false
      );

      vi.runAllTimers();
      expect(el.classList.contains('dynamic-views-url-button-dragging')).toBe(
        true
      );

      handlers.onDragEnd();
      expect(el.classList.contains('dynamic-views-url-button-dragging')).toBe(
        false
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('unblinds the URL button when dragend arrives before the deferred blind', () => {
    vi.useFakeTimers();
    try {
      const { el } = makeDragEvent('card-url-button');
      const handlers = createUrlButtonDragHandlers(app, el, 'https://x.test');

      handlers.onDragStart(makeDragEventOn(null));
      handlers.onDragEnd();
      vi.runAllTimers();

      expect(el.classList.contains('dynamic-views-url-button-dragging')).toBe(
        false
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

// Whether dragend reaches the URL button in Obsidian's WKWebView is unchecked, so a touch arms a document drop listener that runs the same cleanup
describe('URL button drop fallback', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
    document.body.removeClass('dynamic-views-dragging');
  });

  /** A connected URL button with its drop fallback armed by a touch, mid-drag. */
  function armDropFallback(): HTMLElement {
    const iconEl = document.body.createEl('a', { cls: 'card-url-button' });
    createUrlButtonDragHandlers(
      makeApp(),
      iconEl,
      'https://x.test'
    ).onTouchStart();
    document.body.addClass('dynamic-views-dragging');
    return iconEl;
  }

  // A drop target that stops propagation must not keep the drop from the listener
  it('cleans up on a drop whose target stops its propagation', () => {
    armDropFallback();
    const target = document.body.createDiv();
    target.addEventListener('drop', (e) => e.stopPropagation());

    target.dispatchEvent(new Event('drop', { bubbles: true }));

    expect(document.body.hasClass('dynamic-views-dragging')).toBe(false);
  });

  // The disarm must name the capture phase the listener was added in, or it removes nothing
  it('stays disarmed after a touch that ends without a drag', () => {
    const iconEl = armDropFallback();

    iconEl.dispatchEvent(new Event('touchend'));
    document.body.dispatchEvent(new Event('drop', { bubbles: true }));

    expect(document.body.hasClass('dynamic-views-dragging')).toBe(true);
  });
});
