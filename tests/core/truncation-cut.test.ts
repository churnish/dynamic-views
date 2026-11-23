import {
  CUT_LINK_CLASSES,
  CUT_LINK_CLASS_LIST,
  applyCutLinkKind,
  pickCutLink,
  readCutLinkKind,
  type CutLinkKind,
} from '../../src/core/truncation-cut';

/** Two links on one line, with text before, between and after them. */
const LINKS: { left: number; right: number; kind: CutLinkKind }[] = [
  { left: 20, right: 60, kind: 'internal' },
  { left: 80, right: 120, kind: 'external' },
];

describe('pickCutLink', () => {
  it.each([
    [20, 'internal'],
    [59.5, 'internal'],
    [80, 'external'],
    [100, 'external'],
  ])('returns the kind of the link a probe at %d falls in', (probeX, kind) => {
    expect(pickCutLink(probeX, LINKS)).toBe(kind);
  });

  it.each([
    [10, 'text before the first link'],
    [60, 'the gap between the links'],
    [70, 'the gap between the links'],
    [130, 'text after the last link'],
  ])('returns null for a probe at %d, in %s', (probeX) => {
    expect(pickCutLink(probeX, LINKS)).toBeNull();
  });

  // Document order is left to right on the value's one line, so nothing past the first link that starts after the probe can hold it
  it('stops at the first link starting past the probe', () => {
    const outOfOrder: { left: number; right: number; kind: CutLinkKind }[] = [
      { left: 0, right: 10, kind: 'internal' },
      { left: 50, right: 60, kind: 'external' },
      { left: 20, right: 40, kind: 'unresolved' },
    ];

    expect(pickCutLink(30, outOfOrder)).toBeNull();
  });

  it('returns null for a value with no links', () => {
    expect(pickCutLink(30, [])).toBeNull();
  });
});

describe('readCutLinkKind', () => {
  /** A 100px-wide value at 10px font, so the probe sits at x = 90, spanned by one link of the given classes. */
  function contentWithLinkAtProbe(linkClasses: string): HTMLElement {
    const content = document.createElement('div');
    content.className = 'property-content';
    // jsdom inherits no font size from an ancestor, so the value's own computed size must be set on it
    content.style.fontSize = '10px';
    content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
    const link = document.createElement('a');
    link.className = linkClasses;
    link.getBoundingClientRect = () => new DOMRect(50, 0, 100, 20);
    content.appendChild(link);
    return content;
  }

  it.each([
    ['internal-link', 'internal'],
    ['internal-link is-unresolved', 'unresolved'],
    ['external-link', 'external'],
  ])('reads a link classed %s as %s', (linkClasses, kind) => {
    expect(readCutLinkKind(contentWithLinkAtProbe(linkClasses))).toBe(kind);
  });

  it('returns null for a value with no links', () => {
    const content = document.createElement('div');
    content.textContent = 'plain text';

    expect(readCutLinkKind(content)).toBeNull();
  });
});

describe('applyCutLinkKind', () => {
  function propertyContent(): HTMLElement {
    const content = document.createElement('div');
    content.className = 'property-content';
    return content;
  }

  it('swaps one cut link class for another', () => {
    const content = propertyContent();

    applyCutLinkKind(content, 'internal');
    applyCutLinkKind(content, 'external');

    expect(
      CUT_LINK_CLASS_LIST.filter((cls) => content.classList.contains(cls))
    ).toEqual([CUT_LINK_CLASSES.external]);
    expect(content.classList.contains('property-content')).toBe(true);
  });

  it('clears the cut link class for null', () => {
    const content = propertyContent();
    applyCutLinkKind(content, 'unresolved');

    applyCutLinkKind(content, null);

    expect(content.className).toBe('property-content');
  });

  // Runs on every measured field of every gradient pass, nearly always with nothing to clear
  it('writes nothing for null when no cut link class is present', () => {
    const content = propertyContent();
    const observer = new MutationObserver(() => {});
    observer.observe(content, { attributes: true });

    applyCutLinkKind(content, null);

    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });
});
