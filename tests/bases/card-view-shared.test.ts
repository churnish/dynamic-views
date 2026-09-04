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

// ---------------------------------------------------------------------------
// basesStateKey — collapse state shared between a base view and its embeds
// ---------------------------------------------------------------------------

interface StateKeyStub {
  viewId: string | null;
  isEmbedded: boolean;
  config: { name?: string; get?: (k: string) => unknown } | null;
  currentFile: { path: string } | null;
}

const keyDescriptor = Object.getOwnPropertyDescriptor(
  CardViewShared.prototype,
  'basesStateKey'
);
const basesStateKey = keyDescriptor?.get as (
  this: StateKeyStub
) => string | undefined;

function keyStub(overrides: Partial<StateKeyStub> = {}): StateKeyStub {
  return {
    viewId: null,
    isEmbedded: false,
    config: { name: 'Grid', get: () => undefined },
    currentFile: { path: 'Notes/Host.md' },
    ...overrides,
  };
}

describe('basesStateKey', () => {
  it('uses the assigned view id for a standalone view', () => {
    const key = basesStateKey.call(keyStub({ viewId: 'ab12cd-Grid' }));
    expect(key).toBe('ab12cd-Grid');
  });

  it('persists nothing for a standalone view with no id yet', () => {
    expect(basesStateKey.call(keyStub())).toBeUndefined();
  });

  // The id lives in the same .base YAML the embed parses, so reading it back
  // makes an embed fold in step with the view opened from the file itself
  it('reuses the base file id so an embed shares folds with its own view', () => {
    const key = basesStateKey.call(
      keyStub({
        isEmbedded: true,
        config: {
          name: 'Grid',
          get: (k) => (k === 'id' ? 'ab12cd-Grid' : undefined),
        },
      })
    );
    expect(key).toBe('ab12cd-Grid');
  });

  // A code block has no .base file, so there is no id and nothing to share with
  it('falls back to the host note for an embed with no id', () => {
    const key = basesStateKey.call(keyStub({ isEmbedded: true }));
    expect(key).toBe('embed:Notes/Host.md::Grid');
  });

  it('keeps two id-less embeds in different notes independent', () => {
    const a = basesStateKey.call(keyStub({ isEmbedded: true }));
    const b = basesStateKey.call(
      keyStub({ isEmbedded: true, currentFile: { path: 'Notes/Other.md' } })
    );
    expect(a).not.toBe(b);
  });

  it.each([
    ['no host file', { currentFile: null }],
    ['no view name', { config: { get: () => undefined } }],
  ])('writes nothing rather than half a key when there is %s', (_l, over) => {
    const key = basesStateKey.call(keyStub({ isEmbedded: true, ...over }));
    expect(key).toBeUndefined();
  });
});
