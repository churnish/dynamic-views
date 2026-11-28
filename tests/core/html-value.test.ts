/**
 * What an html() value holds once cleaned: the text the image area and the
 * icon slot draw, and whether it holds media, which only property rows draw;
 * and how every use draws it.
 */

import { vi } from 'vitest';
import { App, sanitizeHTMLToDom } from 'obsidian';
import {
  analyzeHtmlValue,
  cleanHtml,
  renderHtmlValue,
} from '../../src/core/html-value';

// The shared stand-in, counted, so a suite can tell a cached draw from a sanitized one
vi.mock('obsidian', async (importOriginal) => {
  const original = await importOriginal<typeof import('obsidian')>();
  return {
    ...original,
    sanitizeHTMLToDom: vi.fn(original.sanitizeHTMLToDom),
  };
});

describe('analyzeHtmlValue', () => {
  it.each([
    ['<b>bold</b>', 'bold'],
    // A line break and a block boundary each read as a word break
    ['<b>bold</b><br>it', 'bold it'],
    ['<p>One</p><p>Two</p>', 'One Two'],
    ['<div><p>One</p></div><p>Two</p>', 'One Two'],
    ['<ul><li>a</li><li>b</li></ul>', 'a b'],
    ['  <i>spaced\n   out</i>  ', 'spaced out'],
    ['<kbd>Ctrl</kbd> + <kbd>P</kbd>', 'Ctrl + P'],
    // A break closing an inline element still separates the words around it
    ['<b>x<br></b>y', 'x y'],
    ['<p><b>x<br></b></p><p>y</p>', 'x y'],
  ])('reads %j as the text %j', (html, text) => {
    expect(analyzeHtmlValue(html)).toEqual({ text, hasMedia: false });
  });

  // No space after the last block, so none lands before a separator drawn after the value
  it('adds no space after a block nothing follows', () => {
    const doc = cleanHtml('<p>One</p>', { media: false });
    expect(doc.body.textContent).toBe('One');
  });

  it.each([
    '<svg><title>tip</title></svg>',
    '<progress>30%</progress>',
    '<meter value=0.3>30%</meter>',
  ])('counts no text inside the media in %j', (html) => {
    expect(analyzeHtmlValue(html)).toEqual({ text: '', hasMedia: true });
  });

  it.each([
    '<img src=x>',
    '<progress value=3 max=10>',
    '<svg width="10" height="10"></svg>',
  ])('finds media in %j', (html) => {
    expect(analyzeHtmlValue(html).hasMedia).toBe(true);
  });

  it('reads the text beside an image', () => {
    expect(analyzeHtmlValue('<b>Dune</b><img src=x>')).toEqual({
      text: 'Dune',
      hasMedia: true,
    });
  });

  // Removed, not hidden: a hidden iframe still loads its page, and hidden video and audio start loading
  it.each([
    '<button>Go</button>',
    '<iframe src=x>',
    '<script>alert(1)</script>',
    '<style>b { color: red }</style>',
    '<textarea>typed</textarea>',
    '<select><option>one</option></select>',
    '<video src=x>fallback</video>',
    '<audio src=x>fallback</audio>',
    '<object data=x>fallback</object>',
    '<span hidden>gone</span>',
    '<datalist><option value=a>a</option></datalist>',
    '<template><b>inert</b></template>',
  ])('drops %j', (html) => {
    expect(analyzeHtmlValue(html)).toEqual({ text: '', hasMedia: false });
  });

  it('keeps the base of a ruby annotation and drops the rest', () => {
    expect(
      analyzeHtmlValue('<ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby>').text
    ).toBe('漢');
  });

  // Chromium draws its own "▶ Details" summary for one with none
  it('drops a details with no summary', () => {
    expect(analyzeHtmlValue('x<details>Body</details>').text).toBe('x');
    const doc = cleanHtml('x<details>Body</details>', { media: true });
    expect(doc.querySelector('details')).toBeNull();
  });

  // Its body is hidden when drawn, so only the summary is text anyone sees
  it('keeps only the summary of a details', () => {
    const html =
      '<details><summary>Plot</summary>Spoiler <b>ending</b></details>';
    expect(analyzeHtmlValue(html).text).toBe('Plot');
    const details = cleanHtml(html, { media: true }).querySelector('details');
    expect(details?.childNodes).toHaveLength(1);
  });

  it('gives no text for an empty value or bare whitespace', () => {
    expect(analyzeHtmlValue('')).toEqual({ text: '', hasMedia: false });
    expect(analyzeHtmlValue('<b> </b>&nbsp;')).toEqual({
      text: '',
      hasMedia: false,
    });
  });

  it('parses each value once', () => {
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
    const html = '<b>memoized once</b>';

    const first = analyzeHtmlValue(html);
    const second = analyzeHtmlValue(html);

    expect(second).toBe(first);
    expect(parse).toHaveBeenCalledTimes(1);
    parse.mockRestore();
  });

  it('evicts the oldest value past 2000', () => {
    analyzeHtmlValue('<i>oldest</i>');
    analyzeHtmlValue('<i>kept</i>');
    for (let i = 0; i < 1999; i++) analyzeHtmlValue(`<i>${i}</i>`);
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');

    analyzeHtmlValue('<i>kept</i>');
    expect(parse).not.toHaveBeenCalled();
    analyzeHtmlValue('<i>oldest</i>');
    expect(parse).toHaveBeenCalledTimes(1);
    parse.mockRestore();
  });
});

