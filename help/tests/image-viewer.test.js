import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { createWindow, exposeInner, importPlugin } from './support.js';

const { ImageViewer, setUpImageViewer } = await importPlugin('image-viewer');
const SCRIPT = ImageViewer().afterDOMLoaded;
const HELPERS = exposeInner(setUpImageViewer, [
  'readOneFingerIntent',
  'swipeOutcome',
  'dismissCommits',
  'wheelZoomChange',
  'createTapPairDetector',
  'createFingerTracker',
]);

// Three pictures in the page text, one inside a link, and one outside the page text
const PAGE = `
  <article>
    <p><img id="first" src="/pictures/first.png" alt="First picture"></p>
    <p><img id="second" src="/pictures/second.png" alt="Second" title="Second title"></p>
    <p><a href="/elsewhere"><img id="linked" src="/pictures/linked.png"></a></p>
    <p><img id="third" src="/pictures/my%20third.png"></p>
  </article>
  <img id="outside" src="/pictures/outside.png">`;

// The picture area and the picture in it, as a browser would measure them; with the area at the window's corner, a point's offset from its center is the point less (500, 400)
const AREA = { width: 1000, height: 800 };
const PICTURE = { width: 500, height: 400 };

// WheelEvent.DOM_DELTA_LINE and DOM_DELTA_PAGE
const LINE = 1;
const PAGE_DELTA = 2;

