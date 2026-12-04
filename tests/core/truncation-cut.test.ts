import { readFileSync } from 'fs';
import { resolve } from 'path';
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
  afterEach(() => {
    document.body.replaceChildren();
  });

  /** A 100px-wide value at 10px font, so the probe sits at x = 90, spanned by one link of the given classes. In the document, since a detached element has no computed font size. */
  function contentWithLinkAtProbe(linkClasses: string): HTMLElement {
    const content = document.body.appendChild(document.createElement('div'));
    content.className = 'property-value';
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
    content.className = 'property-value';
    return content;
  }

  it('swaps one cut link class for another', () => {
    const content = propertyContent();

    applyCutLinkKind(content, 'internal');
    applyCutLinkKind(content, 'external');

    expect(
      CUT_LINK_CLASS_LIST.filter((cls) => content.classList.contains(cls))
    ).toEqual([CUT_LINK_CLASSES.external]);
    expect(content.classList.contains('property-value')).toBe(true);
  });

  it('clears the cut link class for null', () => {
    const content = propertyContent();
    applyCutLinkKind(content, 'unresolved');

    applyCutLinkKind(content, null);

    expect(content.className).toBe('property-value');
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

// The cut link's fill reaches the block, and each wrapper of the value resets it, so only the ellipsis takes the link color. Reads the compiled stylesheet, which the build and CI compile before the tests.
describe('the cut link fill against the stylesheet', () => {
  let styleEl: HTMLStyleElement;

  beforeAll(() => {
    styleEl = document.createElement('style');
    styleEl.textContent = readFileSync(
      resolve(__dirname, '../../styles.css'),
      'utf8'
    );
    document.head.append(styleEl);
  });

  afterAll(() => {
    styleEl.remove();
    document.body.className = '';
    document.body.style.removeProperty('--link-color');
    document.body.empty();
  });

  // An html value's own anchors carry internal-link or external-link, so readCutLinkKind can land the cut in one
  it.each(['text-wrapper', 'list-wrapper', 'dynamic-views-html-value'])(
    'keeps the value fill on .%s when the cut lands in a link',
    (wrapperClass) => {
      document.body.className = 'dynamic-views-truncate-property-values';
      // A link color no other variable resolves to, which --dynamic-views-link-color takes from Obsidian's --link-color
      document.body.style.setProperty('--link-color', 'rgb(1, 2, 3)');
      const view = document.body.createDiv('dynamic-views');
      const content = view
        .createDiv('card-properties')
        .createDiv('property-value cut-in-internal-link');
      const wrapper = content.createSpan(wrapperClass);

      expect(
        getComputedStyle(content).getPropertyValue('-webkit-text-fill-color')
      ).toBe('rgb(1, 2, 3)');
      // Its own text color, as currentColor computes to, where an inherited fill would be the link's rgb(1, 2, 3)
      const wrapperStyle = getComputedStyle(wrapper);
      expect(wrapperStyle.getPropertyValue('-webkit-text-fill-color')).toBe(
        wrapperStyle.color
      );
      expect(wrapperStyle.color).not.toBe('rgb(1, 2, 3)');
      view.remove();
    }
  );
});
