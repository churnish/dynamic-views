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
  const { classes, variables } = resolveDisplayStyles(DISPLAY_SETTINGS);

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

  it('appends the configured unit to a pixel variable', () => {
    expect(variables.get('--dynamic-views-backdrop-overlay-blur')).toBe('0px');
    expect(variables.get('--dynamic-views-thumbnail-border-radius')).toBe(
      '4px'
    );
  });

  it('leaves a unitless variable as a bare number', () => {
    expect(variables.get('--dynamic-views-backdrop-overlay-light')).toBe('70');
  });
});

describe('applyDisplayStyles', () => {
  afterEach(() => {
    document.body.className = '';
    document.body.removeAttribute('style');
  });

  it('sets the default select class and a variable on body', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(
      document.body.classList.contains('dynamic-views-file-type-none')
    ).toBe(true);
    expect(
      document.body.classList.contains('dynamic-views-file-type-flair')
    ).toBe(false);
    expect(
      document.body.style.getPropertyValue(
        '--dynamic-views-thumbnail-border-radius'
      )
    ).toBe('4px');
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
    applyDisplayStyles([document], { ...DISPLAY_SETTINGS, titleDivider: true });
    expect(
      document.body.classList.contains('dynamic-views-title-divider')
    ).toBe(true);

    applyDisplayStyles([document], DISPLAY_SETTINGS);

    expect(
      document.body.classList.contains('dynamic-views-title-divider')
    ).toBe(false);
  });

  it('swaps a select class, leaving only the new option on', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      fileTypeIndicator: 'flair',
    });

    expect(
      document.body.classList.contains('dynamic-views-file-type-flair')
    ).toBe(true);
    expect(
      document.body.classList.contains('dynamic-views-file-type-none')
    ).toBe(false);
  });

  it('rewrites a variable when its value changes', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      thumbnailBorderRadius: 12,
    });

    expect(
      document.body.style.getPropertyValue(
        '--dynamic-views-thumbnail-border-radius'
      )
    ).toBe('12px');
  });

  it('skips the pass when no changed key is a display key', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    applyDisplayStyles(
      [document],
      { ...DISPLAY_SETTINGS, thumbnailBorderRadius: 12 },
      new Set(['folderCommands'])
    );

    expect(
      document.body.style.getPropertyValue(
        '--dynamic-views-thumbnail-border-radius'
      )
    ).not.toBe('12px');
  });

  it('applies the pass when a changed key is a display key', () => {
    applyDisplayStyles([document], DISPLAY_SETTINGS);

    applyDisplayStyles(
      [document],
      { ...DISPLAY_SETTINGS, thumbnailBorderRadius: 12 },
      new Set(['folderCommands', 'thumbnailBorderRadius'])
    );

    expect(
      document.body.style.getPropertyValue(
        '--dynamic-views-thumbnail-border-radius'
      )
    ).toBe('12px');
  });
});

describe('clearDisplayStyles', () => {
  afterEach(() => {
    document.body.className = '';
    document.body.removeAttribute('style');
  });

  it('leaves no owned class or variable behind', () => {
    // Non-default values first, so the clear has something to actually remove
    // — clearing an all-default state would pass even if clearDisplayStyles
    // did nothing.
    applyDisplayStyles([document], {
      ...DISPLAY_SETTINGS,
      titleDivider: true,
      fileTypeIndicator: 'flair',
    });

    clearDisplayStyles([document]);

    for (const output of OUTPUTS) {
      if (output.kind === 'toggle') {
        expect(document.body.classList.contains(output.className)).toBe(false);
      } else if (output.kind === 'select') {
        for (const value of output.values) {
          expect(
            document.body.classList.contains(`${output.stem}-${value}`)
          ).toBe(false);
        }
      } else {
        expect(document.body.style.getPropertyValue(output.name)).toBe('');
      }
    }
  });
});
