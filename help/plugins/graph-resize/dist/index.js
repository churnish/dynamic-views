// Graph resize for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script, telling the graph-look plugin when the local graph's box, or the global graph's box (holding the global graph, or the local graph enlarged by its Expand button), changes size. Quartz's graph sizes its canvas from the box once, when it draws, and listens for no resize; graph-look grows a canvas its box has outgrown (window.helpGraphLook.fitCanvases), keeping its layout, as Help's graph stays put through any window resize. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const GraphResize = () => null;

// Runs in the browser, so it uses nothing from this module.
function resizeGraphsWithTheirBoxes() {
  const GRAPH_BOXES = '.graph-container, .global-graph-container';
  // Each report is handled at once, as the window is dragged: graph-look draws a grown canvas again before the next paint. Its first report after observing finds every canvas already fitting its box.
  const observer = new ResizeObserver(() => window.helpGraphLook?.fitCanvases());
  // Navigation can replace the sidebar, so the boxes are looked up again on every page. Quartz fires nav on the first load too.
  document.addEventListener('nav', () => {
    observer.disconnect();
    for (const container of document.querySelectorAll(GRAPH_BOXES))
      observer.observe(container);
  });
}

GraphResize.afterDOMLoaded = transformSync(
  `(${resizeGraphsWithTheirBoxes.toString()})()`,
  { minify: true }
).code;

const GraphResize_default = () => GraphResize;

export { GraphResize_default as GraphResize };
