// Code blocks for Dynamic Views Help: a Quartz transformer plugin of our own that builds code blocks as Obsidian Help does, in place of Quartz's highlighter (Shiki), which is turned off in quartz.config.yaml. Each block is colored by Prism, the highlighter Help uses, so every token gets the class Help gives it and custom.css colors it with Obsidian's own token rules; Shiki split code into different tokens, which no mapping to Help's colors could match. A script adds Help's copy button to each block. refractor (Prism for element trees) is installed into the Quartz checkout by prepare-quartz.sh. Hand-written ESM, since Quartz links a local plugin without ever building it.
import { transformSync } from 'esbuild';
import { refractor } from 'refractor/all';
import { SKIP, visit } from 'unist-util-visit';

const LANGUAGE_CLASS = /^language-(.+)$/;

// The text of an element tree, as written; the math plugin reads formulas with it too
export const textOf = (node) =>
  node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join('');

// A block's code element carries its fence's language as a class (`language-css`); a language Prism doesn't know (cardlink) stays plain text, as on Help
function highlightCode(code) {
  const language = (code.properties?.className ?? [])
    .map((name) => LANGUAGE_CLASS.exec(String(name))?.[1])
    .find(Boolean);
  if (!language || !refractor.registered(language)) return;
  code.children = refractor.highlight(textOf(code), language).children;
}

function highlightBlocks(tree) {
  visit(tree, 'element', (node) => {
    if (node.tagName !== 'pre') return;
    for (const child of node.children) {
      if (child.type === 'element' && child.tagName === 'code') highlightCode(child);
    }
    return SKIP;
  });
}

// Runs in the browser, so it uses nothing from this module. Help's copy button: after the code in each block, copying the code without the newline that ends it, then showing a check for 1s (styles in custom.css).
function addCopyButtons() {
  const COPIED_MS = 1000;
  const BUTTON_CLASS = 'copy-code-button';
  // Each button's pending return from the check to the copy icon, so a second copy restarts the 1s
  const resetTimers = new WeakMap();
  // One listener for every button on every page, bound once
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.(`article pre > .${BUTTON_CLASS}`);
    const code = button?.parentElement.querySelector(':scope > code');
    if (!code) return;
    navigator.clipboard.writeText(code.textContent.replace(/\n$/, '')).then(
      () => {
        button.blur();
        button.classList.add('is-copied');
        clearTimeout(resetTimers.get(button));
        resetTimers.set(button, setTimeout(() => button.classList.remove('is-copied'), COPIED_MS));
      },
      (error) => console.error(error)
    );
  });
  const add = () => {
    for (const pre of document.querySelectorAll('article pre')) {
      if (!pre.querySelector(':scope > code') || pre.querySelector(`:scope > .${BUTTON_CLASS}`)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = BUTTON_CLASS;
      button.ariaLabel = 'Copy';
      pre.append(button);
    }
  };
  document.addEventListener('nav', add);
  document.addEventListener('render', add);
}

// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships an inline script as written, so it is minified here, as Quartz's own scripts are
const copyButtonScript = transformSync(`(${addCopyButtons.toString()})()`, { minify: true }).code;

export default function CodeBlocks() {
  return {
    name: 'CodeBlocks',
    htmlPlugins() {
      return [() => (tree) => highlightBlocks(tree)];
    },
    externalResources() {
      return { js: [{ script: copyButtonScript, loadTime: 'afterDOMReady', contentType: 'inline' }] };
    },
  };
}
