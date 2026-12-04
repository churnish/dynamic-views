// Explorer folds for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script, opening only the folder that holds the current page, with every other folder folded, as Obsidian Help's sidebar does. Quartz's explorer (with useSavedState off in quartz.config.yaml) starts every folder folded and opens the current page's folder by comparing addresses, which never match here: permalinks give pages short addresses (`/groups`) outside their folder's (`view/`), and a folder whose address merely starts a page's (`view`, `view-appearance`) opens wrongly. It also marks the current page's row (its list item) with help-current-page, which custom.css draws the row by. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const ExplorerFolds = () => null;

// Runs in the browser, so it uses nothing from this module.
function foldToCurrentPage() {
  const INSTANT_CLASS = 'explorer-folds-instant';
  // The page list's scroll position when the last page was left. Quartz keeps it across a page change too, but restores it before these folds open the current folder, onto a list of folded folders too short to scroll, so it is lost; it is put back here once the folds are set.
  let savedScrollTop = null;
  document.addEventListener('prenav', () => {
    savedScrollTop =
      document.querySelector('.explorer .explorer-ul')?.scrollTop ?? null;
  });

  // Each folder's state as Quartz draws it: `open` on its contents, `is-collapsed` on its row and arrow when shut. Set with transitions off and committed by a forced layout, so the folds appear at once: Quartz measures the list to scroll it before this runs, which lays out the folds it drew, so a plain change would animate them.
  function applyFolds(list) {
    list.classList.add(INSTANT_CLASS);
    // Quartz marks the current page's link, and only when it builds the list, so the row is marked as each build lands
    for (const item of list.querySelectorAll('li.nav-file')) {
      item.classList.toggle(
        'help-current-page',
        !!item.querySelector(':scope > .nav-file-title.active')
      );
    }
    for (const outer of list.querySelectorAll('.folder-outer')) {
      const open = !!outer.querySelector('a.active');
      outer.classList.toggle('open', open);
      const row = outer.previousElementSibling;
      row?.parentElement?.classList.toggle('is-collapsed', !open);
      row?.querySelector('.folder-icon')?.classList.toggle('is-collapsed', !open);
    }
    void list.offsetHeight;
    list.classList.remove(INSTANT_CLASS);
    // Quartz empties the list before refilling it; the position is restored once, on the refilled list
    if (!list.querySelector('.nav-file')) return;
    if (savedScrollTop !== null) list.scrollTop = savedScrollTop;
    savedScrollTop = null;
    revealActiveRow(list);
  }
  // Only the list scrolls, at once, and only when the current page's row is out of its view, as on Help. Quartz brings the row into view itself, but while its folder is still folded.
  function revealActiveRow(list) {
    const row = list.querySelector('a.active');
    if (!row) return;
    const rowRect = row.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom;
    else if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top;
  }
  // Quartz rebuilds the page list after each page change, asynchronously, so the folds are set as each rebuild lands. The observer runs before the browser draws the new rows, which have no drawn state yet, so they appear already folded or open with no fold animation; a frame's delay drew Quartz's folds first and animated the current folder open. A fold the reader changes on the page afterwards only toggles classes, which this leaves alone.
  const watched = new WeakSet();
  function watch() {
    for (const list of document.querySelectorAll('.explorer .explorer-ul')) {
      if (watched.has(list)) continue;
      watched.add(list);
      new MutationObserver(() => applyFolds(list)).observe(list, {
        childList: true,
      });
      applyFolds(list);
    }
  }
  document.addEventListener('nav', watch);
}

// Turns off the fold and arrow transitions while the folds are set
ExplorerFolds.css = `.explorer-folds-instant, .explorer-folds-instant * { transition: none !important; }`;

ExplorerFolds.afterDOMLoaded = transformSync(
  `(${foldToCurrentPage.toString()})()`,
  { minify: true }
).code;

const ExplorerFolds_default = () => ExplorerFolds;

export { ExplorerFolds_default as ExplorerFolds };
