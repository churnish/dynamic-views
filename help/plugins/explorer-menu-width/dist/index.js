// Explorer menu width for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script, keeping the page list's two states apart when the window crosses phone width. Quartz's explorer is one element in two roles: the page list in the sidebar above 750px, and the slide-out menu at 750px and below, where its `collapsed` class means "menu closed". Quartz sets that class only when a page loads, so a page loaded at phone width kept it after widening, and its desktop rule then hid the whole page list (help/custom.css hides the desktop heading that would have reopened it); a page loaded wide and narrowed showed the menu open over the page. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const ExplorerMenuWidth = () => null;

// Runs in the browser, so it uses nothing from this module.
function resetExplorerOnPhoneWidth() {
  // The phone breakpoint, Help's, which prepare-quartz.sh writes into Quartz's explorer styles and menu button.
  const phone = window.matchMedia('(width <= 750px)');
  // Entering phone width closes the menu, as a page loaded there starts; leaving it shows the list, as a page loaded wide does. Navigation replaces the explorer, so it is looked up at each change.
  function sync() {
    for (const explorer of document.querySelectorAll('.explorer')) {
      explorer.classList.toggle('collapsed', phone.matches);
      // Quartz states the open state on the buttons that toggle the explorer, as it does when one is pressed
      for (const toggle of explorer.querySelectorAll('.explorer-toggle'))
        toggle.setAttribute('aria-expanded', phone.matches ? 'false' : 'true');
    }
    // Quartz locks page scrolling while the menu is open; a menu closed here must release it too.
    if (phone.matches)
      document.documentElement.classList.remove('mobile-no-scroll');
  }
  phone.addEventListener('change', sync);
}

ExplorerMenuWidth.afterDOMLoaded = transformSync(
  `(${resetExplorerOnPhoneWidth.toString()})()`,
  { minify: true }
).code;

const ExplorerMenuWidth_default = () => ExplorerMenuWidth;

export { ExplorerMenuWidth_default as ExplorerMenuWidth };
