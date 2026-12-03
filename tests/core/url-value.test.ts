import { vi } from 'vitest';
import {
  App,
  LinkValue,
  ListValue,
  StringValue,
  UrlValue,
  type RenderContext,
} from 'obsidian';
import {
  formatUrlValueLink,
  readListItemLink,
  readPlainTextData,
  readUrlValueLink,
} from '../../src/core/url-value';
import { findLinksInText } from '../../src/utils/link-parser';
import {
  PlaceholderUrlValue,
  placeholderAddress,
  placeholderList,
} from '../helpers/url-values';

const app = new App();

describe('readUrlValueLink', () => {
  it.each([
    ['a text value', new StringValue('https://obsidian.md')],
    ['a wikilink value', new LinkValue('note')],
    ['a raw string', 'https://obsidian.md'],
    ['null', null],
  ])('reads no link from %s', (_label, value) => {
    expect(readUrlValueLink(app, value)).toBeNull();
  });

  it('reads a URL value drawn as its own address', () => {
    expect(readUrlValueLink(app, new UrlValue('https://obsidian.md'))).toEqual({
      url: 'https://obsidian.md',
      caption: 'https://obsidian.md',
    });
  });

  it('reads the address and caption a value draws, not its data', () => {
    const value = new PlaceholderUrlValue(
      placeholderAddress(1),
      'https://obsidian.md',
      'Obsidian'
    );

    expect(readUrlValueLink(app, value)).toEqual({
      url: 'https://obsidian.md',
      caption: 'Obsidian',
    });
  });

  // A second drawing of the value shows the placeholder again
  it('reads each value once, keeping its first drawing', () => {
    const value = new PlaceholderUrlValue(
      placeholderAddress(2),
      'https://obsidian.md',
      'Obsidian'
    );
    const renderTo = vi.spyOn(value, 'renderTo');

    readUrlValueLink(app, value);

    expect(readUrlValueLink(app, value)?.url).toBe('https://obsidian.md');
    expect(renderTo).toHaveBeenCalledTimes(1);
  });

  it('draws through the app render context', () => {
    const value = new UrlValue('https://obsidian.md');
    const renderTo = vi.spyOn(value, 'renderTo');

    readUrlValueLink(app, value);

    expect(renderTo).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      app.renderContext
    );
  });

  it('reads no link from a value whose drawing throws', () => {
    class ThrowingUrlValue extends UrlValue {
      renderTo(_el: HTMLElement, _ctx: RenderContext): void {
        throw new Error('hooked drawing failed');
      }
    }

    expect(readUrlValueLink(app, new ThrowingUrlValue('https://a.b'))).toBe(
      null
    );
  });

  it('reads no link from a value that draws no link', () => {
    class TextUrlValue extends UrlValue {
      renderTo(el: HTMLElement, _ctx: RenderContext): void {
        el.setText('https://a.b');
      }
    }

    expect(readUrlValueLink(app, new TextUrlValue('https://a.b'))).toBeNull();
  });

  // Each read draws into one scratch element, so a link left behind would be read for the next value
  it('leaves nothing from one value for the next', () => {
    readUrlValueLink(app, new UrlValue('https://first.example'));

    expect(
      readUrlValueLink(app, new UrlValue('https://second.example'))
    ).toEqual({
      url: 'https://second.example',
      caption: 'https://second.example',
    });
  });
});

describe('readListItemLink', () => {
  it('reads a raw address through the value the list converts it to', () => {
    const list = placeholderList([
      { url: 'https://obsidian.md', caption: 'A' },
      { url: 'https://obsidian.md/help', caption: 'B' },
    ]);

    expect(readListItemLink(app, list, 1, placeholderAddress(2))).toEqual({
      url: 'https://obsidian.md/help',
      caption: 'B',
    });
  });

  it('never converts raw text without a URI scheme', () => {
    const list = new ListValue(['[[note]]']);
    const get = vi.spyOn(list, 'get');

    expect(readListItemLink(app, list, 0, '[[note]]')).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('reads no link from a raw address in a plain array', () => {
    expect(readListItemLink(app, ['https://a.b'], 0, 'https://a.b')).toBeNull();
  });

  it('reads a URL value item directly', () => {
    const item = new UrlValue('https://a.b');

    expect(readListItemLink(app, [item], 0, item)?.url).toBe('https://a.b');
  });
});

describe('formatUrlValueLink', () => {
  it.each([
    ['the address', 'https://obsidian.md'],
    ['empty', ''],
  ])('writes the bare address when the caption is %s', (_label, caption) => {
    expect(formatUrlValueLink({ url: 'https://obsidian.md', caption })).toBe(
      'https://obsidian.md'
    );
  });

  it.each([
    ['https://obsidian.md', 'Obsidian'],
    ['https://en.wikipedia.org/wiki/Bases_(chemistry)', 'Bases'],
    ['https://example.com/a b', 'Spaced'],
  ])(
    'writes %s captioned %s as a Markdown link the row parses back',
    (url, caption) => {
      const segments = findLinksInText(formatUrlValueLink({ url, caption }));

      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({
        type: 'link',
        link: { type: 'external', url, caption },
      });
    }
  );
});

describe('readPlainTextData', () => {
  it('reads a URL value as the address it draws', () => {
    const value = new PlaceholderUrlValue(
      placeholderAddress(3),
      'https://obsidian.md',
      'Obsidian'
    );

    expect(readPlainTextData(app, value)).toBe('https://obsidian.md');
  });

  it('reads each raw address in a list as the address its value draws', () => {
    const list = placeholderList([
      { url: 'https://obsidian.md', caption: 'A' },
      { url: 'https://obsidian.md/help', caption: 'B' },
    ]);

    expect(readPlainTextData(app, list)).toEqual([
      'https://obsidian.md',
      'https://obsidian.md/help',
    ]);
  });

  it('reads any other value as its data', () => {
    expect(readPlainTextData(app, new StringValue('Draft'))).toBe('Draft');
    expect(readPlainTextData(app, new ListValue(['a', 2]))).toEqual(['a', 2]);
    expect(readPlainTextData(app, null)).toBeUndefined();
  });
});
