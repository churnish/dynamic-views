import { describe, it, expect, afterEach } from 'vitest';
import { DISPLAY_SETTINGS } from '../../src/constants';
import {
  resolveDisplayStyles,
  applyDisplayStyles,
  clearDisplayStyles,
  DISPLAY_STYLE_OUTPUTS,
  type DisplayStyleOutput,
} from '../../src/core/display-styles';

const OUTPUTS: DisplayStyleOutput[] = Object.values(DISPLAY_STYLE_OUTPUTS);

describe('resolveDisplayStyles', () => {
  const classes = resolveDisplayStyles(DISPLAY_SETTINGS);

  it('turns on exactly one class per select group at defaults', () => {
    for (const output of OUTPUTS) {
      if (output.kind !== 'select') continue;
      const onCount = output.values.filter((value) =>
        classes.get(`${output.stem}-${value}`)
      ).length;
      expect(onCount).toBe(1);
    }
  });

  it('leaves every toggle off at defaults', () => {
    for (const output of OUTPUTS) {
      if (output.kind !== 'toggle') continue;
      expect(classes.get(output.className)).toBe(false);
    }
  });
});

describe('applyDisplayStyles', () => {
  afterEach(() => {
    document.body.className = '';
    document.body.removeAttribute('style');
  });

  it('sets the default select class on body', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(
      document.body.classList.contains(
        'dynamic-views-trim-letterbox-bars-masonry'
      )
    ).toBe(true);
    expect(
      document.body.classList.contains('dynamic-views-trim-letterbox-bars-both')
    ).toBe(false);
  });

  it('queues no MutationRecord on body for a second apply of the same settings', () => {
    // First apply establishes the initial state; the observer only watches
    // the re-apply that follows, so a genuine no-op is the only way it sees
    // zero records — nothing here relies on draining a prior batch.
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    const observer = new MutationObserver(() => {});
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });

    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });

  it('removes a toggle class once its setting turns off', () => {
    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      truncateLongProperties: true,
    });
    expect(
      document.body.classList.contains('dynamic-views-truncate-property-values')
    ).toBe(true);

    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(
      document.body.classList.contains('dynamic-views-truncate-property-values')
    ).toBe(false);
  });

  it('writes the truncate class while Truncate long properties is on', () => {
    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      truncateLongProperties: true,
    });
    expect(
      document.body.classList.contains('dynamic-views-truncate-property-values')
    ).toBe(true);

    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(
      document.body.classList.contains('dynamic-views-truncate-property-values')
    ).toBe(false);
  });

  it('writes the dim images class while Dim images in dark mode is on', () => {
    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      dimImagesInDarkMode: true,
    });
    expect(
      document.body.classList.contains('dynamic-views-dim-images-in-dark-mode')
    ).toBe(true);

    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(
      document.body.classList.contains('dynamic-views-dim-images-in-dark-mode')
    ).toBe(false);
  });

  it('writes the file type badge class while Show file type badge is on', () => {
    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      showFileTypeBadge: true,
    });
    expect(
      document.body.classList.contains('dynamic-views-show-file-type-badge')
    ).toBe(true);

    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(
      document.body.classList.contains('dynamic-views-show-file-type-badge')
    ).toBe(false);
  });

  it('swaps a select class, leaving only the new option on', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      trimLetterboxBars: 'both',
    });

    expect(
      document.body.classList.contains('dynamic-views-trim-letterbox-bars-both')
    ).toBe(true);
    expect(
      document.body.classList.contains(
        'dynamic-views-trim-letterbox-bars-masonry'
      )
    ).toBe(false);
  });

  it('skips the pass when no changed key is a display key', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    applyDisplayStyles(
      [document],
      { ...DISPLAY_SETTINGS, dimImagesInDarkMode: true },
      new Set(['folderCommands'])
    );

    expect(
      document.body.classList.contains('dynamic-views-dim-images-in-dark-mode')
    ).toBe(false);
  });

  it('applies the pass when a changed key is a display key', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    applyDisplayStyles(
      [document],
      { ...DISPLAY_SETTINGS, dimImagesInDarkMode: true },
      new Set(['folderCommands', 'dimImagesInDarkMode'])
    );

    expect(
      document.body.classList.contains('dynamic-views-dim-images-in-dark-mode')
    ).toBe(true);
  });
});

describe('clearDisplayStyles', () => {
  afterEach(() => {
    document.body.className = '';
    document.body.removeAttribute('style');
  });

  it('leaves no owned class behind', () => {
    // Non-default values first, so the clear has something to actually remove
    // — clearing an all-default state would pass even if clearDisplayStyles
    // did nothing.
    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      truncateLongProperties: true,
      showFileTypeBadge: true,
      trimLetterboxBars: 'both',
    });

    clearDisplayStyles([document]);

    for (const output of OUTPUTS) {
      if (output.kind === 'toggle') {
        expect(document.body.classList.contains(output.className)).toBe(false);
      } else {
        for (const value of output.values) {
          expect(
            document.body.classList.contains(`${output.stem}-${value}`)
          ).toBe(false);
        }
      }
    }
  });
});
