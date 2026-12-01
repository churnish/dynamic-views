import {
  clampZoom,
  classifyHorizontalDrag,
  computeExitDurationMs,
  computeKeyZoom,
  decideSwipeCommit,
  getHorizontalEdges,
} from '../../src/core/viewer-navigation';

describe('classifyHorizontalDrag', () => {
  describe('at 1x', () => {
    it('arms a swipe past the travel threshold', () => {
      expect(classifyHorizontalDrag(21, 0, 1, 0, 0)).toBe('swipe');
    });

    it('arms nothing at exactly the travel threshold', () => {
      expect(classifyHorizontalDrag(20, 0, 1, 0, 0)).toBe('none');
    });

    it('arms a leftward swipe', () => {
      expect(classifyHorizontalDrag(-30, 0, 1, 0, 0)).toBe('swipe');
    });

    it('arms nothing short of 2.5x horizontal dominance', () => {
      expect(classifyHorizontalDrag(30, 13, 1, 0, 0)).toBe('none');
    });
  });

  describe('zoomed', () => {
    const scale = 2;
    const panLimitX = 100;

    it('arms a rightward swipe at the left edge', () => {
      expect(classifyHorizontalDrag(30, 0, scale, 95, panLimitX)).toBe('swipe');
    });

    it('blocks a leftward drag at the left edge', () => {
      expect(classifyHorizontalDrag(-30, 0, scale, 95, panLimitX)).toBe(
        'blocked'
      );
    });

    it('arms a leftward swipe at the right edge', () => {
      expect(classifyHorizontalDrag(-30, 0, scale, -95, panLimitX)).toBe(
        'swipe'
      );
    });

    it('blocks a rightward drag away from both edges', () => {
      expect(classifyHorizontalDrag(30, 0, scale, 0, panLimitX)).toBe(
        'blocked'
      );
    });

    it('blocks a leftward drag away from both edges', () => {
      expect(classifyHorizontalDrag(-30, 0, scale, 0, panLimitX)).toBe(
        'blocked'
      );
    });
  });
});

describe('decideSwipeCommit', () => {
  const width = 400;

  it('commits a flick however short', () => {
    expect(decideSwipeCommit(-20, -0.5, 1, width)).toBe(1);
  });

  it('springs back a zoomed flick under a tenth of the width', () => {
    expect(decideSwipeCommit(-20, -0.5, 2, width)).toBe(0);
  });

  it('commits a zoomed flick past a tenth of the width', () => {
    expect(decideSwipeCommit(-50, -0.5, 2, width)).toBe(1);
  });

  it('commits a slow drag past a third of the width', () => {
    expect(decideSwipeCommit(140, 0.1, 1, width)).toBe(-1);
  });

  it('springs back a slow drag short of a third of the width', () => {
    expect(decideSwipeCommit(120, 0.1, 1, width)).toBe(0);
  });

  it('follows a flick against the drag', () => {
    expect(decideSwipeCommit(-60, 0.5, 1, width)).toBe(-1);
  });
});

describe('computeExitDurationMs', () => {
  it('runs the full length from a standstill', () => {
    expect(computeExitDurationMs(0, 450)).toBe(300);
  });

  it('floors an exit the finger already finished', () => {
    expect(computeExitDurationMs(450, 450)).toBe(80);
  });

  it('shortens with the distance already covered', () => {
    expect(computeExitDurationMs(225, 450)).toBe(150);
  });
});

describe('getHorizontalEdges', () => {
  it('reports both edges reached at 1x', () => {
    expect(getHorizontalEdges(1, 40, 100)).toEqual({
      leftEdgeReached: true,
      rightEdgeReached: true,
    });
  });
});

describe('computeKeyZoom', () => {
  it('steps 1 to 1.2', () => {
    expect(computeKeyZoom(1, 1)).toBe(1.2);
  });

  it('steps 1.2 to 1.5', () => {
    expect(computeKeyZoom(1.2, 1)).toBe(1.5);
  });

  it('steps 1.5 to 1.8', () => {
    expect(computeKeyZoom(1.5, 1)).toBe(1.8);
  });

  it('steps 1.8 to 2.2', () => {
    expect(computeKeyZoom(1.8, 1)).toBe(2.2);
  });

  it('steps down 2.2 to 1.8', () => {
    expect(computeKeyZoom(2.2, -1)).toBe(1.8);
  });

  it('floors at 1 rather than stepping below it', () => {
    expect(computeKeyZoom(1, -1)).toBe(1);
  });

  it('clamps the ceiling from just under it', () => {
    expect(computeKeyZoom(9.5, 1)).toBe(10);
  });

  it('clamps the ceiling from exactly at it', () => {
    expect(computeKeyZoom(10, 1)).toBe(10);
  });
});

describe('clampZoom', () => {
  it.each([
    [0.5, 1],
    [1, 1],
    [2.5, 2.5],
    [10, 10],
    [12, 10],
  ])('clamps %d into 1x–10x as %d', (zoom, clamped) => {
    expect(clampZoom(zoom)).toBe(clamped);
  });
});
