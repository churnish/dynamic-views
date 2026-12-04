// Inline icons for Dynamic Views Help: a Quartz transformer plugin of our own that writes each interface icon (`![[lucide-<name>.svg#icon]]`) into the page as its own <svg>, read from content/Attachments/icons/ at build time. Quartz embeds an SVG file as an <object>, which loads as a separate document after the page text, so the icons popped in a moment late. It also marks each paragraph holding an interface screenshot (`#interface`) with a class custom.css lays it out by. Hand-written ESM, since Quartz links a local plugin without ever building it.
import { readFileSync } from 'node:fs';
import { fromHtml } from 'hast-util-from-html';
import { SKIP, visit } from 'unist-util-visit';

const ICONS_DIR = new URL('../../../content/Attachments/icons/', import.meta.url);
const ICON_FILE = /\/icons\/(lucide-[a-z0-9-]+\.svg)$/;

const svgCache = new Map();

// The file parsed into an <svg> element, with a class the stylesheet sizes and colors it by; aria-hidden, since the icon sits beside its bold label
function readIcon(fileName) {
  if (!svgCache.has(fileName)) {
    const markup = readFileSync(new URL(fileName, ICONS_DIR), 'utf8');
    const svg = fromHtml(markup, { fragment: true }).children.find(
      (child) => child.type === 'element' && child.tagName === 'svg'
    );
    svg.properties = { ...svg.properties, className: ['help-icon'], ariaHidden: 'true' };
    svgCache.set(fileName, svg);
  }
  return structuredClone(svgCache.get(fileName));
}

// Page text reaches this plugin as an element tree (Quartz's Markdown plugin parses the raw <object> embed into one), and the page renderer drops raw HTML, so each icon replaces its <object> as an element
function inlineIcons(tree) {
  visit(tree, 'element', (node, index, parent) => {
    if (node.tagName !== 'object') return;
    const match = ICON_FILE.exec(String(node.properties?.data ?? ''));
    if (!match) return;
    parent.children[index] = readIcon(match[1]);
    return SKIP;
  });
}

// An interface screenshot (`![alt](file.png#interface)`): an img whose address keeps the anchor, alone or in Quartz's image embed
const isInterfaceImage = (node) =>
  node.type === 'element' && node.tagName === 'img' && String(node.properties?.src ?? '').endsWith('#interface');
const holdsInterfaceImage = (node) =>
  isInterfaceImage(node) ||
  (node.type === 'element' &&
    (node.properties?.className ?? []).includes('image-embed') &&
    node.children.some(isInterfaceImage));

// A paragraph holding an interface screenshot gets help-interface-paragraph, which custom.css lays it out by
function markInterfaceParagraphs(tree) {
  visit(tree, 'element', (node) => {
    if (node.tagName !== 'p' || !node.children.some(holdsInterfaceImage)) return;
    node.properties.className = [...(node.properties.className ?? []), 'help-interface-paragraph'];
  });
}

export default function InlineIcons() {
  return {
    name: 'InlineIcons',
    htmlPlugins() {
      return [
        () => (tree) => {
          inlineIcons(tree);
          markInterfaceParagraphs(tree);
        },
      ];
    },
  };
}
