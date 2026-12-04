// Task items for Dynamic Views Help: a Quartz transformer plugin of our own that removes the space Quartz's Markdown parser leaves between a task's checkbox and its text, so the text starts right after the checkbox's margin, as on Obsidian Help. It also marks a checked task's item with help-task-checked, at build time and as the reader checks or clears its box, which custom.css draws the item by. Hand-written ESM, since Quartz links a local plugin without ever building it.
// Quartz's own esbuild, linked into node_modules/ through peerDependencies: Quartz ships an inline script as written, so it is minified here, as Quartz's own scripts are
import { transformSync } from 'esbuild';
import { visit } from 'unist-util-visit';

const CHECKED_CLASS = 'help-task-checked';

const isTaskItem = (node) =>
  node.tagName === 'li' && (node.properties?.className ?? []).includes('task-list-item');
const isElement = (node, tagName) => node.type === 'element' && node.tagName === tagName;

function trimTaskText(tree) {
  visit(tree, 'element', (node) => {
    if (!isTaskItem(node)) return;
    // The checkbox sits in the item itself in a tight list, and in the item's first paragraph in a loose one (items apart by blank lines)
    const holder = node.children.some((child) => isElement(child, 'input'))
      ? node
      : node.children.find((child) => isElement(child, 'p'));
    const box = holder?.children.findIndex((child) => isElement(child, 'input')) ?? -1;
    const text = holder?.children[box + 1];
    if (box >= 0 && text?.type === 'text') text.value = text.value.replace(/^\s+/, '');
  });
}

// Marked as built, so the page's first frame draws each item as the browser script then keeps it: checked when a checkbox in the item, or in its first paragraph, is
function markCheckedTasks(tree) {
  visit(tree, 'element', (node) => {
    if (!isTaskItem(node)) return;
    const paragraph = node.children.find((child) => isElement(child, 'p'));
    const boxes = [...node.children, ...(paragraph?.children ?? [])].filter(
      (child) => isElement(child, 'input') && child.properties?.type === 'checkbox'
    );
    if (boxes.some((box) => box.properties.checked))
      node.properties.className = [...node.properties.className, CHECKED_CLASS];
  });
}

// Runs in the browser, so it uses nothing from this module.
function trackTaskChecks() {
  const CHECKED_CLASS = 'help-task-checked';
  const BOXES = ':scope > input[type="checkbox"], :scope > p:first-of-type > input[type="checkbox"]';
  const mark = (item) =>
    item.classList.toggle(
      CHECKED_CLASS,
      [...item.querySelectorAll(BOXES)].some((box) => box.checked)
    );
  // Quartz's own script checks again, without a change event, the boxes the reader checked on an earlier visit, in a nav listener that may run after this one; a microtask runs once every listener has, before the page is drawn
  const markAll = () =>
    queueMicrotask(() => {
      for (const item of document.querySelectorAll('li.task-list-item')) mark(item);
    });
  document.addEventListener('nav', markAll);
  document.addEventListener('render', markAll);
  document.addEventListener('change', (event) => {
    const item = event.target.parentElement?.closest('li.task-list-item');
    if (item) mark(item);
  });
}

const checkScript = transformSync(`(${trackTaskChecks.toString()})()`, { minify: true }).code;

export default function TaskItems() {
  return {
    name: 'TaskItems',
    htmlPlugins() {
      return [
        () => (tree) => {
          trimTaskText(tree);
          markCheckedTasks(tree);
        },
      ];
    },
    externalResources() {
      return { js: [{ script: checkScript, loadTime: 'afterDOMReady', contentType: 'inline' }] };
    },
  };
}
