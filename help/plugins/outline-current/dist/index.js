// Outline current section for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script, marking the "On this page" entry for the section being read with .is-current and flashing the heading an entry jumps to, both drawn by help/custom.css as Obsidian Help draws them. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const OutlineCurrent = () => null;

// Runs in the browser, so it uses nothing from this module.
function markOutlineCurrent() {
  // The outline entry for the section being read: the last heading the outline lists that has reached the reading line, as on Help, or the first such heading before any has. Headings the outline leaves out (an h4 under a listed h3) never take over from the entry above them. Quartz's own .in-view marks every section that has been on screen and keeps them, so it cannot say which one is being read. Bound once; the page's outline is read again on every nav.
  let headings = [];
  let linksById = new Map();
  let currentId = null;
  // The reading line: where a jump leaves a heading (its scroll-margin-top, 11px in help/custom.css, plus the page's scroll-padding-top), plus 1px of slack, so the heading an outline click jumps to counts as reached. Read again after a resize, which can change either value.
  let line = 1;
  let lineStale = true;
  const readLine = () => {
    lineStale = false;
    if (headings.length === 0) return;
    const margin =
      parseFloat(getComputedStyle(headings[0]).scrollMarginTop) || 0;
    // A root without scroll padding reports auto
    const padding =
      parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) ||
      0;
    line = margin + padding + 1;
  };
  const setCurrent = (id) => {
    if (id === currentId) return;
    for (const link of linksById.get(currentId) ?? [])
      link.classList.remove('is-current');
    for (const link of linksById.get(id) ?? [])
      link.classList.add('is-current');
    currentId = id;
  };
  const readOutline = () => {
    linksById = new Map();
    for (const link of document.querySelectorAll('.toc-content a[data-for]')) {
      link.classList.remove('is-current');
      const links = linksById.get(link.dataset.for) ?? [];
      links.push(link);
      linksById.set(link.dataset.for, links);
    }
    headings = [
      ...document.querySelectorAll('article :is(h2, h3, h4, h5, h6)[id]'),
    ].filter((heading) => linksById.has(heading.id));
    currentId = null;
    lineStale = true;
  };
  let frame = 0;
  function markCurrentSection() {
    frame = 0;
    if (lineStale) readLine();
    let current = headings[0];
    for (const heading of headings) {
      // Headings come in page order, so the first one below the line ends the search
      if (heading.getBoundingClientRect().top > line) break;
      current = heading;
    }
    setCurrent(current?.id ?? null);
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(markCurrentSection);
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener(
    'resize',
    () => {
      lineStale = true;
      schedule();
    },
    { passive: true }
  );
  // Quartz fires nav on the first load too
  document.addEventListener('nav', () => {
    readOutline();
    schedule();
  });

  // The heading an outline entry or a same-page link jumps to flashes yellow for 3s, as on Help; help/custom.css draws the flash. A second click moves the flash to its own heading and restarts the 3s.
  const FLASH_CLASS = 'help-heading-flash';
  const FLASH_MS = 3000;
  let flashed = null;
  let flashTimer = 0;
  function endFlash() {
    clearTimeout(flashTimer);
    flashed?.classList.remove(FLASH_CLASS);
    flashed = null;
  }
  document.addEventListener('click', (event) => {
    // Same-page links in the text, such as "image formats" pointing to a section below; the heading's own link button copies instead of jumping, so it is left out
    const link = event.target.closest?.(
      '.toc-content a[data-for], article a[href^="#"]:not([role="anchor"])'
    );
    const id =
      link?.dataset.for ??
      (link ? decodeURIComponent(link.getAttribute('href').slice(1)) : '');
    const heading = id && document.getElementById(id);
    if (!heading) return;
    flash(heading);
  });
  function flash(heading) {
    endFlash();
    flashed = heading;
    heading.classList.add(FLASH_CLASS);
    flashTimer = setTimeout(endFlash, FLASH_MS);
  }
  // A page opened at a heading (an address with #section, typed in or followed from elsewhere) flashes that heading, as Help does on load
  function flashAddressHeading() {
    const id = decodeURIComponent(location.hash.slice(1));
    // Null, not the empty id, for an address without a hash: optional chaining calls through an empty string
    const heading = id ? document.getElementById(id) : null;
    if (heading?.matches('article :is(h1, h2, h3, h4, h5, h6)')) flash(heading);
  }
  // Quartz keeps no article across a page change, so a flash still running is dropped with its page. Quartz fires nav on the first load too.
  document.addEventListener('nav', () => {
    endFlash();
    flashAddressHeading();
  });
  // A new #section for the page on screen (typed in, or Back and Forward between its headings) only scrolls in Quartz's router, with no nav; the browser still reports the address change
  window.addEventListener('hashchange', flashAddressHeading);
}

OutlineCurrent.afterDOMLoaded = transformSync(
  `(${markOutlineCurrent.toString()})()`,
  { minify: true }
).code;

const OutlineCurrent_default = () => OutlineCurrent;

export { OutlineCurrent_default as OutlineCurrent };