const near = (actual, expected, tolerance = 1e-9) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} is not within ${tolerance} of ${expected}`
  );

// The window's clock and animation frames, held so a test decides when time passes: Date.now and performance.now read the held time, and a queued frame runs only when the test advances to one, with that time as its timestamp. It starts well past 0, where a real page's clock always is.
function holdTime(window) {
  let now = 10000;
  let nextId = 1;
  const frames = new Map();
  window.Date.now = () => now;
  window.performance.now = () => now;
  window.requestAnimationFrame = (callback) => {
    frames.set(nextId, callback);
    return nextId++;
  };
  window.cancelAnimationFrame = (id) => frames.delete(id);
  // One rendering update ms after the last: the frames queued before it run, and those they queue wait for the next
  const frame = (ms = 16) => {
    now += ms;
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id);
      if (!callback) continue;
      frames.delete(id);
      callback(now);
    }
  };
  return {
    get now() {
      return now;
    },
    frame,
    // Lets ms pass with no frame
    wait(ms) {
      now += ms;
    },
    waitUntil(time) {
      now = time;
    },
    // Frames every 16ms until none is queued, so every running animation lands
    settle() {
      for (let count = 0; frames.size > 0 && count < 1000; count++) frame();
    },
  };
}

// jsdom loads, lays out and animates nothing. Every picture counts as loaded; the viewer's picture area and picture get their sizes; pictures on the page stay unmeasured, so the viewer opens and closes at once, without growing out of or shrinking into them; a swipe's slide gets an animation that never ends.
function layOut(window) {
  const { Element, HTMLElement, HTMLImageElement } = window;
  Object.defineProperty(HTMLImageElement.prototype, 'complete', {
    configurable: true,
    get: () => true,
  });
  Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
    configurable: true,
    get: () => PICTURE.width,
  });
  const sizeOf = (element) => {
    if (element.classList.contains('help-image-viewer-image')) return PICTURE;
    if (element.closest('.help-image-viewer')) return AREA;
    return { width: 0, height: 0 };
  };
  for (const [name, axis] of [
    ['offsetWidth', 'width'],
    ['offsetHeight', 'height'],
    ['clientWidth', 'width'],
    ['clientHeight', 'height'],
  ]) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get() {
        return sizeOf(this)[axis];
      },
    });
  }
  const measure = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    if (!this.classList.contains('help-image-viewer-media'))
      return measure.call(this);
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: AREA.width,
      bottom: AREA.height,
      ...AREA,
    };
  };
  Element.prototype.animate = () => ({
    cancel() {},
    finish() {},
    onfinish: null,
  });
}

// A page running the shipped script, its navigator reporting platform
function openPage({ platform = 'Win32' } = {}) {
  const window = createWindow(PAGE);
  Object.defineProperty(window.navigator, 'platform', {
    configurable: true,
    value: platform,
  });
  const time = holdTime(window);
  layOut(window);
  window.eval(SCRIPT);
  return { window, time };
}

function click(window, element, init = {}) {
  return element.dispatchEvent(
    new window.MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
      ...init,
    })
  );
}

const viewerOf = (window) => {
  const root = window.document.querySelector('.help-image-viewer');
  if (!root) return null;
  const part = (name) => root.querySelector(`.help-image-viewer-${name}`);
  return {
    root,
    media: part('media'),
    image: part('image'),
    title: part('title'),
    titlebar: part('titlebar'),
    backdrop: part('backdrop'),
    close: part('close'),
  };
};

// Selects a page picture and runs the frame the open waits for, after which the viewer is open at rest and takes gestures
function openOn(page, id = 'first') {
  click(page.window, page.window.document.getElementById(id));
  page.time.frame();
  return viewerOf(page.window);
}

function press(viewer, key, init = {}) {
  const { KeyboardEvent } = viewer.root.ownerDocument.defaultView;
  return viewer.root.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    })
  );
}

function wheel(viewer, init) {
  const { WheelEvent } = viewer.root.ownerDocument.defaultView;
  return viewer.image.dispatchEvent(
    new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX: AREA.width / 2,
      clientY: AREA.height / 2,
      ...init,
    })
  );
}

function doubleClick(viewer, clientX, clientY, target = viewer.image) {
  const { MouseEvent } = viewer.root.ownerDocument.defaultView;
  target.dispatchEvent(
    new MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
    })
  );
}

// A touch event on the picture, each finger an [identifier, clientX, clientY]: touches are the fingers down after it, changed the ones it reports. jsdom has no Touch, and the viewer reads only these fields and the event's time.
function touch(page, type, touches, changed = touches) {
  const { window, time } = page;
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  const fingers = (list) =>
    list.map(([identifier, clientX, clientY]) => ({
      identifier,
      clientX,
      clientY,
    }));
  Object.defineProperties(event, {
    touches: { value: fingers(touches) },
    changedTouches: { value: fingers(changed) },
    timeStamp: { value: time.now },
  });
  viewerOf(window).image.dispatchEvent(event);
}

const FINGER = 1;
const fingerDown = (page, x, y) => touch(page, 'touchstart', [[FINGER, x, y]]);
const fingerMove = (page, x, y) => touch(page, 'touchmove', [[FINGER, x, y]]);
const fingerUp = (page, x, y) => touch(page, 'touchend', [], [[FINGER, x, y]]);

// A tap: one finger down and up again where it landed
function tap(page, x, y) {
  fingerDown(page, x, y);
  page.time.wait(50);
  fingerUp(page, x, y);
}

// The picture's pose, read from the transform the viewer writes on it; a picture the viewer has never moved has none and sits at rest
function poseOf(viewer) {
  const { transform } = viewer.image.style;
  if (transform === '') return { x: 0, y: 0, zoom: 1 };
  const [x, y, zoom] = transform
    .match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g)
    .map(Number);
  return { x, y, zoom };
}

function assertPose(viewer, expected) {
  const pose = poseOf(viewer);
  near(pose.x, expected.x);
  near(pose.y, expected.y);
  near(pose.zoom, expected.zoom);
}

const isOpen = (window) =>
  viewerOf(window) !== null &&
  window.document.documentElement.classList.contains('help-image-viewer-open');

const isClosed = (window) =>
  viewerOf(window) === null &&
  !window.document.documentElement.classList.contains('help-image-viewer-open');

describe('image-viewer gesture rules', () => {
  let helpers;
  before(() => {
    helpers = createWindow().eval(HELPERS);
  });

  const intent = (dx, dy, zoomed = {}) =>
    helpers.readOneFingerIntent({
      dx,
      dy,
      zoom: 1,
      panX: 0,
      reachX: 0,
      ...zoomed,
    });

  test('a drag swipes once it travels over 20px across, at over 2.5 times its travel down', () => {
    assert.equal(intent(20, 0), 'undecided');
    assert.equal(intent(20.1, 0), 'swipe');
    assert.equal(intent(-20.1, 0), 'swipe');
    assert.equal(intent(30, 12), 'undecided');
    assert.equal(intent(30, 11.9), 'swipe');
    assert.equal(intent(-30, -11.9), 'swipe');
  });

  test('a drag dismisses once it travels over 20px down, at over 1.5 times its travel across', () => {
    assert.equal(intent(0, 20), 'undecided');
    assert.equal(intent(0, 20.1), 'dismiss');
    assert.equal(intent(14, 21), 'undecided');
    assert.equal(intent(13.9, 21), 'dismiss');
    assert.equal(intent(-13.9, 21), 'dismiss');
  });

  test('a drag up never dismisses', () => {
    assert.equal(intent(0, -30), 'undecided');
    assert.equal(intent(0, -300), 'undecided');
  });

  test('zoomed in, a drag across is held as a pan until the pan is within 10px of its edge, then swipes', () => {
    const zoomed = (panX) => ({ zoom: 2, panX, reachX: 100 });
    assert.equal(intent(30, 0, zoomed(89)), 'held');
    assert.equal(intent(30, 0, zoomed(90)), 'swipe');
    assert.equal(intent(-30, 0, zoomed(-89)), 'held');
    assert.equal(intent(-30, 0, zoomed(-90)), 'swipe');
    assert.equal(intent(-30, 0, zoomed(90)), 'held');
  });

  test('zoomed in, a drag down never dismisses', () => {
    assert.equal(
      intent(0, 300, { zoom: 2, panX: 0, reachX: 100 }),
      'undecided'
    );
  });

  const swipe = (dx, velocity, zoom = 1) =>
    helpers.swipeOutcome({ dx, velocity, zoom, width: 1000 });

  test('a released swipe steps once it covers over a third of the width, left to the next picture and right to the previous', () => {
    assert.equal(swipe(-330, 0), 0);
    assert.equal(swipe(-331, 0), 1);
    assert.equal(swipe(331, 0), -1);
    assert.equal(swipe(-300, 0.4), 0);
  });

  test('a released swipe faster than 0.4px/ms steps whatever its length, the way it was flung', () => {
    assert.equal(swipe(-10, -0.41), 1);
    assert.equal(swipe(10, 0.41), -1);
    assert.equal(swipe(-340, 0.5), -1);
  });

  test('zoomed in, a fling steps only once it covers over a tenth of the width', () => {
    assert.equal(swipe(-100, -0.5, 2), 0);
    assert.equal(swipe(-101, -0.5, 2), 1);
  });

  const dismiss = (distance, downwardVelocity) =>
    helpers.dismissCommits({ distance, downwardVelocity, height: 800 });

  test('a released drag-down closes past a third of the height, or faster than 0.4px/ms down', () => {
    assert.equal(dismiss(264, 0), false);
    assert.equal(dismiss(265, 0), true);
    assert.equal(dismiss(10, 0.4), false);
    assert.equal(dismiss(10, 0.41), true);
  });

  test('a drag-down flicked back up does not close', () => {
    assert.equal(dismiss(10, -1), false);
  });

  test('the wheel zooms by -delta / 150, a line counting 40px and a page 800px', () => {
    assert.equal(helpers.wheelZoomChange(-15, 0, false), 0.1);
    assert.equal(helpers.wheelZoomChange(15, 0, false), -0.1);
    assert.equal(helpers.wheelZoomChange(-3, LINE, false), 120 / 150);
    assert.equal(helpers.wheelZoomChange(-1, PAGE_DELTA, false), 800 / 150);
  });

  test('on macOS, a fractional delta zooms twice as far, judged before a line or page is counted', () => {
    assert.equal(helpers.wheelZoomChange(-7.5, 0, true), 0.1);
    assert.equal(helpers.wheelZoomChange(-7.5, 0, false), 0.05);
    assert.equal(helpers.wheelZoomChange(-15, 0, true), 0.1);
    assert.equal(helpers.wheelZoomChange(-3, LINE, true), 120 / 150);
    assert.equal(helpers.wheelZoomChange(-0.5, LINE, true), (20 / 150) * 2);
  });

  test('two taps pair when released under 300ms and 40px apart', () => {
    const taps = helpers.createTapPairDetector();
    assert.equal(taps.release({ x: 0, y: 0, time: 1000, wobble: 0 }), false);
    assert.equal(taps.release({ x: 5, y: 5, time: 1299, wobble: 0 }), true);
    taps.release({ x: 0, y: 0, time: 2000, wobble: 0 });
    assert.equal(taps.release({ x: 0, y: 0, time: 2300, wobble: 0 }), false);
    taps.release({ x: 0, y: 0, time: 3000, wobble: 0 });
    assert.equal(taps.release({ x: 40, y: 0, time: 3100, wobble: 0 }), false);
    taps.release({ x: 0, y: 0, time: 4000, wobble: 0 });
    assert.equal(taps.release({ x: 39.9, y: 0, time: 4100, wobble: 0 }), true);
  });

  test('a tap that moved 10px is no tap: it neither pairs nor takes the place of the tap before it', () => {
    const taps = helpers.createTapPairDetector();
    taps.release({ x: 0, y: 0, time: 1000, wobble: 0 });
    assert.equal(taps.release({ x: 0, y: 0, time: 1100, wobble: 10 }), false);
    assert.equal(taps.release({ x: 0, y: 0, time: 1200, wobble: 9.9 }), true);
  });

  test('a third tap starts a fresh pair rather than pairing with the second', () => {
    const taps = helpers.createTapPairDetector();
    taps.release({ x: 0, y: 0, time: 1000, wobble: 0 });
    assert.equal(taps.release({ x: 0, y: 0, time: 1100, wobble: 0 }), true);
    assert.equal(taps.release({ x: 0, y: 0, time: 1200, wobble: 0 }), false);
    assert.equal(taps.release({ x: 0, y: 0, time: 1300, wobble: 0 }), true);
  });

  test('a forgotten tap pairs with nothing', () => {
    const taps = helpers.createTapPairDetector();
    taps.release({ x: 0, y: 0, time: 1000, wobble: 0 });
    taps.forget();
    assert.equal(taps.release({ x: 0, y: 0, time: 1100, wobble: 0 }), false);
  });

  test('two fingers are told apart by identifier, whatever order the touch list gives them in', () => {
    const fingers = helpers.createFingerTracker();
    const first = { identifier: 1, clientX: 0, clientY: 0 };
    const second = { identifier: 2, clientX: 10, clientY: 0 };
    let tracked = fingers.update([first, second]);
    assert.equal(tracked.primary, first);
    assert.equal(tracked.secondary, second);
    assert.equal(tracked.primaryPrevious, null);
    assert.equal(tracked.secondaryPrevious, null);
    const firstMoved = { ...first, clientX: 2 };
    const secondMoved = { ...second, clientX: 12 };
    tracked = fingers.update([secondMoved, firstMoved]);
    assert.equal(tracked.primary, firstMoved);
    assert.equal(tracked.primaryPrevious, first);
    assert.equal(tracked.secondary, secondMoved);
    assert.equal(tracked.secondaryPrevious, second);
  });

  test('when the first finger lifts, the second becomes the first, carrying on from where it was', () => {
    const fingers = helpers.createFingerTracker();
    const first = { identifier: 1, clientX: 0, clientY: 0 };
    const second = { identifier: 2, clientX: 10, clientY: 0 };
    fingers.update([first, second]);
    const secondMoved = { ...second, clientX: 12 };
    let tracked = fingers.update([secondMoved]);
    assert.equal(tracked.primary, secondMoved);
    assert.equal(tracked.primaryPrevious, second);
    assert.equal(tracked.secondary, null);
    assert.equal(tracked.secondaryPrevious, null);
    const third = { identifier: 3, clientX: 50, clientY: 0 };
    tracked = fingers.update([third, secondMoved]);
    assert.equal(tracked.primary, secondMoved);
    assert.equal(tracked.primaryPrevious, secondMoved);
    assert.equal(tracked.secondary, third);
    assert.equal(tracked.secondaryPrevious, null);
  });
});

describe('image-viewer opening and closing', () => {
  test('selecting a picture in the page text opens it full screen, with focus', () => {
    const page = openPage();
    click(page.window, page.window.document.getElementById('first'));
    const viewer = viewerOf(page.window);
    assert.ok(isOpen(page.window));
    assert.equal(viewer.root.parentElement, page.window.document.body);
    assert.equal(viewer.root.getAttribute('role'), 'dialog');
    assert.equal(viewer.root.getAttribute('aria-modal'), 'true');
    assert.equal(viewer.root.getAttribute('aria-labelledby'), viewer.title.id);
    assert.equal(viewer.image.src, 'https://help.test/pictures/first.png');
    assert.equal(viewer.image.alt, 'First picture');
    assert.equal(page.window.document.activeElement, viewer.root);
    assert.equal(viewer.close.getAttribute('aria-label'), 'Close');
    assert.equal(viewer.close.tabIndex, -1);
  });

  test('the backdrop and title bar show from the first frame after opening', () => {
    const page = openPage();
    click(page.window, page.window.document.getElementById('first'));
    const viewer = viewerOf(page.window);
    assert.ok(viewer.backdrop.classList.contains('help-image-viewer-hidden'));
    assert.ok(viewer.titlebar.classList.contains('help-image-viewer-hidden'));
    page.time.frame();
    assert.ok(!viewer.backdrop.classList.contains('help-image-viewer-hidden'));
    assert.ok(!viewer.titlebar.classList.contains('help-image-viewer-hidden'));
  });

  test("the title shows the picture's title, else its alt text, else its file name", () => {
    const page = openPage();
    assert.equal(openOn(page, 'first').title.textContent, 'First picture');
    assert.equal(openOn(page, 'second').title.textContent, 'Second title');
    assert.equal(openOn(page, 'third').title.textContent, 'my third.png');
  });

  test('opening another picture replaces the open viewer', () => {
    const page = openPage();
    openOn(page, 'first');
    openOn(page, 'second');
    assert.equal(
      page.window.document.querySelectorAll('.help-image-viewer').length,
      1
    );
  });

  test('a picture outside the page text or inside a link, a click with another button, and a click already handled open nothing', () => {
    const page = openPage();
    const { document } = page.window;
    // Stands in for Quartz's router, which takes a link's click once the page's own listeners have run; jsdom would otherwise try to follow the link
    page.window.addEventListener('click', (event) => event.preventDefault());
    click(page.window, document.getElementById('outside'));
    click(page.window, document.getElementById('linked'));
    click(page.window, document.getElementById('first'), { button: 1 });
    const handled = document.getElementById('second');
    handled.addEventListener('click', (event) => event.preventDefault());
    click(page.window, handled);
    assert.ok(isClosed(page.window));
  });

  test('Escape closes the viewer and lets the page scroll again', () => {
    const page = openPage();
    const viewer = openOn(page);
    assert.equal(press(viewer, 'Escape'), false);
    assert.ok(isClosed(page.window));
  });

  test('Escape with a modifier is left to the browser', () => {
    const page = openPage();
    const viewer = openOn(page);
    assert.equal(press(viewer, 'Escape', { ctrlKey: true }), true);
    assert.ok(isOpen(page.window));
  });

  test('Escape closes even before the open has finished', () => {
    const page = openPage();
    click(page.window, page.window.document.getElementById('first'));
    press(viewerOf(page.window), 'Escape');
    assert.ok(isClosed(page.window));
  });

  test('Space closes on release, and only when pressed after opening', () => {
    const page = openPage();
    const viewer = openOn(page);
    const { KeyboardEvent } = page.window;
    const release = () =>
      viewer.root.dispatchEvent(
        new KeyboardEvent('keyup', { key: ' ', bubbles: true })
      );
    press(viewer, ' ', { repeat: true });
    release();
    assert.ok(isOpen(page.window));
    press(viewer, ' ');
    assert.ok(isOpen(page.window));
    release();
    assert.ok(isClosed(page.window));
  });

  test('the close button closes', () => {
    const page = openPage();
    const viewer = openOn(page);
    click(page.window, viewer.close);
    assert.ok(isClosed(page.window));
  });

  test('a click beside the picture closes, and a click on it does not', () => {
    const page = openPage();
    const viewer = openOn(page);
    click(page.window, viewer.image);
    assert.ok(isOpen(page.window));
    click(page.window, viewer.media);
    assert.ok(isClosed(page.window));
  });

  test('leaving the page closes the viewer at once', () => {
    const page = openPage();
    openOn(page);
    page.window.document.dispatchEvent(new page.window.CustomEvent('prenav'));
    assert.ok(isClosed(page.window));
  });
});

describe('image-viewer keys', () => {
  test('= zooms in a step at a time up to 10x, and - back out to 1x', () => {
    const page = openPage();
    const viewer = openOn(page);
    const steps = (key, count) =>
      Array.from({ length: count }, () => {
        press(viewer, key);
        page.time.frame();
        return poseOf(viewer).zoom;
      });
    assert.deepEqual(
      steps('=', 13),
      [1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 4, 4.8, 5.8, 7, 8.4, 10, 10]
    );
    assert.deepEqual(
      steps('-', 13),
      [8.3, 6.9, 5.7, 4.7, 3.9, 3.2, 2.6, 2.1, 1.7, 1.4, 1.1, 1, 1]
    );
  });

  test('the viewer is marked zoomed while past 1x', () => {
    const page = openPage();
    const viewer = openOn(page);
    press(viewer, '=');
    page.time.frame();
    assert.ok(viewer.root.classList.contains('is-zoomed'));
    press(viewer, '-');
    page.time.frame();
    assert.ok(!viewer.root.classList.contains('is-zoomed'));
  });

  test('= and - zoom with Ctrl or Cmd too, keeping the page from zooming, and are left to the browser with Alt', () => {
    const page = openPage();
    const viewer = openOn(page);
    assert.equal(press(viewer, '='), false);
    assert.equal(press(viewer, '=', { ctrlKey: true }), false);
    assert.equal(press(viewer, '=', { metaKey: true }), false);
    page.time.frame();
    assert.equal(poseOf(viewer).zoom, 1.8);
    assert.equal(press(viewer, '-', { altKey: true }), true);
    page.time.frame();
    assert.equal(poseOf(viewer).zoom, 1.8);
  });

  test('the arrow keys step through the page text pictures, wrapping at both ends, each starting at 1x', () => {
    const page = openPage();
    const viewer = openOn(page);
    press(viewer, '=');
    page.time.frame();
    const titles = ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft'].map(
      (key) => {
        press(viewer, key);
        return viewer.title.textContent;
      }
    );
    assert.deepEqual(titles, [
      'Second title',
      'my third.png',
      'First picture',
      'my third.png',
    ]);
    assert.equal(viewer.image.src, 'https://help.test/pictures/my%20third.png');
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });
});

describe('image-viewer wheel', () => {
  test('Ctrl or Cmd with the wheel zooms by -delta / 150 and keeps the page from zooming', () => {
    const page = openPage();
    const viewer = openOn(page);
    assert.equal(wheel(viewer, { ctrlKey: true, deltaY: -15 }), false);
    page.time.frame();
    near(poseOf(viewer).zoom, 1.1);
    wheel(viewer, { metaKey: true, deltaY: -3, deltaMode: LINE });
    page.time.frame();
    near(poseOf(viewer).zoom, 1.1 + 120 / 150);
    wheel(viewer, { ctrlKey: true, deltaY: 15 });
    page.time.frame();
    near(poseOf(viewer).zoom, 1 + 120 / 150);
  });

  test('a page of wheel delta counts 800px', () => {
    const page = openPage();
    const viewer = openOn(page);
    wheel(viewer, { ctrlKey: true, deltaY: -1, deltaMode: PAGE_DELTA });
    page.time.frame();
    near(poseOf(viewer).zoom, 1 + 800 / 150);
  });

  test('the wheel zoom keeps the point under the pointer in place', () => {
    const page = openPage();
    const viewer = openOn(page);
    wheel(viewer, { ctrlKey: true, deltaY: -300, clientX: 550, clientY: 425 });
    page.time.frame();
    assertPose(viewer, { x: -100, y: -50, zoom: 3 });
  });

  test('the wheel zoom stops at 10x and 1x, back at 1x centered', () => {
    const page = openPage();
    const viewer = openOn(page);
    wheel(viewer, { ctrlKey: true, deltaY: -3000, clientX: 550, clientY: 425 });
    page.time.frame();
    near(poseOf(viewer).zoom, 10);
    wheel(viewer, { ctrlKey: true, deltaY: 3000, clientX: 900, clientY: 700 });
    page.time.frame();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('on macOS, a fractional wheel delta zooms twice as far', () => {
    const mac = openPage({ platform: 'MacIntel' });
    const macViewer = openOn(mac);
    wheel(macViewer, { ctrlKey: true, deltaY: -7.5 });
    mac.time.frame();
    near(poseOf(macViewer).zoom, 1.1);
    wheel(macViewer, { ctrlKey: true, deltaY: -15 });
    mac.time.frame();
    near(poseOf(macViewer).zoom, 1.2);

    const other = openPage({ platform: 'Win32' });
    const otherViewer = openOn(other);
    wheel(otherViewer, { ctrlKey: true, deltaY: -7.5 });
    other.time.frame();
    near(poseOf(otherViewer).zoom, 1.05);
  });

  test('a plain wheel at 1x is left to the page', () => {
    const page = openPage();
    const viewer = openOn(page);
    assert.equal(wheel(viewer, { deltaY: 40 }), true);
    page.time.frame();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('a plain wheel pans a zoomed picture 1.5px per px of delta', () => {
    const page = openPage();
    const viewer = openOn(page);
    wheel(viewer, { ctrlKey: true, deltaY: -300 });
    page.time.frame();
    assert.equal(wheel(viewer, { deltaX: 20, deltaY: 40 }), false);
    page.time.frame();
    assertPose(viewer, { x: -30, y: -60, zoom: 3 });
  });
});

describe('image-viewer double-click', () => {
  // Past the open's own guard against a double-click
  function openForDoubleClick(page) {
    const openedAt = page.time.now;
    const viewer = openOn(page);
    page.time.waitUntil(openedAt + 300);
    return viewer;
  }

  test('a double-click zooms to 2.5x over 250ms, bringing the point clicked to the center', () => {
    const page = openPage();
    const viewer = openForDoubleClick(page);
    doubleClick(viewer, 540, 420);
    page.time.frame();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
    page.time.frame(125);
    const halfway = poseOf(viewer).zoom;
    assert.ok(
      halfway > 1 && halfway < 2.5,
      `${halfway} is not between 1 and 2.5`
    );
    page.time.frame(125);
    assertPose(viewer, { x: -100, y: -50, zoom: 2.5 });
  });

  test('a second double-click goes back to 1x, centered', () => {
    const page = openPage();
    const viewer = openForDoubleClick(page);
    doubleClick(viewer, 540, 420);
    page.time.settle();
    doubleClick(viewer, 600, 600);
    page.time.settle();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('a double-click within 300ms of opening does nothing', () => {
    const page = openPage();
    const openedAt = page.time.now;
    const viewer = openOn(page);
    page.time.waitUntil(openedAt + 299);
    doubleClick(viewer, 540, 420);
    page.time.settle();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('a double-click beside the picture does nothing', () => {
    const page = openPage();
    const viewer = openForDoubleClick(page);
    doubleClick(viewer, 540, 420, viewer.media);
    page.time.settle();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('a double-click under 400ms after a finger lifts is left to the touch that made it', () => {
    const page = openPage();
    const viewer = openForDoubleClick(page);
    tap(page, 540, 420);
    const liftedAt = page.time.now;
    page.time.waitUntil(liftedAt + 399);
    doubleClick(viewer, 540, 420);
    page.time.settle();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
    page.time.waitUntil(liftedAt + 400);
    doubleClick(viewer, 540, 420);
    page.time.settle();
    assertPose(viewer, { x: -100, y: -50, zoom: 2.5 });
  });
});

describe('image-viewer touch', () => {
  test('a double-tap zooms to 2.5x, bringing the point tapped to the center, and another goes back to 1x', () => {
    const page = openPage();
    const viewer = openOn(page);
    tap(page, 540, 420);
    page.time.wait(100);
    tap(page, 540, 420);
    page.time.settle();
    assertPose(viewer, { x: -100, y: -50, zoom: 2.5 });
    page.time.wait(1000);
    tap(page, 600, 600);
    page.time.wait(100);
    tap(page, 600, 600);
    page.time.settle();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('taps 300ms apart do not zoom', () => {
    const page = openPage();
    const viewer = openOn(page);
    tap(page, 540, 420);
    page.time.wait(250);
    tap(page, 540, 420);
    page.time.settle();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('a drag 20px across moves nothing, and past that the picture follows the finger from where it landed', () => {
    const page = openPage();
    const viewer = openOn(page);
    fingerDown(page, 500, 400);
    page.time.wait(16);
    fingerMove(page, 480, 400);
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
    page.time.wait(16);
    fingerMove(page, 479, 400);
    assertPose(viewer, { x: -21, y: 0, zoom: 1 });
  });

  // A slow one-finger drag from the picture area's center to (toX, toY): a 21px step along its main axis that decides what it is, the rest of the way, then held still until it is released slower than a fling
  function slowDrag(page, toX, toY) {
    const across = Math.abs(toX - 500) >= Math.abs(toY - 400);
    const armX = across ? 500 + Math.sign(toX - 500) * 21 : 500;
    const armY = across ? 400 : 400 + Math.sign(toY - 400) * 21;
    fingerDown(page, 500, 400);
    page.time.wait(16);
    fingerMove(page, armX, armY);
    page.time.wait(500);
    fingerMove(page, toX, toY);
    page.time.wait(500);
    fingerMove(page, toX, toY);
    page.time.wait(500);
    fingerMove(page, toX, toY);
    fingerUp(page, toX, toY);
  }

  test('a swipe left released past a third of the width slides on to the next picture', () => {
    const page = openPage();
    const viewer = openOn(page);
    slowDrag(page, 160, 400);
    assert.equal(viewer.title.textContent, 'Second title');
    assert.equal(viewer.image.src, 'https://help.test/pictures/second.png');
    const outgoing = viewer.root.querySelector('.help-image-viewer-slide img');
    assert.equal(outgoing.src, 'https://help.test/pictures/first.png');
    page.time.settle();
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
    assert.equal(viewer.image.style.opacity, '');
  });

  test('a swipe right released past a third of the width goes to the previous picture, wrapping to the last', () => {
    const page = openPage();
    const viewer = openOn(page);
    slowDrag(page, 840, 400);
    assert.equal(viewer.title.textContent, 'my third.png');
  });

  test('a short swipe released slowly springs back over 200ms', () => {
    const page = openPage();
    const viewer = openOn(page);
    slowDrag(page, 200, 400);
    assert.equal(viewer.title.textContent, 'First picture');
    page.time.frame();
    assertPose(viewer, { x: -300, y: 0, zoom: 1 });
    page.time.frame(200);
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
  });

  test('a short swipe flung fast steps to the next picture', () => {
    const page = openPage();
    const viewer = openOn(page);
    fingerDown(page, 500, 400);
    page.time.wait(16);
    fingerMove(page, 479, 400);
    page.time.wait(16);
    fingerMove(page, 440, 400);
    fingerUp(page, 440, 400);
    assert.equal(viewer.title.textContent, 'Second title');
  });

  test('a drag down fades the backdrop and close button with the finger, and released past a third of the height closes', () => {
    const page = openPage();
    const viewer = openOn(page);
    fingerDown(page, 500, 400);
    page.time.wait(16);
    fingerMove(page, 500, 421);
    assert.ok(viewer.root.classList.contains('is-dismissing'));
    page.time.wait(500);
    fingerMove(page, 500, 700);
    assertPose(viewer, { x: 0, y: 300, zoom: 1 });
    near(Number(viewer.backdrop.style.opacity), 1 - 300 / 480);
    near(Number(viewer.close.style.opacity), 1 - 300 / 480);
    page.time.wait(500);
    fingerMove(page, 500, 700);
    fingerUp(page, 500, 700);
    assert.ok(isOpen(page.window));
    page.time.settle();
    assert.ok(isClosed(page.window));
  });

  test('a short drag down released slowly springs back, restoring the backdrop and close button', () => {
    const page = openPage();
    const viewer = openOn(page);
    slowDrag(page, 500, 500);
    assert.ok(!viewer.root.classList.contains('is-dismissing'));
    page.time.settle();
    assert.ok(isOpen(page.window));
    assertPose(viewer, { x: 0, y: 0, zoom: 1 });
    assert.equal(viewer.backdrop.style.opacity, '');
    assert.equal(viewer.close.style.opacity, '');
  });

  test('a short drag down flicked fast closes', () => {
    const page = openPage();
    openOn(page);
    fingerDown(page, 500, 400);
    page.time.wait(16);
    fingerMove(page, 500, 421);
    page.time.wait(16);
    fingerMove(page, 500, 450);
    fingerUp(page, 500, 450);
    page.time.settle();
    assert.ok(isClosed(page.window));
  });
});
