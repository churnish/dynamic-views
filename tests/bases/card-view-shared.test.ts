/**
 * Tests for the stale-config fallback scoping in card-view-shared.ts.
 *
 * staleConfigFallback and recordRenderedSettings are protected but touch only
 * three instance fields, so they are invoked off the prototype with a minimal
 * stub as `this` — the same pattern proportional-layout.test.ts uses.
 *
 * These drive the shipped methods rather than a replica: deleting the view-id
 * comparison, or splitting the paired write, fails them.
 */

import { describe, it, expect } from 'vitest';
import { CardViewShared } from '../../src/bases/card-view-shared';
import type { ResolvedSettings } from '../../src/types';

// ---------------------------------------------------------------------------
// Prototype access + stub
// ---------------------------------------------------------------------------

interface FallbackStub {
  viewId: string | null;
  config: object | null;
  lastRenderedViewId: string | null;
  lastRenderedConfig: unknown;
  lastRenderedSettings: ResolvedSettings | null;
}

/** Stand-ins for the per-view Bases config objects; only identity matters. */
const CONFIG_A = { view: 'a' };
const CONFIG_B = { view: 'b' };

const proto = CardViewShared.prototype as unknown as {
  staleConfigFallback: (this: FallbackStub) => ResolvedSettings | undefined;
  recordRenderedSettings: (this: FallbackStub, s: ResolvedSettings) => void;
};
const staleConfigFallback = proto.staleConfigFallback;
const recordRenderedSettings = proto.recordRenderedSettings;

/** Only the two fields the guard reads matter; the rest of ResolvedSettings is irrelevant here. */
const BACKDROP = {
  imageFormat: 'backdrop',
  propertyNames: 'above',
} as unknown as ResolvedSettings;
const THUMBNAIL = {
  imageFormat: 'thumbnail',
  propertyNames: 'inline',
} as unknown as ResolvedSettings;

function stub(overrides: Partial<FallbackStub> = {}): FallbackStub {
  return {
    viewId: null,
    config: CONFIG_A,
    lastRenderedViewId: null,
    lastRenderedConfig: CONFIG_A,
    lastRenderedSettings: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// staleConfigFallback
// ---------------------------------------------------------------------------

describe('staleConfigFallback', () => {
  it('passes the fallback through for a repeat render of the same view', () => {
    const s = stub({
      viewId: '50ddae-Grid',
      lastRenderedViewId: '50ddae-Grid',
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  it('drops the fallback after a switch to another view of the same base', () => {
    const s = stub({
      viewId: '50ddae-Grid',
      lastRenderedViewId: 'xiwhsx-Grid 2',
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('drops the fallback on the first render, before any view id is recorded', () => {
    const s = stub({ viewId: '50ddae-Grid', lastRenderedSettings: BACKDROP });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('keeps the fallback in an embed when the config object is the same view', () => {
    // Embedded bases never resolve a viewId, so config identity carries the check.
    const s = stub({ lastRenderedSettings: BACKDROP });
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  it('drops the fallback in an embed when the config object changed', () => {
    // Both ids null — only config identity can tell these two views apart.
    const s = stub({
      config: CONFIG_B,
      lastRenderedConfig: CONFIG_A,
      lastRenderedSettings: BACKDROP,
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });

  it('returns undefined rather than null when nothing has rendered yet', () => {
    const s = stub({
      viewId: '50ddae-Grid',
      lastRenderedViewId: '50ddae-Grid',
    });
    expect(staleConfigFallback.call(s)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// recordRenderedSettings — the paired write the scoping depends on
// ---------------------------------------------------------------------------

describe('recordRenderedSettings', () => {
  it('records the settings and the view they were resolved for together', () => {
    const s = stub({ viewId: '50ddae-Grid' });
    recordRenderedSettings.call(s, BACKDROP);
    expect(s.lastRenderedSettings).toBe(BACKDROP);
    expect(s.lastRenderedViewId).toBe('50ddae-Grid');
  });

  it('makes the fallback available to the very next render of that view', () => {
    const s = stub({ viewId: '50ddae-Grid' });
    recordRenderedSettings.call(s, BACKDROP);
    expect(staleConfigFallback.call(s)).toBe(BACKDROP);
  });

  it('withholds the fallback once the view id moves on, then restores it after the next record', () => {
    const s = stub({ viewId: '50ddae-Grid' });
    recordRenderedSettings.call(s, BACKDROP);

    // Switch to the other view of the same base: config is swapped and viewId refreshed
    s.viewId = 'xiwhsx-Grid 2';
    s.config = CONFIG_B;
    expect(staleConfigFallback.call(s)).toBeUndefined();

    recordRenderedSettings.call(s, THUMBNAIL);
    expect(staleConfigFallback.call(s)).toBe(THUMBNAIL);
  });
});
