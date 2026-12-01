// Language switcher for Dynamic Views Help: a Quartz component plugin of our own giving the site Obsidian Help's language menu, listing only English. Hand-written ESM, since Quartz links a local plugin without ever building it. Markup and behavior are our own; its styles live in help/custom.css. Icons are Lucide's globe (ISC), chevron-down and search (MIT), whose notices are in help/content/Attachments/icons/LICENSE.txt.
import { jsx, jsxs } from 'preact/jsx-runtime';
// Quartz's own esbuild, linked into node_modules/ like preact through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const LIST_ID = 'language-switcher-list';
const ENGLISH_OPTION_ID = 'language-switcher-option-en';

// Lucide's stroke style at its 24-unit box; sizes are set in CSS
const lucideIcon = (className, children) =>
  jsxs('svg', {
    class: className,
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    children,
  });

const globeIcon = () =>
  lucideIcon('language-switcher-globe', [
    jsx('circle', { cx: '12', cy: '12', r: '10' }),
    jsx('path', { d: 'M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20' }),
    jsx('path', { d: 'M2 12h20' }),
  ]);

const chevronIcon = () =>
  lucideIcon('language-switcher-chevron', [jsx('path', { d: 'm6 9 6 6 6-6' })]);

const searchIcon = () =>
  lucideIcon('language-switcher-filter-icon', [
    jsx('path', { d: 'm21 21-4.34-4.34' }),
    jsx('circle', { cx: '11', cy: '11', r: '8' }),
  ]);

// role="option" sits on the li itself: Chromium drops an option role on a link nested in the li
const LanguageSwitcher = ({ displayClass }) =>
  jsxs('div', {
    class: displayClass
      ? `language-switcher ${displayClass}`
      : 'language-switcher',
    children: [
      jsxs('button', {
        type: 'button',
        class: 'language-switcher-button',
        'aria-haspopup': 'listbox',
        'aria-expanded': 'false',
        'aria-controls': LIST_ID,
        'aria-label': 'Language: English',
        children: [
          globeIcon(),
          jsx('span', { class: 'language-switcher-name', children: 'English' }),
          jsx('span', { class: 'language-switcher-code', children: 'EN' }),
          chevronIcon(),
        ],
      }),
      jsxs('div', {
        class: 'language-switcher-panel',
        hidden: true,
        children: [
          jsxs('div', {
            class: 'language-switcher-filter',
            children: [
              searchIcon(),
              jsx('input', {
                class: 'language-switcher-filter-input',
                type: 'text',
                role: 'combobox',
                'aria-controls': LIST_ID,
                'aria-expanded': 'true',
                'aria-autocomplete': 'list',
                'aria-activedescendant': ENGLISH_OPTION_ID,
                placeholder: 'Switch language...',
                'aria-label': 'Switch language...',
                autocomplete: 'off',
                spellcheck: 'false',
              }),
            ],
          }),
          jsxs('ul', {
            class: 'language-switcher-list',
            id: LIST_ID,
            role: 'listbox',
            'aria-label': 'Languages',
            children: [
              jsx('li', {
                class: 'language-switcher-option is-current is-highlighted',
                id: ENGLISH_OPTION_ID,
                role: 'option',
                'aria-selected': 'true',
                'data-locale': 'en',
                children: 'English',
              }),
              jsx('li', {
                class: 'language-switcher-empty',
                role: 'presentation',
                hidden: true,
                children: 'No results',
              }),
            ],
          }),
        ],
      }),
    ],
  });

