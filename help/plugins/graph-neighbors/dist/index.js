// Graph neighbors for Dynamic Views Help: a Quartz component plugin of our own that, on a page the local graph would draw as a lone dot, renders a hidden .help-graph-isolated marker in the right sidebar, by which help/custom.css hides the graph. Decided at build time from the same link data the graph draws from, so the graph never flashes in before hiding, and a link to a missing page, which the graph leaves out, doesn't count. Hand-written ESM, since Quartz links a local plugin without ever building it.
import { jsx } from 'preact/jsx-runtime';

// Quartz's own simplifySlug (@quartz-community/utils/path), copied: the form the graph compares page slugs and links in. It can't be imported: Quartz links a peer dependency under @quartz-community/ only to a sibling plugin in .quartz/plugins/, never to the npm package, so the import fails to resolve.
const simplifySlug = (slug) => {
  let simple =
    slug === 'index' || slug.endsWith('/index')
      ? slug.slice(0, -'index'.length)
      : slug;
  if (simple.startsWith('/')) simple = simple.slice(1);
  return simple.length === 0 ? '/' : simple;
};

const linkTargets = (file) => (file.links ?? []).map(simplifySlug);

// The local graph at its default depth of 1, with tags hidden (localGraph.showTags in quartz.config.yaml): the page's neighbors are the pages it links to and the pages linking to it
function hasGraphNeighbors(fileData, allFiles) {
  const slug = simplifySlug(fileData.slug);
  const pages = new Set(allFiles.map((file) => simplifySlug(file.slug)));
  if (
    linkTargets(fileData).some((target) => target !== slug && pages.has(target))
  )
    return true;
  return allFiles.some(
    (file) =>
      simplifySlug(file.slug) !== slug && linkTargets(file).includes(slug)
  );
}

const GraphNeighbors = ({ fileData, allFiles }) =>
  hasGraphNeighbors(fileData, allFiles)
    ? null
    : jsx('span', { class: 'help-graph-isolated', hidden: true });

const GraphNeighbors_default = () => GraphNeighbors;

export { GraphNeighbors_default as GraphNeighbors };
