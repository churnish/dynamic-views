import { describe, it, expect } from 'vitest';

import {
  keepWithin,
  limitZoom,
  nextKeyZoom,
  panReach,
  pinchPan,
  tapZoomTarget,
  wheelZoomChange,
  zoomAround,
} from '../../../src/core/viewer-gestures/zoom-math';

describe('limitZoom', () => {
  it.each([
    [0.5, 1],
    [1, 1],
    [2.5, 2.5],
    [10, 10],
    [12, 10],
  ])('clamps %d into 1x–10x as %d', (zoom, clamped) => {
    expect(limitZoom(zoom)).toBe(clamped);
  });
});

describe('wheelZoomChange', () => {
  it.each([
    ['a pixel delta, 150px a unit', -100, 0, false, 100 / 150],
    ['a line delta, 40px a line', -3, 1, false, 120 / 150],
    ['a page delta, 800px a page', -0.1, 2, false, 80 / 150],
    ['a positive delta, zooming out', 150, 0, false, -1],
    ['a fractional pixel delta on macOS, doubled', -100.5, 0, true, 201 / 150],
    ['a whole pixel delta on macOS, not doubled', -100, 0, true, 100 / 150],
    ['a fractional line delta on macOS, doubled', -2.5, 1, true, 200 / 150],
    ['a whole line delta on macOS, not doubled', -3, 1, true, 120 / 150],
    ['a fractional page delta on macOS, doubled', -0.1, 2, true, 160 / 150],
    ['a fractional pixel delta elsewhere', -100.5, 0, false, 100.5 / 150],
  ])('%s', (_label, deltaY, deltaMode, isMacOS, change) => {
    expect(wheelZoomChange(deltaY, deltaMode, isMacOS)).toBeCloseTo(change, 10);
  });
});

describe('zoomAround', () => {
  it('keeps the focus offset fixed on screen', () => {
    // A point 200px right of center at 1x sits at 400px at 2x unpanned, so the pan pulls it back by 200
    expect(zoomAround(0, 1, 2, 200)).toBe(-200);
  });

  it('scales an existing pan about the focus', () => {
    expect(zoomAround(-200, 2, 4, 200)).toBe(-600);
  });

  it('leaves the pan alone about the center', () => {
    expect(zoomAround(30, 1, 3, 0)).toBe(90);
  });
});

describe('tapZoomTarget', () => {
  it('brings the tapped image point to the center at 2.5x', () => {
    expect(tapZoomTarget(1, 0, 0, 200, 100)).toEqual({
      zoom: 2.5,
      panX: -500,
      panY: -250,
    });
  });

  it('scales a small offset the same way', () => {
    expect(tapZoomTarget(1, 0, 0, 1, 1)).toEqual({
      zoom: 2.5,
      panX: -2.5,
      panY: -2.5,
    });
  });

  it('returns a zoomed image to 1x unpanned', () => {
    expect(tapZoomTarget(1.2, 40, -30, 200, 100)).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
    });
  });
});

describe('nextKeyZoom', () => {
  it.each([
    [1, 1, 1.2],
    [1.2, 1, 1.5],
    [1.5, 1, 1.8],
    [1.8, 1, 2.2],
    [2.2, -1, 1.8],
    [9.5, 1, 10],
    [10, 1, 10],
    [1, -1, 1],
  ] as const)('steps %d by %d to %d', (zoom, direction, next) => {
    expect(nextKeyZoom(zoom, direction)).toBe(next);
  });

  it('walks the whole range in and back out', () => {
    const zoomsIn: number[] = [];
    for (let zoom = 1; zoomsIn.length < 12;) {
      zoom = nextKeyZoom(zoom, 1);
      zoomsIn.push(zoom);
    }
    const zoomsOut: number[] = [];
    for (let zoom = 10; zoomsOut.length < 12;) {
      zoom = nextKeyZoom(zoom, -1);
      zoomsOut.push(zoom);
    }

    expect(zoomsIn).toEqual([
      1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 4, 4.8, 5.8, 7, 8.4, 10,
    ]);
    expect(zoomsOut).toEqual([
      8.3, 6.9, 5.7, 4.7, 3.9, 3.2, 2.6, 2.1, 1.7, 1.4, 1.1, 1,
    ]);
  });
});

describe('panReach', () => {
  it('is half of what the zoomed content overhangs the box', () => {
    expect(panReach(1000, 2, 1000)).toBe(500);
  });

  it('is nothing while the content fits', () => {
    expect(panReach(200, 1.5, 400)).toBe(0);
  });
});

describe('keepWithin', () => {
  it.each([
    [120, 100, 100],
    [-120, 100, -100],
    [40, 100, 40],
    [40, 0, 0],
  ])('holds %d within ±%d as %d', (value, reach, kept) => {
    expect(keepWithin(value, reach)).toBe(kept);
  });
});

describe('pinchPan', () => {
  it('keeps the image point under the starting center under the moving center', () => {
    // Started 150px right of center at 1x, now centered 200px right of it at 2x: that image point would sit at 300px, so the pan is -100
    expect(pinchPan(150, 0, 1, 200, 2)).toBe(-100);
  });

  it('reads the anchor through the pan and zoom it started at', () => {
    // At 2x panned -100, a center 200px right of the box's sits over image point 150; at 3x with the center back at 200 that is -250
    expect(pinchPan(200, -100, 2, 200, 3)).toBe(-250);
  });
});
