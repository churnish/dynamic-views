import {
  findLinksInText,
  hasUriScheme,
  isDangerousUrl,
  normalizeMarkdownDestination,
  splitMarkdownDestination,
  type TextSegment,
} from '../../src/utils/link-parser';

// Helper: extract the first link segment from a single-link input
function firstLink(text: string) {
  const segments = findLinksInText(text);
  const seg = segments.find(
    (s): s is Extract<TextSegment, { type: 'link' }> => s.type === 'link'
  );
  if (!seg) throw new Error(`No link segment found in: ${text}`);
  return seg.link;
}

// Same lookup, but returns the whole segment — firstLink unwraps to .link, so it cannot serve assertions on segment-level fields such as `raw`.
function firstLinkSegment(text: string) {
  const segments = findLinksInText(text);
  const seg = segments.find(
    (s): s is Extract<TextSegment, { type: 'link' }> => s.type === 'link'
  );
  if (!seg) throw new Error(`No link segment found in: ${text}`);
  return seg;
}

describe('link-parser', () => {
  // ---------------------------------------------------------------------------
  // hasUriScheme
  // ---------------------------------------------------------------------------
  describe('hasUriScheme', () => {
    it('returns true for https://', () => {
      expect(hasUriScheme('https://example.com')).toBe(true);
    });

    it('returns true for http://', () => {
      expect(hasUriScheme('http://example.com')).toBe(true);
    });

    it('returns true for obsidian://', () => {
      expect(hasUriScheme('obsidian://open?vault=test')).toBe(true);
    });

    it('returns true for ftp://', () => {
      expect(hasUriScheme('ftp://files.example.com')).toBe(true);
    });

    it('returns false for a bare path', () => {
      expect(hasUriScheme('folder/file.md')).toBe(false);
    });

    it('returns false for a wikilink', () => {
      expect(hasUriScheme('[[Note]]')).toBe(false);
    });

    it('returns false for an empty string', () => {
      expect(hasUriScheme('')).toBe(false);
    });

    it('is case-insensitive', () => {
      expect(hasUriScheme('HTTPS://example.com')).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // findLinksInText — embedded wikilink ![[path]]
  // ---------------------------------------------------------------------------
  describe('findLinksInText — embedded wikilink', () => {
    it('type is internal', () => {
      expect(firstLink('![[image.png]]').type).toBe('internal');
    });

    it('isEmbed is true', () => {
      expect(firstLink('![[image.png]]').isEmbed).toBe(true);
    });

    it('url is the path', () => {
      expect(firstLink('![[image.png]]').url).toBe('image.png');
    });

    it('url is still the path (not alias) when alias is present', () => {
      expect(firstLink('![[image.png|My Image]]').url).toBe('image.png');
    });

    it('an escaped pipe separates the alias, its backslash left out of the path', () => {
      expect(firstLink('![[x.png\\|100]]')).toMatchObject({
        url: 'x.png',
        caption: '![[x.png\\|100]]',
      });
    });

    // As the Properties panel and Bases Cards show an embed in a property (Obsidian 1.16.0): the text written, never split at `#` or cut to its alias
    it.each([
      ['![[image.png]]', 'image.png'],
      ['![[x.jpg#h]]', 'x.jpg#h'],
      ['![[note#a#b]]', 'note#a#b'],
      ['![[x.jpg|100]]', 'x.jpg'],
      ['![[x.jpg|100x50]]', 'x.jpg'],
      ['![[image.png|My Image]]', 'image.png'],
      ['![[note#a#b|alias]]', 'note#a#b'],
      ['![[ note # a ]]', ' note # a '],
      ['![[#h]]', '#h'],
      ['![[note|]]', 'note'],
      ['![[note#a#b|]]', 'note#a#b'],
    ])('captions %s as written, linking %j', (text, url) => {
      expect(firstLink(text)).toMatchObject({ url, caption: text });
    });

    it('captions an embed in text as written', () => {
      expect(findLinksInText('see ![[x.jpg#h]] here')).toEqual([
        { type: 'text', content: 'see ' },
        {
          type: 'link',
          link: {
            type: 'internal',
            url: 'x.jpg#h',
            caption: '![[x.jpg#h]]',
            isEmbed: true,
            isWebUrl: false,
          },
          raw: '![[x.jpg#h]]',
        },
        { type: 'text', content: ' here' },
      ]);
    });

    it('isWebUrl is false', () => {
      expect(firstLink('![[image.png]]').isWebUrl).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // findLinksInText — wikilink [[path]]
  // ---------------------------------------------------------------------------
  describe('findLinksInText — wikilink', () => {
    it('type is internal', () => {
      expect(firstLink('[[Note]]').type).toBe('internal');
    });

    it('isEmbed is false', () => {
      expect(firstLink('[[Note]]').isEmbed).toBe(false);
    });

    it('url is the path', () => {
      expect(firstLink('[[Note]]').url).toBe('Note');
    });

    it('caption defaults to path when no alias', () => {
      expect(firstLink('[[Note]]').caption).toBe('Note');
    });

    it('caption is the alias when alias is present', () => {
      expect(firstLink('[[Note|My Note]]').caption).toBe('My Note');
    });

    it('url is still the path (not alias) when alias is present', () => {
      expect(firstLink('[[Note|My Note]]').url).toBe('Note');
    });

    // Obsidian reads an escaped pipe as the alias separator, as a table cell needs
    it('an escaped pipe separates the alias, its backslash left out of the path', () => {
      expect(firstLink('[[Lorem\\|b]]')).toMatchObject({
        url: 'Lorem',
        caption: 'b',
      });
    });

    it('an escaped pipe in the alias stays in the caption', () => {
      expect(firstLink('[[a|b\\|c]]')).toMatchObject({
        url: 'a',
        caption: 'b\\|c',
      });
    });

    // As Obsidian 1.16.0 links them: one backslash ending the target comes off, one before a `#` stays
    it.each([
      ['[[Lorem\\]]', 'Lorem', 'Lorem\\'],
      ['[[a\\\\|b]]', 'a\\', 'b'],
      ['[[a#h\\|b]]', 'a#h', 'b'],
      ['[[a\\#h]]', 'a\\#h', 'a\\ > h'],
    ])('reads the target of %s as %j, showing %j', (text, url, caption) => {
      expect(firstLink(text)).toMatchObject({ url, caption });
    });

    // As Reading view shows them in the text and in the Properties panel (Obsidian 1.16.0): a heading or block path joined by ` > `, each part trimmed and an empty one dropped
    it.each([
      ['[[x.jpg#h]]', 'x.jpg#h', 'x.jpg > h'],
      ['[[note#a#b]]', 'note#a#b', 'note > a > b'],
      ['[[note#^id]]', 'note#^id', 'note > ^id'],
      ['[[note#a#^id]]', 'note#a#^id', 'note > a > ^id'],
      ['[[#h]]', '#h', 'h'],
      ['[[ note # h ]]', ' note # h ', 'note > h'],
      ['[[note#]]', 'note#', 'note'],
      ['[[note##h]]', 'note##h', 'note > h'],
      ['[[note#h|alias]]', 'note#h', 'alias'],
      ['[[note#^id|al#ias]]', 'note#^id', 'al#ias'],
    ])('captions %s, linking %j, as %j', (text, url, caption) => {
      expect(firstLink(text)).toMatchObject({ url, caption });
    });

    // As the Properties panel and Bases Cards show them (Obsidian 1.16.0): an empty alias is an empty link to the target, a whitespace one keeps its whitespace, and an alias equal to the target is not split
    it.each([
      ['[[note|]]', 'note', ''],
      ['[[note#a#b|]]', 'note#a#b', ''],
      ['[[#h|]]', '#h', ''],
      ['[[note| ]]', 'note', ' '],
      ['[[note#a|note#a]]', 'note#a', 'note#a'],
    ])('captions %s, linking %j, as %j', (text, url, caption) => {
      expect(firstLinkSegment(text)).toMatchObject({
        link: { url, caption, isEmbed: false },
        raw: text,
      });
    });

    it('links an empty alias in text', () => {
      expect(findLinksInText('see [[note#a#b|]] here')).toEqual([
        { type: 'text', content: 'see ' },
        {
          type: 'link',
          link: {
            type: 'internal',
            url: 'note#a#b',
            caption: '',
            isEmbed: false,
            isWebUrl: false,
          },
          raw: '[[note#a#b|]]',
        },
        { type: 'text', content: ' here' },
      ]);
    });

    it('isWebUrl is false', () => {
      expect(firstLink('[[Note]]').isWebUrl).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // findLinksInText — embedded Markdown ![caption](path)
  // ---------------------------------------------------------------------------
  describe('findLinksInText — embedded Markdown link', () => {
    it('isEmbed is true', () => {
      expect(firstLink('![Alt](image.png)').isEmbed).toBe(true);
    });

    it('type is internal when path has no scheme', () => {
      expect(firstLink('![Alt](image.png)').type).toBe('internal');
    });

    it('type is external when path has a URI scheme', () => {
      expect(firstLink('![Alt](https://example.com/img.png)').type).toBe(
        'external'
      );
    });

    it('caption is the alt text', () => {
      expect(firstLink('![Alt Text](image.png)').caption).toBe('Alt Text');
    });

    it('caption falls back to path when alt text is empty', () => {
      expect(firstLink('![](image.png)').caption).toBe('image.png');
    });

    // The text of the link an external embed renders as
    it('caption falls back to the URL for an external embed with empty alt text', () => {
      expect(firstLink('![](https://example.com/img.png)').caption).toBe(
        'https://example.com/img.png'
      );
    });

    it.each([
      '![](https://example.com/img.png "Sunset")',
      "![](https://example.com/img.png 'Sunset')",
      '![](<https://example.com/img.png> "Sunset")',
    ])('drops the title from the URL and the caption: %s', (text) => {
      const link = firstLink(text);
      expect(link.url).toBe('https://example.com/img.png');
      expect(link.caption).toBe('https://example.com/img.png');
      expect(link.type).toBe('external');
    });

    // An angle-bracketed destination may hold spaces, so nothing inside the brackets is read as a title
    it('keeps a quoted part inside an angle-bracketed destination', () => {
      expect(firstLink('![](<my "draft".png>)').url).toBe('my "draft".png');
    });

    it('url is the decoded path', () => {
      expect(firstLink('![Alt](image.png)').url).toBe('image.png');
    });

    it('isWebUrl is true for https path', () => {
      expect(firstLink('![Alt](https://example.com/img.png)').isWebUrl).toBe(
        true
      );
    });

    it('isWebUrl is false for internal path', () => {
      expect(firstLink('![Alt](image.png)').isWebUrl).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // findLinksInText — Markdown link [caption](url)
  // ---------------------------------------------------------------------------
  describe('findLinksInText — Markdown link', () => {
    it('isEmbed is false', () => {
      expect(firstLink('[Example](https://example.org)').isEmbed).toBe(false);
    });

    it('type is external when URL has a URI scheme', () => {
      expect(firstLink('[Example](https://example.org)').type).toBe('external');
    });

    it('type is internal when URL has no URI scheme', () => {
      expect(firstLink('[Note](folder/note.md)').type).toBe('internal');
    });

    it('caption is the link text', () => {
      expect(firstLink('[Example](https://example.org)').caption).toBe(
        'Example'
      );
    });

    it('caption equals URL when link text is the URL', () => {
      const link = firstLink('[https://example.org](https://example.org)');
      expect(link.caption).toBe('https://example.org');
    });

    it('url is the href', () => {
      expect(firstLink('[Example](https://example.org)').url).toBe(
        'https://example.org'
      );
    });

    it('url drops the title', () => {
      const link = firstLink('[Example](https://example.org "Home")');
      expect(link.url).toBe('https://example.org');
      expect(link.caption).toBe('Example');
    });

    it('isWebUrl is true for https URL', () => {
      expect(firstLink('[Example](https://example.org)').isWebUrl).toBe(true);
    });

    it('isWebUrl is true for http URL', () => {
      expect(firstLink('[Example](http://example.org)').isWebUrl).toBe(true);
    });

    it('isWebUrl is false for obsidian:// URL', () => {
      expect(firstLink('[Open](obsidian://open?vault=test)').isWebUrl).toBe(
        false
      );
    });
  });

  // ---------------------------------------------------------------------------
  // findLinksInText — Markdown link with angle brackets [caption](<url>)
  // ---------------------------------------------------------------------------
  describe('findLinksInText — Markdown link with angle brackets', () => {
    it('url has angle brackets stripped', () => {
      expect(firstLink('[Example](<https://example.org>)').url).toBe(
        'https://example.org'
      );
    });

    it('isWebUrl is true', () => {
      expect(firstLink('[Example](<https://example.org>)').isWebUrl).toBe(true);
    });

    it('caption is the link text', () => {
      expect(firstLink('[Example](<https://example.org>)').caption).toBe(
        'Example'
      );
    });
  });

  // ---------------------------------------------------------------------------
  // findLinksInText — angle bracket URL <scheme://...>
  // ---------------------------------------------------------------------------
  describe('findLinksInText — angle bracket URL', () => {
    it('isEmbed is false', () => {
      expect(firstLink('<https://example.org>').isEmbed).toBe(false);
    });

    it('type is external', () => {
      expect(firstLink('<https://example.org>').type).toBe('external');
    });

    it('url is the bare URL without angle brackets', () => {
      expect(firstLink('<https://example.org>').url).toBe(
        'https://example.org'
      );
    });

    it('caption equals url', () => {
      const link = firstLink('<https://example.org>');
      expect(link.caption).toBe(link.url);
    });

    it('isWebUrl is true for https', () => {
      expect(firstLink('<https://example.org>').isWebUrl).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // findLinksInText — plain URL
  // ---------------------------------------------------------------------------
  describe('findLinksInText — plain URL', () => {
    it('isEmbed is false', () => {
      expect(firstLink('https://example.org').isEmbed).toBe(false);
    });

    it('type is external', () => {
      expect(firstLink('https://example.org').type).toBe('external');
    });

    it('url matches the URL', () => {
      expect(firstLink('https://example.org').url).toBe('https://example.org');
    });

    it('caption equals url', () => {
      const link = firstLink('https://example.org');
      expect(link.caption).toBe(link.url);
    });

    it('isWebUrl is true for https://', () => {
      expect(firstLink('https://example.org').isWebUrl).toBe(true);
    });

    it('isWebUrl is true for http://', () => {
      expect(firstLink('http://example.org').isWebUrl).toBe(true);
    });

    it('isWebUrl is false for obsidian://', () => {
      expect(firstLink('obsidian://open?vault=test').isWebUrl).toBe(false);
    });

    it('isWebUrl is false for ftp://', () => {
      expect(firstLink('ftp://files.example.com').isWebUrl).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Trailing punctuation stripping on plain URLs
  // ---------------------------------------------------------------------------
  describe('findLinksInText — trailing punctuation on plain URLs', () => {
    it('strips trailing period', () => {
      expect(firstLink('See https://example.org.').url).toBe(
        'https://example.org'
      );
    });

    it('strips trailing comma', () => {
      expect(firstLink('https://example.org,').url).toBe('https://example.org');
    });

    it('strips trailing semicolon', () => {
      expect(firstLink('https://example.org;').url).toBe('https://example.org');
    });

    it('strips trailing exclamation mark', () => {
      expect(firstLink('https://example.org!').url).toBe('https://example.org');
    });

    it('strips trailing question mark', () => {
      expect(firstLink('https://example.org?').url).toBe('https://example.org');
    });

    it('emits the trailing punctuation as a separate text segment', () => {
      const segments = findLinksInText('https://example.org.');
      const last = segments[segments.length - 1];
      expect(last.type).toBe('text');
      if (last.type === 'text') expect(last.content).toBe('.');
    });

    // An html() value's raw markup reaches the row as text: the quote closing an attribute is not part of the URL
    it.each([
      ["<a href='https://obsidian.md'>Obsidian</a>", "'"],
      ['<a href="https://obsidian.md">Obsidian</a>', '"'],
      ["'https://obsidian.md'.", "'."],
      ['“https://obsidian.md”', '”'],
      ['«https://obsidian.md»', '»'],
      ['{https://obsidian.md}', '}'],
    ])('keeps closing punctuation out of the URL: %s', (text, after) => {
      const segments = findLinksInText(text);
      const linkIndex = segments.findIndex((s) => s.type === 'link');
      const link = segments[linkIndex];
      if (link.type !== 'link') throw new Error(`No link in: ${text}`);
      expect(link.link.url).toBe('https://obsidian.md');
      expect(link.raw).toBe('https://obsidian.md');
      expect(segments[linkIndex + 1]).toEqual({ type: 'text', content: after });
    });

    it('keeps a quote inside the URL', () => {
      expect(firstLink("https://example.org/it's'").url).toBe(
        "https://example.org/it's"
      );
    });

    it('does not strip punctuation that is part of query string', () => {
      // A URL with a query string containing a colon shouldn't be mangled
      expect(firstLink('https://example.org/path?q=a').url).toBe(
        'https://example.org/path?q=a'
      );
    });
  });

  // ---------------------------------------------------------------------------
  // URL-encoded paths
  // ---------------------------------------------------------------------------
  describe('findLinksInText — URL-encoded paths', () => {
    it('decodes %20 in Markdown link href', () => {
      expect(firstLink('[Note](folder%20name/note.md)').url).toBe(
        'folder name/note.md'
      );
    });

    it('decodes %20 in angle-bracket Markdown link href', () => {
      expect(firstLink('[Note](<folder%20name/note.md>)').url).toBe(
        'folder name/note.md'
      );
    });

    // Decoding would turn an encoded `&` or `/` into a delimiter and change what the URL addresses
    it.each([
      [
        '[x](https://example.com/a%2Fb?q=c%26d)',
        'https://example.com/a%2Fb?q=c%26d',
      ],
      [
        '![](<https://example.com/my%20image.png>)',
        'https://example.com/my%20image.png',
      ],
      [
        '[x](obsidian://open?vault=V&file=a%26b)',
        'obsidian://open?vault=V&file=a%26b',
      ],
    ])('keeps a URL encoded as written: %s', (text, url) => {
      expect(firstLink(text).url).toBe(url);
    });
  });

  // ---------------------------------------------------------------------------
  // normalizeMarkdownDestination
  // ---------------------------------------------------------------------------
  describe('normalizeMarkdownDestination', () => {
    it.each([
      ['image.png', 'image.png'],
      [' folder%20name/a.png ', 'folder name/a.png'],
      ['a.png "title"', 'a.png'],
      ["a.png 'title'", 'a.png'],
      ['a.png (title)', 'a.png'],
      ['<my%20image.png>', 'my image.png'],
      ['<a.png> "title"', 'a.png'],
      ['bad%E0%A4%A.png', 'bad%E0%A4%A.png'],
      ['https://example.com/a%20b.png "t"', 'https://example.com/a%20b.png'],
    ])('%s -> %s', (destination, expected) => {
      expect(normalizeMarkdownDestination(destination)).toBe(expected);
    });
  });

  // ---------------------------------------------------------------------------
  // splitMarkdownDestination
  // ---------------------------------------------------------------------------
  // Split at the first literal `#` before decoding, so an encoded `%23` stays in the file name
  describe('splitMarkdownDestination', () => {
    it.each([
      ['a.png#invert', { path: 'a.png', subpath: '#invert' }],
      ['<a b.png#x> "t"', { path: 'a b.png', subpath: '#x' }],
      ['C%23%20d.png', { path: 'C# d.png', subpath: '' }],
      ['https://x/a.png#f', { path: 'https://x/a.png#f', subpath: '' }],
    ])('%s -> %j', (destination, expected) => {
      expect(splitMarkdownDestination(destination)).toEqual(expected);
    });
  });

  // ---------------------------------------------------------------------------
  // isWebUrl across variants
  // ---------------------------------------------------------------------------
  describe('findLinksInText — isWebUrl flag', () => {
    it('is true for https wikilink (not applicable — always false for wikilinks)', () => {
      // Wikilinks are always internal; isWebUrl is always false
      expect(firstLink('[[Note]]').isWebUrl).toBe(false);
    });

    it('is true for embedded Markdown with https path', () => {
      expect(
        firstLink('![img](https://cdn.example.com/img.jpg)').isWebUrl
      ).toBe(true);
    });

    it('is false for embedded Markdown with obsidian:// path', () => {
      expect(firstLink('![img](obsidian://path)').isWebUrl).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // Mixed content
  // ---------------------------------------------------------------------------
  describe('findLinksInText — mixed content', () => {
    it('returns a text segment before the link', () => {
      const segments = findLinksInText('hello [[World]] and more');
      expect(segments[0]).toEqual({ type: 'text', content: 'hello ' });
    });

    it('returns the link segment in the middle', () => {
      const segments = findLinksInText('hello [[World]] and more');
      const link = segments.find((s) => s.type === 'link');
      expect(link).toBeDefined();
      if (link && link.type === 'link') {
        expect(link.link.url).toBe('World');
      }
    });

    it('returns a text segment after the link', () => {
      const segments = findLinksInText('hello [[World]] and more');
      const last = segments[segments.length - 1];
      expect(last).toEqual({ type: 'text', content: ' and more' });
    });

    it('returns all three segments for embedded-link-in-text', () => {
      const segments = findLinksInText('prefix ![[img.png]] suffix');
      expect(segments).toHaveLength(3);
    });

    it('handles multiple links in one string', () => {
      const segments = findLinksInText('[[Alpha]] and [[Beta]]');
      const links = segments.filter((s) => s.type === 'link');
      expect(links).toHaveLength(2);
    });

    it('returns the first link url correctly in multi-link string', () => {
      const segments = findLinksInText('[[Alpha]] and [[Beta]]');
      const links = segments.filter((s) => s.type === 'link');
      expect(links[0].link.url).toBe('Alpha');
    });

    it('returns the second link url correctly in multi-link string', () => {
      const segments = findLinksInText('[[Alpha]] and [[Beta]]');
      const links = segments.filter((s) => s.type === 'link');
      expect(links[1].link.url).toBe('Beta');
    });

    it('returns a text segment between two links', () => {
      const segments = findLinksInText('[[Alpha]] and [[Beta]]');
      const text = segments.filter((s) => s.type === 'text');
      expect(text.some((s) => s.type === 'text' && s.content === ' and ')).toBe(
        true
      );
    });

    it('mixes wikilinks and plain URLs', () => {
      const segments = findLinksInText('[[Note]] see https://example.org');
      const links = segments.filter((s) => s.type === 'link');
      expect(links).toHaveLength(2);
    });

    it('first link in mixed wikilink+URL is internal', () => {
      const segments = findLinksInText('[[Note]] see https://example.org');
      const links = segments.filter((s) => s.type === 'link');
      expect(links[0].link.type).toBe('internal');
    });

    it('second link in mixed wikilink+URL is external', () => {
      const segments = findLinksInText('[[Note]] see https://example.org');
      const links = segments.filter((s) => s.type === 'link');
      expect(links[1].link.type).toBe('external');
    });
  });

  // ---------------------------------------------------------------------------
  // Plain text only (no links)
  // ---------------------------------------------------------------------------
  describe('findLinksInText — plain text', () => {
    it('returns a single text segment when no links are present', () => {
      const segments = findLinksInText('just plain text');
      expect(segments).toHaveLength(1);
    });

    it('the single segment has type text', () => {
      const segments = findLinksInText('just plain text');
      expect(segments[0].type).toBe('text');
    });

    it('the single segment preserves the original content', () => {
      const segments = findLinksInText('just plain text');
      if (segments[0].type === 'text') {
        expect(segments[0].content).toBe('just plain text');
      }
    });

    it('returns a single text segment for an empty string', () => {
      const segments = findLinksInText('');
      expect(segments).toHaveLength(1);
      if (segments[0].type === 'text') {
        expect(segments[0].content).toBe('');
      }
    });
  });

  // ---------------------------------------------------------------------------
  // raw field on link segments
  // ---------------------------------------------------------------------------
  describe('findLinksInText — raw field', () => {
    it('raw matches the original wikilink text', () => {
      const link = firstLinkSegment('[[Note]]');
      expect(link.raw).toBe('[[Note]]');
    });

    it('raw matches the original embedded wikilink text', () => {
      const link = firstLinkSegment('![[img.png]]');
      expect(link.raw).toBe('![[img.png]]');
    });

    it('raw matches the original Markdown link text', () => {
      const link = firstLinkSegment('[Example](https://example.org)');
      expect(link.raw).toBe('[Example](https://example.org)');
    });

    it('raw for plain URL is the clean URL without trailing punctuation', () => {
      const link = firstLinkSegment('https://example.org.');
      expect(link.raw).toBe('https://example.org');
    });
  });

  describe('isDangerousUrl', () => {
    it.each([
      'javascript:alert(1)',
      'javascript://%0Aalert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'java\nscript:alert(1)',
      'java\tscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
    ])('flags %j', (url) => {
      expect(isDangerousUrl(url)).toBe(true);
    });

    it.each([
      'https://example.com',
      'obsidian://open?vault=x',
      'zotero://select/items/1',
      'note-about-javascript',
    ])('passes %j', (url) => {
      expect(isDangerousUrl(url)).toBe(false);
    });
  });

  describe('findLinksInText — dangerous schemes render as text', () => {
    const noLinks = (text: string) =>
      findLinksInText(text).every((s) => s.type === 'text');
    const joined = (text: string) =>
      findLinksInText(text)
        .map((s) => (s.type === 'text' ? s.content : s.raw))
        .join('');

    it('plain URL form', () => {
      expect(noLinks('click javascript://%0Aalert(1) now')).toBe(true);
      expect(joined('click javascript://%0Aalert(1) now')).toBe(
        'click javascript://%0Aalert(1) now'
      );
    });

    it('plain URL form with trailing punctuation', () => {
      expect(noLinks('see javascript://%0Aalert(1).')).toBe(true);
      expect(joined('see javascript://%0Aalert(1).')).toBe(
        'see javascript://%0Aalert(1).'
      );
    });

    it('angle-bracket form', () => {
      expect(noLinks('<javascript://%0Aalert(1)>')).toBe(true);
    });

    it('Markdown link form, with and without angle brackets', () => {
      expect(noLinks('[x](javascript:alert(1))')).toBe(true);
      expect(noLinks('[x](<javascript:alert(1)>)')).toBe(true);
      expect(noLinks('[x](data:text/html,hi)')).toBe(true);
    });

    it('keeps safe links beside a dangerous one', () => {
      const segments = findLinksInText(
        'javascript://%0Aalert(1) and https://example.com'
      );
      const links = segments.filter((s) => s.type === 'link');
      expect(links).toHaveLength(1);
      expect(links[0].type === 'link' && links[0].link.url).toBe(
        'https://example.com'
      );
    });

    // An external embed renders as the same anchor a Markdown link does
    it('Markdown image embed form, external and internal', () => {
      expect(noLinks('![x](javascript://%0Aalert(1))')).toBe(true);
      expect(noLinks('![](<javascript://%0Aalert(1)>)')).toBe(true);
      expect(noLinks('![x](data:image/png;base64,AAAA)')).toBe(true);
    });
  });
});
