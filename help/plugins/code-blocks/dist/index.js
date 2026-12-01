// Code blocks for Dynamic Views Help: a Quartz transformer plugin of our own that builds code blocks as Obsidian Help does, in place of Quartz's highlighter (Shiki), which is turned off in quartz.config.yaml. Each block is colored by Prism, the highlighter Help uses, so every token gets the class Help gives it and custom.css colors it with Obsidian's own token rules; Shiki split code into different tokens, which no mapping to Help's colors could match. A script adds Help's copy button to each block. refractor (Prism for element trees) is installed into the Quartz checkout by prepare-quartz.sh. Hand-written ESM, since Quartz links a local plugin without ever building it.
import { transformSync } from 'esbuild';
import { refractor } from 'refractor/all';

const LANGUAGE_CLASS = /^language-(.+)$/;

const textOf = (node) =>
  node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join('');

// A block's code element carries its fence's language as a class (`language-css`); a language Prism doesn't know (cardlink, mermaid) stays plain text, as on Help
function highlightCode(code) {
  const language = (code.properties?.className ?? [])
    .map((name) => LANGUAGE_CLASS.exec(String(name))?.[1])
    .find(Boolean);
  if (!language || !refractor.registered(language)) return;
  code.children = refractor.highlight(textOf(code), language).children;
}

function highlightBlocks(node) {
  if (node.type === 'element' && node.tagName === 'pre') {
    for (const child of node.children) {
      if (child.type === 'element' && child.tagName === 'code') highlightCode(child);
    }
    return;
  }
  node.children?.forEach(highlightBlocks);
}

// Runs in the browser, so it uses nothing from this module. Help's copy button: after the code in each block, copying the code without the newline that ends it, then showing a check for 1s (styles in custom.css).
function addCopyButtons() {
  const COPIED_MS = 1000;
  const add = () => {
    for (const pre of document.querySelectorAll('article pre')) {
      const code = pre.querySelector(':scope > code');
      if (!code || pre.querySelector(':scope > .copy-code-button')) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'copy-code-button';
      button.ariaLabel = 'Copy';
      let timer;
      const copy = () => {
        navigator.clipboard.writeText(code.textContent.replace(/\n$/, '')).then(
          () => {
            button.blur();
            button.classList.add('is-copied');
            clearTimeout(timer);
            timer = setTimeout(() => button.classList.remove('is-copied'), COPIED_MS);
          },
          (error) => console.error(error)
        );
      };
      button.addEventListener('click', copy);
      window.addCleanup(() => button.removeEventListener('click', copy));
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
