// Search dropdown for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script. help/custom.css opens Quartz's search in place, its field over the sidebar box and its results in a card below, as Obsidian Help's search does; this script closes the card on a click outside it, and gives each result Help's layout: up to three excerpts around the matched words, then the page's folder. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const SearchDropdown = () => null;

// Runs in the browser, so it uses nothing from this module.
function searchDropdown() {
  // Help closes its card on a click anywhere outside the field and the card (on release, not on press). Quartz closes its search only on a click on its full-window cover, which custom.css shrank to the field's own box, so such a click is passed to that box: a click whose target is the box itself runs Quartz's own close, which also empties the field and the results. Capture phase, so the card closes before the click reaches a link or button outside it. Bound once: the listener looks up the open search on each click, so it covers every page.
  document.addEventListener(
    'click',
    (event) => {
      for (const container of document.querySelectorAll(
        '.search-container.active'
      ))
        if (!container.contains(event.target)) container.click();
    },
    true
  );

  // Help's excerpts, as measured: at most 3 per result, each reaching up to 50 characters either side of the matched words without crossing a line, then pulled in by up to 30 characters at either end to start and end on whole words, and shown only once the field holds 3 characters or more
  const MAX_EXCERPTS = 3;
  const CONTEXT_CHARACTERS = 50;
  const WORD_TRIM_CHARACTERS = 30;
  const MIN_QUERY_LENGTH = 3;
  // Characters a word ends at: spaces and line breaks, punctuation and symbols, and Chinese, Japanese and Tibetan characters, each a word of its own
  const WORD_BOUNDARY =
    /[\s\p{P}\p{S}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Tibetan}]/u;

  // Sorted, with overlapping or touching ranges joined into one
  const mergeRanges = (ranges) => {
    const merged = [];
    for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  };

  // Every place each word occurs in the text, case-insensitively, or null when a word is missing: as on Help, a page gets excerpts only when its text holds every word
  const findMatches = (text, words) => {
    const lowerText = text.toLowerCase();
    const ranges = [];
    for (const word of words) {
      let start = lowerText.indexOf(word);
      if (start === -1) return null;
      for (; start !== -1; start = lowerText.indexOf(word, start + word.length))
        ranges.push([start, start + word.length]);
    }
    return mergeRanges(ranges);
  };

  const startsMidWord = (text, from) =>
    from > 0 && !WORD_BOUNDARY.test(text[from - 1]);
  const endsMidWord = (text, to) =>
    to < text.length && !WORD_BOUNDARY.test(text[to]);

  // Up to CONTEXT_CHARACTERS either side of a match, without crossing a line
  const widen = (text, [start, end]) => {
    let from = start;
    while (
      from > 0 &&
      start - from < CONTEXT_CHARACTERS &&
      text[from - 1] !== '\n'
    )
      from--;
    let to = end;
    while (
      to < text.length &&
      to - end < CONTEXT_CHARACTERS &&
      text[to] !== '\n'
    )
      to++;
    return [from, to];
  };

  // Pulled in by up to WORD_TRIM_CHARACTERS at either end to start and end on whole words
  const trimToWords = (text, from, to) => {
    for (
      let step = 0;
      step < WORD_TRIM_CHARACTERS && startsMidWord(text, from);
      step++
    )
      from++;
    for (
      let step = 0;
      step < WORD_TRIM_CHARACTERS && endsMidWord(text, to);
      step++
    )
      to--;
    return [from, to];
  };

  // The stretches of text the excerpts show, in page order, each with the matches inside it. Matches come sorted, so their widened stretches do too: each is widened and joined to the stretch before when the two overlap or touch, one at a time, and the page's later matches are never widened once MAX_EXCERPTS stretches are closed.
  const excerptRanges = (text, matches) => {
    const excerpts = [];
    for (const match of matches) {
      const [from, to] = widen(text, match);
      const last = excerpts.at(-1);
      if (last && from <= last.to) {
        last.to = Math.max(last.to, to);
        last.matches.push(match);
      } else if (excerpts.length === MAX_EXCERPTS) break;
      else excerpts.push({ from, to, matches: [match] });
    }
    return excerpts.map(({ from, to, matches: inside }) => [
      ...trimToWords(text, from, to),
      inside,
    ]);
  };

  // Appends text to an element, wrapping each matched stretch in Quartz's highlight span, which custom.css colors
  const appendHighlighted = (element, text, matches, offset = 0) => {
    let written = 0;
    for (const [matchStart, matchEnd] of matches) {
      const start = Math.max(matchStart - offset, written);
      const end = Math.min(matchEnd - offset, text.length);
      if (end <= start) continue;
      element.append(text.slice(written, start));
      const highlight = document.createElement('span');
      highlight.className = 'highlight';
      highlight.textContent = text.slice(start, end);
      element.append(highlight);
      written = end;
    }
    element.append(text.slice(written));
  };

  const createExcerpts = (text, words) => {
    const matches = findMatches(text, words);
    if (!matches) return [];
    return excerptRanges(text, matches).map(([from, to, inside]) => {
      const excerpt = document.createElement('div');
      excerpt.className = 'help-search-excerpt';
      // An ellipsis marks text cut off before or after the excerpt; a line's own start or end takes none
      if (from > 0 && text[from - 1] !== '\n') excerpt.append('...');
      // Only the excerpt's own matches: none of the others reach into it
      appendHighlighted(excerpt, text.slice(from, to), inside, from);
      if (to < text.length && text[to] !== '\n') excerpt.append('...');
      return excerpt;
    });
  };

  // Help's note under a result: the folder holding the page ("Cards"), empty for a page at the top level. Help bolds matched words in it only when the page's name has none, as its title match takes precedence.
  const createFolderNote = (filePath, words, titleMatched) => {
    const slash = filePath.lastIndexOf('/');
    const folder = slash === -1 ? '' : filePath.slice(0, slash);
    const note = document.createElement('div');
    note.className = 'help-search-folder';
    const matches = titleMatched ? null : findMatches(folder, words);
    appendHighlighted(note, folder, matches ?? []);
    return note;
  };

  // Quartz's content index, which its search loads too: each page's text, with its blocks on separate lines, and its file path, by page address. fetchData resolves to that map itself, as static/contentIndex.json holds it; Quartz's own search also takes it wrapped as { content: map }, as an updated index arrives, so both shapes are read here.
  let pages = null;
  const pagesReady = (
    typeof fetchData !== 'undefined' ? fetchData : Promise.resolve(null)
  )
    .then((data) =>
      data && typeof data.content === 'object' ? data.content : data
    )
    .catch(() => null)
    .then((data) => (pages = data));

  // The index stores page text HTML-escaped (&gt;, &quot;), which Quartz's own excerpt shows by writing it as HTML; the excerpts here are written as text, so it is unescaped first, once per page. A detached textarea parses its content as text only, so no markup in it is ever built.
  const pageTexts = new Map();
  const unescaper = document.createElement('textarea');
  const pageText = (address, page) => {
    if (!pageTexts.has(address)) {
      unescaper.innerHTML = page.content ?? '';
      pageTexts.set(address, unescaper.value);
    }
    return pageTexts.get(address);
  };

  // Quartz's own excerpt (one passage of up to 60 words) is replaced by Help's excerpts. Quartz's result card carries the page's address as its id. A card is handled once; Quartz builds new cards for every change to the field.
  const reshapeResult = (card, query) => {
    card.dataset.helpResult = '';
    const page = pages?.[card.id];
    const words = query
      .toLowerCase()
      .split(/\s+/)
      .filter((word) => word && !word.startsWith('#'));
    const excerpts =
      page && query.length >= MIN_QUERY_LENGTH
        ? createExcerpts(pageText(card.id, page), words)
        : [];
    card.querySelector(':scope > .card-description')?.replaceWith(...excerpts);
    if (page?.filePath)
      card.append(
        createFolderNote(
          page.filePath,
          words,
          !!card.querySelector('.card-title .highlight')
        )
      );
  };

  const reshapeResults = (search) => {
    const query = search.querySelector('.search-bar')?.value ?? '';
    for (const card of search.querySelectorAll(
      '.result-card:not(.no-match):not([data-help-result])'
    ))
      reshapeResult(card, query);
  };

  // Quartz rebuilds the result cards after each change to the field. A mutation observer's callback runs before the next paint, so Quartz's own excerpt never shows. Watched again after each navigation, since a page brings its own search markup.
  let observers = [];
  const watchSearches = () => {
    for (const observer of observers) observer.disconnect();
    observers = [...document.querySelectorAll('.search')].map((search) => {
      const observer = new MutationObserver(() => {
        if (pages) reshapeResults(search);
        else void pagesReady.then(() => reshapeResults(search));
      });
      const layout = search.querySelector('.search-layout');
      if (layout) observer.observe(layout, { childList: true, subtree: true });
      return observer;
    });
  };
  // Quartz fires nav on the first load too
  document.addEventListener('nav', watchSearches);
  document.addEventListener('render', watchSearches);
}

SearchDropdown.afterDOMLoaded = transformSync(
  `(${searchDropdown.toString()})()`,
  { minify: true }
).code;

const SearchDropdown_default = () => SearchDropdown;

export { SearchDropdown_default as SearchDropdown };
