/**
 * Both views' CSS fast path and full render hand a color setting on Property its own layout's default settings, which paint the cards its property leaves uncolored, and nothing else passes them on.
 *
 * Both views are driven off the prototype: onDataUpdated with createFastPathStub as `this`, and the full render through processDataUpdate itself, up to createViewStub's halt.
 */

import { describe, it, expect, vi } from 'vitest';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { DynamicViewsMasonryView } from '../../src/bases/masonry-view';
import type { SettingsTemplate, ViewKind } from '../../src/types';
import {
  createFastPathStub,
  createViewStub,
  RENDER_HALT,
  type ViewStub,
} from '../helpers/view-stub';

/** A full render that runs past its container styles and stops at createViewStub's halt, into the render's own catch. */
function renderStub(
  proto: object,
  viewKind: ViewKind,
  getSettingsTemplate: (kind: ViewKind) => SettingsTemplate | undefined
): ViewStub {
  const view = createViewStub(proto, { viewKind, getSettingsTemplate });
  view.settings = { ...view.settings, titleColor: 'property' };
  view.haltAtSort = true;
  return view;
}

describe.each([
  ['Grid', DynamicViewsGridView.prototype, 'grid'],
  ['Masonry', DynamicViewsMasonryView.prototype, 'masonry'],
] as const)('%s Property color fallback', (_name, proto, viewKind) => {
  // Dropping the template at either call site, or reading the other layout's, would silently paint the built-in default instead
  it("paints the fast path's fallback from its own layout's default settings", () => {
    const getSettingsTemplate = vi.fn((): SettingsTemplate => ({
      titleColor: 'red',
    }));
    const view = createFastPathStub(proto, {
      values: { titleColor: 'property' },
      viewKind,
      getSettingsTemplate,
    });

    view.onDataUpdated();

    expect(getSettingsTemplate).toHaveBeenCalledWith(viewKind);
    expect(
      view.containerEl.classList.contains('dynamic-views-title-color-red')
    ).toBe(true);
    expect(
      view.containerEl.classList.contains('dynamic-views-title-color-property')
    ).toBe(true);
  });

  it("paints the full render's fallback from its own layout's default settings", async () => {
    const getSettingsTemplate = vi.fn((): SettingsTemplate => ({
      titleColor: 'red',
    }));
    const view = renderStub(proto, viewKind, getSettingsTemplate);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      view.processDataUpdate();
      await vi.waitFor(() =>
        expect(consoleError).toHaveBeenCalledWith(
          'Dynamic Views: render failed',
          RENDER_HALT
        )
      );

      expect(getSettingsTemplate).toHaveBeenCalledWith(viewKind);
      expect(
        view.containerEl.classList.contains('dynamic-views-title-color-red')
      ).toBe(true);
      expect(
        view.containerEl.classList.contains(
          'dynamic-views-title-color-property'
        )
      ).toBe(true);
    } finally {
      consoleError.mockRestore();
    }
  });
});
