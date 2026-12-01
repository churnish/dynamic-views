// Task items for Dynamic Views Help: a Quartz transformer plugin of our own that removes the space Quartz's Markdown parser leaves between a task's checkbox and its text, so the text starts right after the checkbox's margin, as on Obsidian Help. Hand-written ESM, since Quartz links a local plugin without ever building it.
import { visit } from 'unist-util-visit';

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

export default function TaskItems() {
  return {
    name: 'TaskItems',
    htmlPlugins() {
      return [() => (tree) => trimTaskText(tree)];
    },
  };
}
