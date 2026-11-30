// Not found for Dynamic Views Help: a Quartz component plugin of our own giving the 404 page Obsidian Help's not-found message — a page drawing with "404" on it, "Not found" and "This page does not exist", centered in the text column. It renders on the 404 page only and nothing anywhere else; quartz.config.yaml gives the 404 page the default frame with sidebars, and help/custom.css hides Quartz's own 404 text and lays this out. Hand-written ESM, since Quartz links a local plugin without ever building it. The drawing is our own, not Help's art: Lucide's file icon (ISC license; notice in help/content/Attachments/icons/LICENSE.txt) scaled to Help's 103 by 132px drawing, with "404" set as text.
import { jsx, jsxs } from 'preact/jsx-runtime';

// Lucide's file icon fills x 4–20 and y 2–22 of its 24-unit box; scaled 6.1875 times it spans 99 by 123.75px, placed where Help's sheet sits in its 103 by 132px drawing (2px in from the sides, 2.5px from the top)
const SHEET_TRANSFORM = 'translate(2 2.5) scale(6.1875) translate(-4 -2)';

// Non-scaling strokes keep the outline at a fixed screen width however far the icon is scaled up
const sheetPath = (d) =>
  jsx('path', { d, 'vector-effect': 'non-scaling-stroke' });

const notFoundDrawing = () =>
  jsxs('svg', {
    class: 'help-not-found-drawing',
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 103 132',
    'aria-hidden': 'true',
    children: [
      jsxs('g', {
        class: 'help-not-found-sheet',
        transform: SHEET_TRANSFORM,
        children: [
          sheetPath(
            'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z'
          ),
          sheetPath('M14 2v5a1 1 0 0 0 1 1h5'),
        ],
      }),
      // Help's "404" is 31px tall digits spanning x 11–92.5 with the baseline 84.5px down; 44px system-font digits come out that tall
      jsx('text', {
        class: 'help-not-found-code',
        x: '51.5',
        y: '84.5',
        'text-anchor': 'middle',
        children: '404',
      }),
    ],
  });

const NotFoundMessage = ({ fileData }) =>
  fileData.slug === '404'
    ? jsxs('div', {
        class: 'help-not-found',
        children: [
          notFoundDrawing(),
          jsx('h1', { class: 'help-not-found-title', children: 'Not found' }),
          jsx('p', {
            class: 'help-not-found-description',
            children: 'This page does not exist',
          }),
        ],
      })
    : null;

const NotFoundMessage_default = () => NotFoundMessage;

export { NotFoundMessage_default as NotFoundMessage };
