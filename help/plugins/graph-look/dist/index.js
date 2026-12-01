// Graph look for Dynamic Views Help: a Quartz component plugin of our own that renders nothing and only ships a script, drawing the local graph (in the sidebar, or enlarged by its Expand button) and the global graph as Obsidian Help draws its own. The script defines window.helpGraphLook; help/patch-quartz.sh hooks Quartz's graph renderer into it, so Quartz keeps its zoom, drag and hover detection while this script sets every node's, line's and label's size, color and opacity on each frame Quartz renders, lays the global graph out with Help's forces, sizes each canvas to its box and decides which page a press lands on. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships a component's afterDOMLoaded string as written, so the script is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';

const GraphLook = () => null;

// Runs in the browser, so it uses nothing from this module.
function installGraphLook() {
  // Every size below was measured on Help at 2x pixel density (Retina screens): Help sizes its graph in device pixels, so on a 1x screen its nodes, labels and spacing come out twice as large and on a 3x screen smaller; this site keeps the 2x sizes on every screen. A Help size unit, at the default zoom, is this many CSS px; at other zooms it grows with the square root of the zoom, as on Help, so zooming in spreads nodes faster than it grows them.
  const PX_PER_SIZE_UNIT = Math.SQRT1_2 / 2;
  // Help sizes a page by its weight: 3 times the square root of weight plus one, between 8 units (2.83px) and 30 (10.6px). In the local graph the open page weighs 30 (16.7 units, a 5.9px radius) and every other page 0 (8 units), whatever their link counts; in the global graph a page weighs its link count, counting links to it and from it, so the open page is sized like any other.
  const MIN_SIZE = 8;
  const MAX_SIZE = 30;
  const LOCAL_CURRENT_WEIGHT = 30;
  const sizeForWeight = (weight) => Math.max(MIN_SIZE, Math.min(Math.sqrt(weight + 1) * 3, MAX_SIZE));
  // A Help layout unit at the default zoom, in CSS px: Help lays its graph out in device pixels at half scale, so at 2x pixel density a unit is a quarter of a CSS px.
  const PX_PER_LAYOUT_UNIT = 1 / 4;
  // Help's global graph forces, in its layout units: links pull toward 250 units, every page repels every other with strength 1000 (at no less than 30 units apart), a gentle pull toward the middle (0.1) keeps unlinked pages near, and pages keep 60 units apart. A force's strength scales with the square of a length change, so repulsion is converted with the square of the unit.
  const GLOBAL_LINK_DISTANCE = 250;
  const GLOBAL_REPEL = 1000;
  const GLOBAL_REPEL_MIN_DISTANCE = 30;
  const GLOBAL_CENTER_STRENGTH = 0.1;
  const GLOBAL_COLLIDE_RADIUS = 60;
  const GLOBAL_COLLIDE_STRENGTH = 0.5;
  // Help seeds a page within this many units of its already placed neighbors' midpoint per square root of page count, or else at random in a disc giving each page this much area squared: 60 units per page.
  const GLOBAL_SEED_SPACING = 60;
  // Help's layout starts at a third of Quartz's heat, so pages settle from their seeded places instead of flying in from across the box.
  const GLOBAL_START_ALPHA = 0.3;
  // Help dims what isn't linked to the hovered node to 20% opacity.
  const DIM_ALPHA = 0.2;
  // Help eases every change by moving 10% of the way to its target each frame, so an animation's speed follows the display's frame rate: 90% done in about 180ms at 120Hz, 365ms at 60Hz.
  const EASE_KEEP = 0.9;
  // Help draws lines 1 device px wide at any zoom.
  const LINE_WIDTH = 0.5;
  // A page's label text is 14 size units plus a quarter of the page's own size, as on Help
  const labelUnits = (size) => 14 + size / 4;
  // A label hangs this many size units below its page's dot
  const LABEL_GAP_UNITS = 5;
  // A hovered page's label slides this far down, in CSS px, and its text grows to half its label units in px (8px for a page, 9.1px for the open page) until zoomed past 2x.
  const HOVER_LABEL_DROP = 7.5;
  // Help wraps a label longer than 300 size units (106px at the default zoom), centering its lines.
  const LABEL_WRAP_UNITS = 300;
  // Help's label font, measured from its graph's text style: the system sans-serif stack at regular weight, which differs from the page text's stack (Quartz's default for graph labels) in its order and fallbacks.
  const LABEL_FONT = 'ui-sans-serif, -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, "Inter", "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Microsoft YaHei Light", sans-serif';
  // The hovered page's ring, in CSS px: 1 device px (half a CSS px) wide up to 2x zoom, widening with the square root of the zoom past that
  const ringWidthAt = (zoom) => Math.max(Math.sqrt(zoom / 2), 1) / 2;
  // A press opens or drags a page only within this many screen px of its dot as drawn, so a press on empty space pans
  const HIT_SLOP_PX = 4;
  // Quartz draws a graph at least this tall; a canvas outgrown by its box grows in steps of this many px and never shrinks, since resizing a canvas throws away what it shows and a window dragged wider would otherwise resize it on every frame (help/custom.css centers the canvas in its box, so a shrinking box needs nothing)
  const MIN_CANVAS_HEIGHT = 250;
  const CANVAS_GROWTH_STEP = 128;

  // Within these of their targets, eased values snap to them, so a graph at rest stops asking Quartz for frames: opacity within half of one 8-bit step, a color channel within a quarter step (rounded away when drawn), a label drop within 0.01px
  const SETTLED_FADE = 0.002;
  const SETTLED_CHANNEL = 0.25;
  const SETTLED_DROP = 0.01;

  // One frame of Help's easing, landing exactly on the target once within `settled` of it
  const ease = (current, target, settled) => {
    const next = current * EASE_KEEP + target * (1 - EASE_KEEP);
    return Math.abs(next - target) <= settled ? target : next;
  };
  const sameColor = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  // A color already at its target comes back as it is, so a graph at rest allocates nothing
  const easeColor = (current, target) =>
    sameColor(current, target) ? current : current.map((channel, i) => ease(channel, target[i], SETTLED_CHANNEL));
  // Eases a dot's or line's opacity and color one frame; answers whether both have reached their targets
  const easeLook = (look, fadeTarget, colorTarget) => {
    look.fade = ease(look.fade, fadeTarget, SETTLED_FADE);
    look.color = easeColor(look.color, colorTarget);
    return look.fade === fadeTarget && sameColor(look.color, colorTarget);
  };

  // Any CSS color to [r, g, b], parsed from its computed value: browsers serialize a computed sRGB color as rgb()/rgba(), or as color(srgb ...) when it came from color-mix(). Not read back from a canvas: Firefox's fingerprinting protection randomizes canvas pixel reads (measured: rgb(92, 92, 92) read back as 158,183,85), which turned the graph pink and green.
  function readColor(variable) {
    const probe = document.createElement('div');
    probe.style.color = `var(${variable})`;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    const srgb = color.match(/^color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)/);
    if (srgb) return srgb.slice(1, 4).map((channel) => Math.round(parseFloat(channel) * 255));
    const rgb = color.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
    if (rgb) return rgb.slice(1, 4).map((channel) => Math.round(parseFloat(channel)));
    console.warn(`graph-look: unreadable color for ${variable}: ${color}`);
    return [128, 128, 128];
  }
  const toTint = ([r, g, b]) => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
  const readGraphColors = () => ({
    node: readColor('--help-graph-node'),
    line: readColor('--help-graph-line'),
    text: readColor('--help-graph-text'),
    highlight: readColor('--help-graph-highlight'),
    ring: toTint(readColor('--help-graph-ring')),
  });
  // The theme's graph colors, read on the first draw and again on each theme change (retint); every graph draws from them
  let graphColors = null;

  // Help's global graph layout, in place of Quartz's: Quartz starts pages at random across the whole box and pulls them only toward their shared middle, so unlinked pages drift off. Pages are seeded as Help seeds them, then settle under Help's forces.
  function useGlobalLayout(simulation, nodes, links) {
    const d3 = window.d3;
    const neighbors = new Map(nodes.map((node) => [node.simulationData.id, []]));
    for (const { source, target } of links) {
      neighbors.get(source.id)?.push(source.id === target.id ? null : target);
      neighbors.get(target.id)?.push(source.id === target.id ? null : source);
    }
    const area = nodes.length * GLOBAL_SEED_SPACING * GLOBAL_SEED_SPACING;
    const discRadius = Math.sqrt(area / Math.PI) * PX_PER_LAYOUT_UNIT;
    const jitter = Math.sqrt(area) * PX_PER_LAYOUT_UNIT;
    const placed = new Set();
    for (const node of nodes) {
      const datum = node.simulationData;
      const anchors = neighbors.get(datum.id).filter((other) => other && placed.has(other.id));
      if (anchors.length > 0) {
        datum.x = anchors.reduce((sum, other) => sum + other.x, 0) / anchors.length + (Math.random() - 0.5) * jitter;
        datum.y = anchors.reduce((sum, other) => sum + other.y, 0) / anchors.length + (Math.random() - 0.5) * jitter;
      } else {
        const angle = Math.random() * 2 * Math.PI;
        const distance = Math.sqrt(Math.random()) * discRadius;
        datum.x = distance * Math.cos(angle);
        datum.y = distance * Math.sin(angle);
      }
      datum.vx = datum.vy = 0;
      placed.add(datum.id);
    }
    simulation
      .force('center', null)
      .force('radial', null)
      .force('x', d3.forceX(0).strength(GLOBAL_CENTER_STRENGTH))
      .force('y', d3.forceY(0).strength(GLOBAL_CENTER_STRENGTH))
      .alpha(GLOBAL_START_ALPHA);
    simulation.force('link')?.distance(GLOBAL_LINK_DISTANCE * PX_PER_LAYOUT_UNIT);
    simulation
      .force('charge')
      ?.strength(-GLOBAL_REPEL * PX_PER_LAYOUT_UNIT ** 2)
      .distanceMin(GLOBAL_REPEL_MIN_DISTANCE * PX_PER_LAYOUT_UNIT);
    simulation
      .force('collide')
      ?.radius(GLOBAL_COLLIDE_RADIUS * PX_PER_LAYOUT_UNIT)
      .strength(GLOBAL_COLLIDE_STRENGTH)
      .iterations(1);
  }

  // The size a graph's canvas takes in its box: the box's content area, so the global graph's box can carry Help's border and inset (help/custom.css) with the canvas inside them, at least Quartz's minimum height. help/patch-quartz.sh has Quartz size each canvas it draws by this.
  function canvasSize(container) {
    const style = getComputedStyle(container);
    return {
      width: container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      height: Math.max(container.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom), MIN_CANVAS_HEIGHT),
    };
  }

  // The graphs drawn now, each with what recolors it after a theme change and fits its canvas to its box. Quartz removes a graph's canvas when it tears the graph down (navigating, closing the global graph, a redraw), which keeps no stage objects alive to ask, so a graph whose canvas has left the page is dropped whenever the list is read.
  const drawnGraphs = new Set();
  function liveGraphs() {
    for (const graph of drawnGraphs) if (graph.isTornDown()) drawnGraphs.delete(graph);
    return drawnGraphs;
  }
  // A theme change recolors the drawn graphs in place instead of redrawing them, as on Help, so pages keep their places, the zoom and the pan: help/patch-quartz.sh routes Quartz's theme-change redraw here. Page and line colors then ease to the new theme's at Help's pace; labels switch at once, as Help's do.
  function retint() {
    graphColors = readGraphColors();
    for (const graph of liveGraphs()) graph.retint();
  }
  // Called by the graph-resize plugin whenever a graph's box changes size: a resize keeps the layout, as Help's graph does, where Quartz could only redraw from scratch and restart it.
  function fitCanvases() {
    for (const graph of liveGraphs()) graph.fitCanvas();
  }

  // Called by Quartz's renderer once per graph it draws, local or global, with its page nodes ({ simulationData, gfx, label }), its simulation's links ({ source, target }), the zoomed stage layer they sit in, its label maker, its frame request, its live state and its canvas resizer. Returns what Quartz calls in place of its own frame and hit test (drawFrame, which answers whether the eased fades need another frame, and hitRadius), or null to keep Quartz's own drawing.
  function attach({ container, nodes, links, layer, label, current, simulation, frame, state, resizeCanvas }) {
    liveGraphs();
    // The local graph enlarged by its Expand button is drawn in the global graph's box, which help/patch-quartz.sh marks help-graph-local while it shows the local graph; it is drawn as the local graph is, as on Help
    const local = container.classList.contains('graph-container') || container.classList.contains('help-graph-local');
    const global = !local && container.classList.contains('global-graph-container');
    if ((!global && !local) || nodes.length === 0) return null;
    const PIXI = window.PIXI;
    graphColors ??= readGraphColors();
    // Help counts a link once per direction between two pages, so a pair linking each other adds 2 to both
    const linkCounts = new Map();
    const seenLinks = new Set();
    for (const { source, target } of links) {
      const key = `${source.id}\n${target.id}`;
      if (seenLinks.has(key)) continue;
      seenLinks.add(key);
      linkCounts.set(source.id, (linkCounts.get(source.id) ?? 0) + 1);
      linkCounts.set(target.id, (linkCounts.get(target.id) ?? 0) + 1);
    }
    const weightOf = (id) => {
      if (global) return linkCounts.get(id) ?? 0;
      return id === current ? LOCAL_CURRENT_WEIGHT : 0;
    };
    const sizes = new Map(nodes.map((node) => [node.simulationData.id, sizeForWeight(weightOf(node.simulationData.id))]));
    const sizeOf = (id) => sizes.get(id) ?? MIN_SIZE;
    // Quartz creates a label only once its page is on screen and labels are showing, inside the frame this script replaces, so every page gets its label here
    for (const node of nodes) label(node);
    if (global) useGlobalLayout(simulation, nodes, links);
    else simulation.force('collide')?.radius((datum) => sizeOf(datum.id) * PX_PER_SIZE_UNIT);

    const looks = new Map();
    for (const node of nodes) {
      const { id } = node.simulationData;
      const size = sizeOf(id);
      node.gfx.clear().circle(0, 0, size * PX_PER_SIZE_UNIT).fill(0xffffff);
      const fontSize = labelUnits(size) * PX_PER_SIZE_UNIT;
      node.label.anchor.set(0.5, 0);
      node.label.style.fontSize = fontSize;
      node.label.style.fill = toTint(graphColors.text);
      node.label.style.fontFamily = LABEL_FONT;
      node.label.style.fontWeight = 'normal';
      node.label.style.wordWrap = true;
      node.label.style.wordWrapWidth = LABEL_WRAP_UNITS * PX_PER_SIZE_UNIT;
      node.label.style.align = 'center';
      // As on Help, pages fade in from nothing when the graph draws
      looks.set(id, { size, fontSize, fade: 0, color: graphColors.node, drop: 0, labelShown: false });
    }
    // Quartz strokes all its lines as one path, in one color; each of Help's lines eases its own color and opacity on hover, so each is stroked on its own, with its own color and opacity, into one shape under the pages
    const lineShape = layer.addChildAt(new PIXI.Graphics(), 0);
    lineShape.eventMode = 'none';
    const lines = links.map((datum) => ({ datum, look: { fade: DIM_ALPHA, color: graphColors.line } }));
    // The hovered page's 1-device-px ring, in the full accent color just outside its node
    const ring = new PIXI.Graphics();
    ring.eventMode = 'none';
    nodes[0].gfx.parent.addChild(ring);
    const canvas = container.querySelector('canvas');
    // The cursor while dragging, as on Help: a drag that starts on a page keeps Quartz's pointer, which the page's dot alone would lose once it trails the pointer, and dragging the background to pan shows a closed hand. Pixi reports the cursor it chose on the canvas's style, pointer over a page; the class lives until the button is released anywhere. Touch has no cursor.
    canvas?.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch' || event.button !== 0) return;
      const dragClass = canvas.style.cursor === 'pointer' ? 'help-graph-dragging-page' : 'help-graph-panning';
      container.classList.add(dragClass);
      const release = () => {
        container.classList.remove(dragClass);
        window.removeEventListener('pointerup', release);
        window.removeEventListener('pointercancel', release);
      };
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
    });

    function drawFrame() {
      let easing = false;
      // The canvas size is read each frame: a resize changes it without redrawing the graph
      const { hover, active, zoom, width, height } = state();
      const growth = Math.sqrt(zoom);
      // Labels show fully from the default zoom in, and fade out as the graph is zoomed out to half size
      const labelAlpha = Math.min(1, Math.max(0, Math.log2(zoom) + 1));
      const centerX = width / 2;
      const centerY = height / 2;
      ring.visible = false;

      for (const node of nodes) {
        const { id, x, y } = node.simulationData;
        if (x == null || y == null) continue;
        const look = looks.get(id);
        const hovered = id === hover;
        const lit = !hover || active.has(id);
        if (!easeLook(look, lit ? 1 : DIM_ALPHA, hovered ? graphColors.highlight : graphColors.node)) easing = true;
        const nodeX = x + centerX;
        const nodeY = y + centerY;
        // The graph layer is scaled by the zoom; dividing by it gives sizes in screen px
        const radius = look.size * PX_PER_SIZE_UNIT * growth;
        node.gfx.position.set(nodeX, nodeY);
        node.gfx.scale.set(1 / growth);
        node.gfx.alpha = look.fade;
        node.gfx.tint = toTint(look.color);

        const alpha = hovered ? 1 : look.fade * labelAlpha;
        const dropTarget = hovered ? HOVER_LABEL_DROP : 0;
        // A label that was hidden jumps to its place instead of sliding there
        look.drop = look.labelShown ? ease(look.drop, dropTarget, SETTLED_DROP) : dropTarget;
        if (look.drop !== dropTarget) easing = true;
        look.labelShown = alpha > 0.001;
        const screenFont = look.fontSize * growth;
        const shownFont = hovered ? Math.max(screenFont, labelUnits(look.size) / 2) : screenFont;
        node.label.visible = look.labelShown;
        node.label.alpha = alpha;
        node.label.scale.set(shownFont / look.fontSize / zoom);
        node.label.position.set(nodeX, nodeY + ((look.size + LABEL_GAP_UNITS) * PX_PER_SIZE_UNIT * growth + look.drop) / zoom);

        if (hovered) {
          const ringWidth = ringWidthAt(zoom);
          ring.clear().circle(nodeX, nodeY, (radius + ringWidth / 2) / zoom).stroke({ width: ringWidth / zoom, color: graphColors.ring });
          ring.visible = true;
        }
      }

      lineShape.clear();
      for (const { datum, look } of lines) {
        const { source, target } = datum;
        const touchesHover = hover !== null && (source.id === hover || target.id === hover);
        if (!easeLook(look, !hover || touchesHover ? 1 : DIM_ALPHA, touchesHover ? graphColors.highlight : graphColors.line)) easing = true;
        if (source.x == null || target.x == null) continue;
        const dx = target.x - source.x;
        const dy = target.y - source.y;
        const length = Math.hypot(dx, dy);
        // Lines run from node edge to node edge, as on Help, so a dimmed node shows no line through it
        const sourceRadius = sizeOf(source.id) * PX_PER_SIZE_UNIT / growth;
        const targetRadius = sizeOf(target.id) * PX_PER_SIZE_UNIT / growth;
        if (length <= sourceRadius + targetRadius) continue;
        const ux = dx / length;
        const uy = dy / length;
        lineShape
          .moveTo(source.x + centerX + ux * sourceRadius, source.y + centerY + uy * sourceRadius)
          .lineTo(target.x + centerX - ux * targetRadius, target.y + centerY - uy * targetRadius)
          .stroke({ width: LINE_WIDTH / zoom, color: toTint(look.color), alpha: look.fade });
      }
      return easing;
    }

    // The radius, in graph units, within which a press picks this page: its dot as drawn at the current zoom (growing with the square root of the zoom) plus HIT_SLOP_PX
    const hitRadius = (id) => {
      const { zoom } = state();
      return (sizeOf(id) * PX_PER_SIZE_UNIT * Math.sqrt(zoom) + HIT_SLOP_PX) / zoom;
    };

    // Grows the canvas to cover its box once the box has outgrown it. A hidden box (no width) is left alone until it shows.
    function fitCanvas() {
      const { width, height } = state();
      const box = canvasSize(container);
      if (box.width <= 0 || (box.width <= width && box.height <= height)) return;
      resizeCanvas(
        Math.max(width, Math.ceil(box.width / CANVAS_GROWTH_STEP) * CANVAS_GROWTH_STEP),
        Math.max(height, Math.ceil(box.height / CANVAS_GROWTH_STEP) * CANVAS_GROWTH_STEP)
      );
    }

    drawnGraphs.add({
      isTornDown: () => !canvas?.isConnected,
      retint() {
        for (const node of nodes) node.label.style.fill = toTint(graphColors.text);
        frame();
      },
      fitCanvas,
    });
    return { drawFrame, hitRadius };
  }

  window.helpGraphLook = { attach, canvasSize, fitCanvases, retint };
}

GraphLook.afterDOMLoaded = transformSync(`(${installGraphLook.toString()})()`, {
  minify: true,
}).code;

const GraphLook_default = () => GraphLook;

export { GraphLook_default as GraphLook };
