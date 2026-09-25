import { describe, it, expect, vi } from 'vitest';
import type { App } from 'obsidian';
import {
  renderGroupHeader,
  setGroupHeadingCollapsed,
} from '../../src/bases/utils';
import { openTagSearch } from '../../src/core/notebook-navigator';

// Stubbed so a tag click can be asserted as the call itself — the real one reaches into the search plugin, which no test app carries
vi.mock('../../src/core/notebook-navigator', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../src/core/notebook-navigator')
  >()),
  openTagSearch: vi.fn(),
}));

// Minimal stand-in for BasesConfigWithSort: renderGroupHeader reads groupBy.property and getDisplayName only.
function makeConfig(property: string | undefined) {
  return {
    groupBy: property ? { property } : undefined,
    getDisplayName: (p: string) => p,
  } as unknown as Parameters<typeof renderGroupHeader>[2];
}

const APP = {} as App;

function render(
  options: {
    key?: unknown;
    entryCount?: number;
    collapsed?: boolean;
    property?: string | undefined;
    onToggleCollapse?: () => void;
  } = {}
) {
  const containerEl = document.createElement('div');
  const headerEl = renderGroupHeader(
    containerEl,
    { hasKey: () => options.key !== undefined, key: options.key ?? 'Active' },
    makeConfig('property' in options ? options.property : 'status'),
    APP,
    options.entryCount ?? 3,
    options.collapsed ?? false,
    options.onToggleCollapse ?? (() => {})
  );
  return { containerEl, headerEl };
}

describe('renderGroupHeader', () => {
  it('returns null when no group-by property is configured', () => {
    expect(render({ property: undefined }).headerEl).toBeNull();
  });

  it('marks the whole heading collapsible', () => {
    const { headerEl } = render();
    expect(headerEl!.classList.contains('bases-group-heading')).toBe(true);
    expect(headerEl!.classList.contains('mod-collapsible')).toBe(true);
    expect(headerEl!.classList.contains('is-collapsed')).toBe(false);
  });

  it('marks the heading and its chevron collapsed when collapsed', () => {
    const { headerEl } = render({ collapsed: true });
    expect(headerEl!.classList.contains('is-collapsed')).toBe(true);
    const chevron = headerEl!.querySelector('.collapse-icon')!;
    expect(chevron.classList.contains('is-collapsed')).toBe(true);
  });

  it('leaves the chevron uncollapsed when expanded', () => {
    const { headerEl } = render({ collapsed: false });
    const chevron = headerEl!.querySelector('.collapse-icon')!;
    expect(chevron.classList.contains('is-collapsed')).toBe(false);
  });

  it('orders children property, value, count, chevron', () => {
    const { headerEl } = render();
    const classes = Array.from(headerEl!.children).map((el) => el.className);
    expect(classes).toEqual([
      'bases-group-property',
      'bases-group-value',
      'bases-group-count',
      'collapse-indicator collapse-icon',
    ]);
  });

  it('uses the native chevron icon', () => {
    const { headerEl } = render();
    const chevron = headerEl!.querySelector('.collapse-icon')!;
    expect(chevron.getAttribute('data-icon')).toBe('lucide-chevron-right');
  });

  it('renders "None" for an empty group key', () => {
    const { headerEl } = render({ key: '' });
    expect(headerEl!.querySelector('.bases-group-value')!.textContent).toBe(
      'None'
    );
  });

  it('renders the group value for a non-empty key', () => {
    const { headerEl } = render({ key: 'Active' });
    expect(headerEl!.querySelector('.bases-group-value')!.textContent).toBe(
      'Active'
    );
  });

  it('singularizes a count of one', () => {
    const { headerEl } = render({ entryCount: 1 });
    expect(headerEl!.querySelector('.bases-group-count')!.textContent).toBe(
      '1 result'
    );
  });

  it('thousands-separates large counts', () => {
    const { headerEl } = render({ entryCount: 1234 });
    expect(headerEl!.querySelector('.bases-group-count')!.textContent).toBe(
      '1,234 results'
    );
  });

  it('toggles when the heading is clicked', () => {
    const onToggleCollapse = vi.fn();
    const { headerEl } = render({ onToggleCollapse });
    headerEl!.click();
    expect(onToggleCollapse).toHaveBeenCalledOnce();
  });

  it('toggles when the result count is clicked', () => {
    const onToggleCollapse = vi.fn();
    const { headerEl } = render({ onToggleCollapse });
    headerEl!.querySelector<HTMLElement>('.bases-group-count')!.click();
    expect(onToggleCollapse).toHaveBeenCalledOnce();
  });

  it('does not toggle when a link inside the heading is clicked', () => {
    const onToggleCollapse = vi.fn();
    const { headerEl } = render({ onToggleCollapse });
    const link = headerEl!
      .querySelector('.bases-group-value')!
      .appendChild(document.createElement('a'));
    link.click();
    expect(onToggleCollapse).not.toHaveBeenCalled();
  });

  describe('tag keys', () => {
    /** The shape Bases hands a tag-list group key: a proxy whose .data holds one Value per tag, each carrying its #. */
    const TAG_KEY = { data: [{ data: '#alpha' }, { data: '#beta' }] };

    it('renders a tag-list key as tag anchors without the #', () => {
      const { headerEl } = render({ key: TAG_KEY, property: 'note.tags' });
      const tags = [
        ...headerEl!.querySelectorAll<HTMLElement>('.bases-group-value a.tag'),
      ];
      expect(tags.map((tag) => tag.textContent)).toEqual(['alpha', 'beta']);
    });

    it('opens a tag search on a tag click without folding the group', () => {
      vi.mocked(openTagSearch).mockClear();
      const onToggleCollapse = vi.fn();
      const { headerEl } = render({
        key: TAG_KEY,
        property: 'note.tags',
        onToggleCollapse,
      });

      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
      });
      headerEl!.querySelector('a.tag')!.dispatchEvent(click);

      expect(openTagSearch).toHaveBeenCalledExactlyOnceWith(APP, 'alpha');
      expect(click.defaultPrevented).toBe(true);
      expect(onToggleCollapse).not.toHaveBeenCalled();
    });
  });
});

describe('setGroupHeadingCollapsed', () => {
  it('toggles the class on both the heading and the chevron', () => {
    const { headerEl } = render();
    const chevron = headerEl!.querySelector('.collapse-icon')!;

    setGroupHeadingCollapsed(headerEl!, true);
    expect(headerEl!.classList.contains('is-collapsed')).toBe(true);
    expect(chevron.classList.contains('is-collapsed')).toBe(true);

    setGroupHeadingCollapsed(headerEl!, false);
    expect(headerEl!.classList.contains('is-collapsed')).toBe(false);
    expect(chevron.classList.contains('is-collapsed')).toBe(false);
  });
});
