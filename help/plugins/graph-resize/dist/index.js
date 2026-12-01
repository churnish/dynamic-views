// Graph resize for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script, telling the local graph, or the graph open in the global graph's box (the global graph, or the local graph enlarged by its Expand button), when its box changes width. Quartz's graph sizes its canvas from the box once, when it draws, and listens for no resize; help/prepare-quartz.sh has it resize its canvas and recenter on help-graph-resize, keeping its layout, as Help's graph stays put through any window resize. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const GraphResize = () => null;

// Runs in the browser, so it uses nothing from this module.
function resizeGraphsWithTheirBoxes() {
  // A box whose content area has outgrown its canvas, which help/prepare-quartz.sh grows to cover the box and never shrinks (help/custom.css keeps it centered, so a shrinking box needs nothing). A hidden box (no content width) is left alone until it shows; comparing against the canvas, not the last size seen, also skips the observer's first report and boxes whose graph has not drawn yet. The global graph's box insets its canvas with padding, and its height follows the window's, so a height-only change counts too. The graph draws at least 250px tall.
  function needsResize(container) {
    const style = getComputedStyle(container);
    const width = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = Math.max(container.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom), 250);
    const canvas = container.querySelector('canvas');
    if (width <= 0 || !canvas) return false;
    return (
      width > parseFloat(canvas.style.width || '0') + 1 ||
      height > parseFloat(canvas.style.height || '0') + 1
    );
  }
  const GRAPH_BOXES = '.graph-container, .global-graph-container';
  // Growing keeps the layout and is drawn before the next paint, so each report is handled at once, as the window is dragged
  const observer = new ResizeObserver(() => {
    for (const container of document.querySelectorAll(GRAPH_BOXES))
      if (needsResize(container)) container.dispatchEvent(new CustomEvent('help-graph-resize'));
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

GraphResize.afterDOMLoaded = transformSync(
  `(${resizeGraphsWithTheirBoxes.toString()})()`,
  { minify: true }
).code;

const GraphResize_default = () => GraphResize;

export { GraphResize_default as GraphResize };
