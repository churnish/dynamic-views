// Math for Dynamic Views Help: a Quartz transformer plugin of our own that renders math as Obsidian Help does, in place of Quartz's math plugin, which is turned off in quartz.config.yaml. Help renders each formula in the reader's browser with MathJax 4 (HTML output, its TeX font); Quartz's plugin offered KaTeX or MathJax 3 with SVG output, which draw formulas at other sizes. The build only marks the formulas up as Help's are (span.math.math-inline, div.math.math-block, holding the TeX), and a script renders them. remark-math is installed into the Quartz checkout by prepare-quartz.sh. Hand-written ESM, since Quartz links a local plugin without ever building it.
import { transformSync } from 'esbuild';
import remarkMath from 'remark-math';
import { SKIP, visit } from 'unist-util-visit';
import { textOf } from '../../code-blocks/dist/index.js';

const hasClass = (node, name) =>
  node.type === 'element' && (node.properties?.className ?? []).includes(name);

const formula = (tagName, className, tex) => ({
  type: 'element',
  tagName,
  properties: { className: ['math', className] },
  children: [{ type: 'text', value: tex }],
});

// remark-math hands formulas over as code elements (`code.math-inline`, `pre > code.math-display`); each becomes Help's element holding the plain TeX
function markUpFormulas(tree) {
  visit(tree, 'element', (node, index, parent) => {
    if (hasClass(node, 'math-inline')) {
      parent.children[index] = formula('span', 'math-inline', textOf(node));
      return SKIP;
    }
    if (node.tagName === 'pre' && node.children.some((code) => hasClass(code, 'math-display'))) {
      parent.children[index] = formula('div', 'math-block', textOf(node).replace(/\n$/, ''));
      return SKIP;
    }
  });
}

// Runs in the browser, so it uses nothing from this module. MathJax loads only on a page with math, once, configured as Help configures it (HTML output, the TeX font, no menu). Each formula is typeset at MathJax's own size, 100% of the text, as on Help; matching the surrounding letters' height (getMetricsFor) would enlarge it.
function renderMath() {
  const MATHJAX_URL = 'https://cdn.jsdelivr.net/npm/mathjax@4.1.3/tex-chtml.js';
  // Quartz's router removes every element of the page head not marked data-persist when it opens another page, which took MathJax's loader and its stylesheets with it and left the next page's formulas unstyled; they are marked to stay
  const MATHJAX_SHEETS = 'head > style[id^="MJX-"]';
  const keepAcrossPages = (element) => {
    element.dataset.persist = '';
  };
  let mathjaxReady;
  const loadMathJax = () => {
    mathjaxReady ??= new Promise((resolve, reject) => {
      window.MathJax = {
        startup: { typeset: false, ready: () => { window.MathJax.startup.defaultReady(); window.MathJax.startup.promise.then(resolve, reject); } },
        output: { font: 'mathjax-tex' },
        options: { enableMenu: false },
      };
      const script = document.createElement('script');
      script.src = MATHJAX_URL;
      script.async = true;
      script.onerror = reject;
      keepAcrossPages(script);
      document.head.append(script);
    });
    return mathjaxReady;
  };
  const render = async () => {
    const formulas = [...document.querySelectorAll('article .math:not(.is-loaded)')];
    if (!formulas.length) return;
    await loadMathJax();
    const { MathJax } = window;
    for (const formula of formulas) {
      const display = formula.classList.contains('math-block');
      const tex = formula.textContent;
      const container = await MathJax.tex2chtmlPromise(tex, { display });
      formula.replaceChildren(container);
      formula.classList.add('is-loaded');
    }
    MathJax.startup.document.clear();
    MathJax.startup.document.updateDocument();
    // MathJax adds a sheet for each font part a page's formulas need, so the sheets are marked after every pass
    for (const sheet of document.querySelectorAll(MATHJAX_SHEETS)) keepAcrossPages(sheet);
  };
  const run = () => render().catch((error) => console.error(error));
  document.addEventListener('nav', run);
  document.addEventListener('render', run);
}

// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships an inline script as written, so it is minified here, as Quartz's own scripts are
const renderScript = transformSync(`(${renderMath.toString()})()`, { minify: true }).code;

export default function MathFormulas() {
  return {
    name: 'MathFormulas',
    markdownPlugins() {
      return [remarkMath];
    },
    htmlPlugins() {
      return [() => (tree) => markUpFormulas(tree)];
    },
    externalResources() {
      return { js: [{ script: renderScript, loadTime: 'afterDOMReady', contentType: 'inline' }] };
    },
  };
}
