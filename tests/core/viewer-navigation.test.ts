import {
  clampZoom,
  classifyHorizontalDrag,
  computeExitDurationMs,
  computeKeyZoom,
  decideSwipeCommit,
  firstUnbrokenIndex,
  getHorizontalEdges,
  getNextImageIndex,
} from '../../src/core/viewer-navigation';

describe('getNextImageIndex', () => {
  const urls = ['a', 'b', 'c', 'd'];
  const noneBroken = () => false;
  const brokenSet = (...broken: string[]) => {
    const set = new Set(broken);
    return (url: string) => set.has(url);
  };

  describe('stepping', () => {
    it('steps forward', () => {
      expect(getNextImageIndex(0, 1, urls, noneBroken)).toBe(1);
    });

    it('steps backward', () => {
      expect(getNextImageIndex(2, -1, urls, noneBroken)).toBe(1);
    });

    it('wraps forward past the end', () => {
      expect(getNextImageIndex(3, 1, urls, noneBroken)).toBe(0);
    });

    it('wraps back past the start', () => {
      expect(getNextImageIndex(0, -1, urls, noneBroken)).toBe(3);
    });
  });

  describe('broken entries', () => {
    it('skips a single broken middle entry', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('b'))).toBe(2);
    });

    it('skips a run of broken entries', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('b', 'c'))).toBe(3);
    });

    it('skips broken entries backward', () => {
      expect(getNextImageIndex(3, -1, urls, brokenSet('c', 'b'))).toBe(0);
    });

    it('wraps past the end while skipping broken entries', () => {
      expect(getNextImageIndex(1, 1, urls, brokenSet('c', 'd'))).toBe(0);
    });

    it('returns -1 when every entry is broken', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('a', 'b', 'c', 'd'))).toBe(
        -1
      );
    });

    it('returns -1 when only the current entry is valid', () => {
      expect(getNextImageIndex(0, 1, urls, brokenSet('b', 'c', 'd'))).toBe(-1);
    });

    it('steps away from a broken current entry', () => {
      expect(getNextImageIndex(1, 1, urls, brokenSet('b'))).toBe(2);
    });

    it('wraps away from a broken current entry at the end', () => {
      expect(getNextImageIndex(3, 1, urls, brokenSet('d'))).toBe(0);
    });
  });

  describe('degenerate input', () => {
    it('returns -1 for a single-entry array', () => {
      expect(getNextImageIndex(0, 1, ['a'], noneBroken)).toBe(-1);
    });

    it('returns -1 for an empty array', () => {
      expect(getNextImageIndex(0, 1, [], noneBroken)).toBe(-1);
    });
  });
});

// The Slide navigator's skip loop calls this directly, with a stop the stepper never passes: the frame on screen, or null once that frame was spliced out
describe('firstUnbrokenIndex', () => {
  const urls = ['a', 'b', 'c', 'd'];
  const brokenSet = (...broken: string[]) => {
    const set = new Set(broken);
    return (url: string) => set.has(url);
  };

  it('returns the start itself when it is not broken', () => {
    expect(firstUnbrokenIndex(2, 1, urls, brokenSet())).toBe(2);
  });

  it('skips broken entries forward from the start', () => {
    expect(firstUnbrokenIndex(1, 1, urls, brokenSet('b', 'c'))).toBe(3);
  });

  it('skips broken entries backward, wrapping past the start', () => {
    expect(firstUnbrokenIndex(1, -1, urls, brokenSet('b', 'a'))).toBe(3);
  });

  it('wraps past the end going forward', () => {
    expect(firstUnbrokenIndex(3, 1, urls, brokenSet('d'))).toBe(0);
  });

  it('returns -1 when every entry is broken', () => {
    expect(firstUnbrokenIndex(0, 1, urls, brokenSet('a', 'b', 'c', 'd'))).toBe(
      -1
    );
  });

  it('returns -1 when the first unbroken entry is the stop', () => {
    expect(firstUnbrokenIndex(2, 1, urls, brokenSet('c', 'd'), 0)).toBe(-1);
  });

  it('returns an entry found before the stop', () => {
    expect(firstUnbrokenIndex(2, 1, urls, brokenSet('c'), 0)).toBe(3);
  });

  it('with no stop, returns the only unbroken entry wherever it is', () => {
    expect(firstUnbrokenIndex(1, 1, urls, brokenSet('b', 'c', 'd'))).toBe(0);
  });

  it('returns -1 for an empty array', () => {
    expect(firstUnbrokenIndex(0, 1, [], brokenSet())).toBe(-1);
  });
});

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
    const maxPanX = 100;

    it('arms a rightward swipe at the left edge', () => {
      expect(classifyHorizontalDrag(30, 0, scale, 95, maxPanX)).toBe('swipe');
    });

    it('blocks a leftward drag at the left edge', () => {
      expect(classifyHorizontalDrag(-30, 0, scale, 95, maxPanX)).toBe(
        'blocked'
      );
    });

    it('arms a leftward swipe at the right edge', () => {
      expect(classifyHorizontalDrag(-30, 0, scale, -95, maxPanX)).toBe('swipe');
    });

    it('blocks a rightward drag away from both edges', () => {
      expect(classifyHorizontalDrag(30, 0, scale, 0, maxPanX)).toBe('blocked');
    });

    it('blocks a leftward drag away from both edges', () => {
      expect(classifyHorizontalDrag(-30, 0, scale, 0, maxPanX)).toBe('blocked');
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
      atLeftEdge: true,
      atRightEdge: true,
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