// Runs in the browser, so it uses nothing from this module: Quartz takes the script as a string, and stringifying a real function keeps it readable and checkable as ordinary JavaScript.
function wireLanguageSwitchers() {
  // Quartz fires nav on first load and after each SPA navigation, keeps the same sidebar nodes across navigations, and runs addCleanup callbacks before the next one. Removing every listener there keeps them from doubling, which made one click open and close the panel.
  document.addEventListener('nav', () => {
    for (const switcher of document.querySelectorAll('.language-switcher'))
      wireSwitcher(switcher);
  });

  function wireSwitcher(switcher) {
    const button = switcher.querySelector('.language-switcher-button');
    const panel = switcher.querySelector('.language-switcher-panel');
    const filter = switcher.querySelector('.language-switcher-filter-input');
    const list = switcher.querySelector('.language-switcher-list');
    const empty = switcher.querySelector('.language-switcher-empty');
    const options = [...switcher.querySelectorAll('.language-switcher-option')];
    if (!button || !panel || !filter || !list || !empty) return;

    const listen = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      window.addCleanup(() => target.removeEventListener(type, handler, options));
    };

    const visibleOptions = () => options.filter((option) => !option.hidden);

    const highlight = (option) => {
      for (const other of options)
        other.classList.toggle('is-highlighted', other === option);
      if (option) filter.setAttribute('aria-activedescendant', option.id);
      else filter.removeAttribute('aria-activedescendant');
    };

    // The panel is fixed to the window rather than placed under the switcher, because the right sidebar scrolls on short windows and so clips anything past its edges, and the panel, as wide as Help's and aligned to the button's right edge as there, reaches past the sidebar's left edge. A transformed or filtered ancestor would make the panel's origin its own corner instead of the window's, so the origin is measured, not assumed, once per open.
    let origin = null;
    const measureOrigin = () => {
      panel.style.setProperty('--language-switcher-panel-left', '0px');
      panel.style.setProperty('--language-switcher-panel-top', '0px');
      origin = panel.getBoundingClientRect();
    };
    const place = () => {
      if (panel.hidden) return;
      const anchor = button.getBoundingClientRect();
      panel.style.setProperty('--language-switcher-panel-left', `${anchor.right - origin.width - origin.left}px`);
      panel.style.setProperty('--language-switcher-panel-top', `${anchor.bottom + 4 - origin.top}px`);
    };
    // Scrolling and resizing report many times a frame; the panel is placed once per frame
    let placeFrame = 0;
    const schedulePlace = () => {
      if (!placeFrame)
        placeFrame = requestAnimationFrame(() => {
          placeFrame = 0;
          place();
        });
    };

    const open = () => {
      panel.hidden = false;
      measureOrigin();
      place();
      button.setAttribute('aria-expanded', 'true');
      filter.value = '';
      for (const option of options) option.hidden = false;
      empty.hidden = true;
      highlight(
        options.find((option) => option.classList.contains('is-current')) ??
          options[0] ??
          null
      );
      // Help decides by input, not width: a tap, on a tablet too, must not raise the on-screen keyboard
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches)
        filter.focus();
    };

    const close = () => {
      panel.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    };

    // Only English exists, and it is the current language, so picking it just closes the panel. Focus goes back to the button when it was inside the switcher; otherwise it would fall to the body from inside the hidden panel.
    const chooseCurrentLanguage = () => {
      const focusWasInside = switcher.contains(document.activeElement);
      close();
      if (focusWasInside) button.focus();
    };

    listen(button, 'click', () => (panel.hidden ? open() : close()));

    listen(filter, 'input', () => {
      const query = filter.value.trim().toLowerCase();
      for (const option of options)
        option.hidden = !option.textContent.toLowerCase().includes(query);
      const visible = visibleOptions();
      empty.hidden = visible.length > 0;
      highlight(visible[0] ?? null);
    });

    listen(list, 'click', (event) => {
      if (event.target.closest('.language-switcher-option'))
        chooseCurrentLanguage();
    });

    // On the whole switcher rather than the panel, so Escape also works while focus is still on the button
    listen(switcher, 'keydown', (event) => {
      if (panel.hidden || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        button.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const visible = visibleOptions();
        if (visible.length === 0) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const current = visible.findIndex((option) =>
          option.classList.contains('is-highlighted')
        );
        // With nothing highlighted, Down starts at the first option and Up at the last
        let next = (current + step + visible.length) % visible.length;
        if (current === -1) next = step === 1 ? 0 : visible.length - 1;
        highlight(visible[next]);
      } else if (event.key === 'Enter') {
        if (
          !visibleOptions().some((option) =>
            option.classList.contains('is-highlighted')
          )
        )
          return;
        // Also stops Enter on the button from clicking it, which would reopen the panel
        event.preventDefault();
        chooseCurrentLanguage();
      }
    });

    // Tabbing out of the filter otherwise leaves the panel open over the graph. Focus moving to nothing (a click on plain text) is left to the pointerdown handler.
    listen(switcher, 'focusout', (event) => {
      if (
        event.relatedTarget instanceof Node &&
        !switcher.contains(event.relatedTarget)
      )
        close();
    });

    // Scrolling the page or the sidebar moves the button, and Help's panel moves with its button. Capture catches the sidebar's own scroll, which does not bubble.
    listen(window, 'scroll', schedulePlace, { capture: true, passive: true });
    listen(window, 'resize', schedulePlace);

    listen(document, 'pointerdown', (event) => {
      if (!panel.hidden && !switcher.contains(event.target)) close();
    });
  }
}

// No LanguageSwitcher.css: inside a layout group even an empty string reaches the page as one more render-blocking stylesheet, since Quartz's group component drops only undefined styles
LanguageSwitcher.afterDOMLoaded = transformSync(
  `(${wireLanguageSwitchers.toString()})()`,
  { minify: true }
).code;

const LanguageSwitcher_default = () => LanguageSwitcher;

export { LanguageSwitcher_default as LanguageSwitcher };