describe('cleanHtml', () => {
  it('keeps media when asked to', () => {
    const doc = cleanHtml('<b>x</b><img src=a.png>', { media: true });
    expect(doc.querySelector('img')).not.toBeNull();
  });

  it('drops media when not', () => {
    const doc = cleanHtml('<b>x</b><img src=a.png><svg></svg>', {
      media: false,
    });
    expect(doc.querySelector('img, svg')).toBeNull();
    expect(doc.querySelector('b')?.textContent).toBe('x');
  });
});

describe('renderHtmlValue', () => {
  const app = new App();

  afterEach(() => {
    vi.mocked(sanitizeHTMLToDom).mockClear();
    vi.mocked(app.fixFileLinks).mockClear();
  });

  const draw = (html: string, media = true) => {
    const parent = document.createElement('div');
    return { parent, span: renderHtmlValue(parent, html, app, { media }) };
  };

  it('draws the sanitized value in a span of its own and returns it', () => {
    const { parent, span } = draw('<b>Dune</b> <i>Herbert</i>');

    expect(span.parentElement).toBe(parent);
    expect(span.className).toBe('dynamic-views-html-value');
    expect(span.querySelector('b')!.textContent).toBe('Dune');
    expect(span.textContent).toBe('Dune Herbert');
  });

  it('draws no dropped element and no script', () => {
    const { span } = draw(
      '<b>x</b><iframe src="https://x"></iframe><script>1</script><button>Go</button>'
    );

    expect(span.querySelector('iframe, script, button')).toBeNull();
    expect(span.textContent).toBe('x');
  });

  // Plugin anchors are never Tab stops, and the card's Enter handler would swallow a link's activation
  it('takes every link, summary and tabindex out of the Tab order', () => {
    const { span } = draw(
      '<a href="https://x">x</a><details><summary>s</summary>body</details><span tabindex="2">t</span>'
    );

    expect(
      [...span.querySelectorAll<HTMLElement>('a, summary, [tabindex]')].map(
        (el) => el.tabIndex
      )
    ).toEqual([-1, -1, -1]);
  });

  // The cleaning already spaced each break that content follows
  it('draws a line break as one space, and none after a trailing break', () => {
    expect(draw('<b>a</b><br>b').span.textContent).toBe('a b');
    expect(draw('<b>a</b><br>').span.textContent).toBe('a');
    expect(draw('<b>a</b><br>b').span.querySelector('br')).toBeNull();
  });

  it('keeps media when asked to and drops it when not', () => {
    const html = '<b>x</b><img src="https://x/a.png">';

    expect(draw(html, true).span.querySelector('img')).not.toBeNull();
    expect(draw(html, false).span.querySelector('img')).toBeNull();
  });

  it('draws a details with no summary as nothing', () => {
    const { span } = draw('x<details>Body</details>');

    expect(span.textContent).toBe('x');
    expect(span.querySelector('details')).toBeNull();
  });

  it("points the value's images at vault files through fixFileLinks", () => {
    const { span } = draw('<img src="cover.png">');

    expect(app.fixFileLinks).toHaveBeenCalledExactlyOnceWith(span, '');
  });

  it('sanitizes each value once per media flag and still fixes every draw', () => {
    const html = '<b>cached draw</b>';

    const first = draw(html).span;
    const second = draw(html).span;
    draw(html, false);

    expect(sanitizeHTMLToDom).toHaveBeenCalledTimes(2);
    expect(second.innerHTML).toBe(first.innerHTML);
    // Copies, so one draw's nodes never move out of another's span
    expect(second.firstChild).not.toBe(first.firstChild);
    expect(first.querySelector('b')).not.toBeNull();
    expect(app.fixFileLinks).toHaveBeenCalledWith(second, '');
    expect(app.fixFileLinks).toHaveBeenCalledTimes(3);
  });

  it("draws into the span's own document", () => {
    const { span } = draw('<b>owned</b>');

    expect(span.querySelector('b')!.ownerDocument).toBe(span.ownerDocument);
  });
});
