// Graph redraw for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script, redrawing the local graph, or the graph open in the global graph's box (the global graph, or the local graph enlarged by its Expand button), when its box changes width. Quartz's graph sizes its canvas from the box's width once, when it draws, and redraws only on navigation or a theme change, so the global graph, 90% of the window wide, kept its first width when the window was resized. A local graph hidden at load (help/custom.css hides it below desktop width) needs no redraw: Quartz draws a graph only once its box shows. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const GraphRedraw = () => null;

// Runs in the browser, so it uses nothing from this module.
function redrawGraphOnResize() {
  // Waits for a window drag to settle, so a resize redraws the graph once rather than restarting its layout on every frame.
  const SETTLE_MS = 150;
  let timer = 0;
  // The graph listens for no resize and exposes no redraw call; help/prepare-quartz.sh has it redraw on this event, which only this script sends. Quartz's own redraw trigger, a theme change, now only recolors the graph (the graph-look plugin), keeping its layout.
  function redraw() {
    timer = 0;
    document.dispatchEvent(new CustomEvent('help-graph-redraw'));
  }
  // A box whose width no longer matches its canvas, drawn for another window width. A hidden box (no content width, its padding aside) is left alone; it is redrawn once it shows. Comparing against the canvas, not the last width seen, also skips the observer's first report and boxes whose graph has not drawn yet.
  function needsRedraw(container) {
    // The content width, which help/prepare-quartz.sh has Quartz size the canvas to: the global graph's box insets its canvas with padding
    const style = getComputedStyle(container);
    const width = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const canvas = container.querySelector('canvas');
    if (width <= 0 || !canvas) return false;
    return Math.abs(width - parseFloat(canvas.style.width || '0')) > 1;
  }
  const GRAPH_BOXES = '.graph-container, .global-graph-container';
  const observer = new ResizeObserver(() => {
    const containers = document.querySelectorAll(GRAPH_BOXES);
    if (![...containers].some(needsRedraw)) return;
    clearTimeout(timer);
    timer = setTimeout(redraw, SETTLE_MS);
  });
  // Navigation can replace the sidebar, so the boxes are looked up again on every page.
  function observeGraphs() {
    observer.disconnect();
    for (const container of document.querySelectorAll(GRAPH_BOXES))
      observer.observe(container);
  }
  observeGraphs();
  document.addEventListener('nav', observeGraphs);
}

GraphRedraw.afterDOMLoaded = transformSync(
  `(${redrawGraphOnResize.toString()})()`,
  { minify: true }
).code;

const GraphRedraw_default = () => GraphRedraw;

export { GraphRedraw_default as GraphRedraw };
