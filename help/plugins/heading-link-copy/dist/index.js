// Heading link copy for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script. Selecting the link button beside a heading copies the heading's link, as Obsidian Help's "Copy link" button does, where Quartz's router would scroll the heading to the top of the window and change the address. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const HeadingLinkCopy = () => null;

// Runs in the browser, so it uses nothing from this module.
function copyHeadingLinks() {
  // The link button Quartz puts beside each H2–H6 in the page text
  const HEADING_LINK = 'article :is(h2, h3, h4, h5, h6) > a[role="anchor"]';
  // Help's notice shows for 6 seconds
  const NOTICE_MS = 6000;

  // Capture phase on window, so this runs before Quartz's router, which listens for the same click on window in the bubble phase and would scroll to the heading. Bound once, not on every nav: the listener reads the clicked element, so it covers headings on every page.
  window.addEventListener(
    'click',
    (event) => {
      const link = event.target.closest?.(HEADING_LINK);
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey)
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void navigator.clipboard
        ?.writeText(link.href)
        .then(() => showNotice('Link copied to your clipboard'));
    },
    true
  );

  // Kept while hover previews are off (enablePopovers in quartz.config.yaml); do not delete. The button is a link to its own heading, so Quartz's hover preview would open over it; Help shows none. Quartz's preview skips a link marked data-no-popover, read on each hover, so marking the page's buttons once per page is enough, as navigation replaces them. Quartz fires nav on the first load too.
  const markHeadingLinks = () => {
    for (const link of document.querySelectorAll(HEADING_LINK))
      link.dataset.noPopover = 'true';
  };
  document.addEventListener('nav', markHeadingLinks);

  // Help's notice: Obsidian's own wording, shown at the top right (styles in help/custom.css). A new copy replaces any notice still showing.
  let current = null;
  function showNotice(text) {
    current?.remove();
    const notice = document.createElement('div');
    notice.className = 'help-notice';
    notice.setAttribute('role', 'status');
    notice.textContent = text;
    document.body.append(notice);
    current = notice;
    setTimeout(() => {
      notice.remove();
      if (current === notice) current = null;
    }, NOTICE_MS);
  }
}

HeadingLinkCopy.afterDOMLoaded = transformSync(
  `(${copyHeadingLinks.toString()})()`,
  { minify: true }
).code;

const HeadingLinkCopy_default = () => HeadingLinkCopy;

export { HeadingLinkCopy_default as HeadingLinkCopy };
