import { describe, it, expect, vi, beforeEach } from 'vitest';
// Ahead of system-chrome: the fixtures install the StatusBar stub it captures when its module loads
import {
  statusBar,
  mobileNavigation,
  setNativeChrome,
} from '../../helpers/full-screen-fixtures';
import { createSystemBars } from '../../../src/bases/full-screen/system-chrome';
import type { MobileNavigation } from '../../../src/bases/full-screen/system-chrome';
import type { OwnerWindow } from '../../../src/utils/owner-window';

const HIDDEN_NAV = 'is-hidden-nav';
const FADE = { animation: 'FADE' };

/** System bars on a window whose frames the test runs one at a time, for a view that stays hidden until the test says otherwise. */
function makeBars(navigation: MobileNavigation | null = mobileNavigation) {
  let queued: FrameRequestCallback[] = [];
  const win = {
    requestAnimationFrame: (cb: FrameRequestCallback): number => {
      queued.push(cb);
      return queued.length;
    },
    cancelAnimationFrame: (): void => {},
  } as unknown as OwnerWindow;
  let hidden = true;
  const onNavigationHeld = vi.fn();
  const bars = createSystemBars({
    doc: document,
    win,
    navigation,
    isHidden: () => hidden,
    onNavigationHeld,
  });
  const runFrames = (count: number): void => {
    for (let i = 0; i < count; i++) {
      const frame = queued;
      queued = [];
      for (const cb of frame) cb(0);
    }
  };
  return {
    bars,
    runFrames,
    onNavigationHeld,
    setHidden: (next: boolean): void => {
      hidden = next;
    },
  };
}

beforeEach(() => {
  document.body.className = '';
  setNativeChrome(true);
  statusBar.show.mockClear();
  statusBar.hide.mockClear();
  mobileNavigation.hideNavigation.mockClear();
  mobileNavigation.restoreNavigation.mockClear();
});

describe('createSystemBars', () => {
  it('hides the navigation two frames after the hide, and holds it from then', () => {
    const { bars, runFrames, onNavigationHeld } = makeBars();

    bars.hide();
    runFrames(1);
    expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
    expect(onNavigationHeld).not.toHaveBeenCalled();

    runFrames(1);
    expect(mobileNavigation.hideNavigation).toHaveBeenCalledOnce();
    expect(document.body.classList.contains(HIDDEN_NAV)).toBe(true);
    expect(onNavigationHeld).toHaveBeenCalledOnce();
    expect(statusBar.hide).not.toHaveBeenCalled();
  });

  it('restores the navigation with animation two frames after the show', () => {
    const { bars, runFrames } = makeBars();
    bars.hide();
    runFrames(2);

    bars.show();
    runFrames(1);
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();

    runFrames(1);
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);
    expect(statusBar.show).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'Native interface off', nativeChrome: false, navigation: true },
    { name: 'no navigation on the app', nativeChrome: true, navigation: false },
  ])(
    'hides the status bar, and gives it back on a show or release(), at once with no frame, with $name',
    ({ nativeChrome, navigation }) => {
      setNativeChrome(nativeChrome);
      const { bars, runFrames } = makeBars(
        navigation ? mobileNavigation : null
      );

      bars.hide();
      expect(statusBar.hide).toHaveBeenCalledOnce();
      expect(statusBar.hide).toHaveBeenCalledWith();

      bars.show();
      expect(statusBar.show).toHaveBeenCalledOnce();
      expect(statusBar.show).toHaveBeenCalledWith(FADE);

      bars.hide();
      bars.release();
      expect(statusBar.hide).toHaveBeenCalledTimes(2);
      expect(statusBar.show).toHaveBeenCalledTimes(2);
      expect(statusBar.show).toHaveBeenLastCalledWith(FADE);

      runFrames(4);
      expect(statusBar.hide).toHaveBeenCalledTimes(2);
      expect(statusBar.show).toHaveBeenCalledTimes(2);
      expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
      expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
    }
  );

  it('drops a navigation hide a show arrives ahead of, giving nothing back, and hides afresh on the next hide', () => {
    const { bars, runFrames, onNavigationHeld } = makeBars();

    bars.hide();
    runFrames(1);
    bars.show();
    runFrames(4);
    expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
    expect(statusBar.hide).not.toHaveBeenCalled();
    expect(statusBar.show).not.toHaveBeenCalled();
    expect(onNavigationHeld).not.toHaveBeenCalled();

    bars.hide();
    runFrames(2);
    expect(mobileNavigation.hideNavigation).toHaveBeenCalledOnce();
  });

  it('drops a restore a hide arrives ahead of, holding the navigation again at once, and gives it back once on the next show', () => {
    const { bars, runFrames, onNavigationHeld } = makeBars();
    bars.hide();
    runFrames(2);
    bars.show();
    runFrames(1);

    bars.hide();
    expect(onNavigationHeld).toHaveBeenCalledTimes(2);
    runFrames(4);
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
    expect(mobileNavigation.hideNavigation).toHaveBeenCalledOnce();
    expect(document.body.classList.contains(HIDDEN_NAV)).toBe(true);

    bars.show();
    runFrames(2);
    bars.show();
    runFrames(2);
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
  });

  it('drops a pending navigation hide on release(), taking nothing', () => {
    const { bars, runFrames, onNavigationHeld } = makeBars();

    bars.hide();
    runFrames(1);
    bars.release();
    runFrames(4);

    expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
    expect(statusBar.show).not.toHaveBeenCalled();
    expect(onNavigationHeld).not.toHaveBeenCalled();
  });

  it('gives a pending restore back at once on release(), and drops its frames', () => {
    const { bars, runFrames } = makeBars();
    bars.hide();
    runFrames(2);
    bars.show();
    runFrames(1);

    bars.release();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledWith(true);

    runFrames(4);
    bars.show();
    runFrames(2);
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
  });

  it('gives the held navigation back at once on release(), once', () => {
    const { bars, runFrames } = makeBars();
    bars.hide();
    runFrames(2);

    bars.release();
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();

    bars.release();
    bars.show();
    runFrames(2);
    expect(mobileNavigation.restoreNavigation).toHaveBeenCalledOnce();
  });

  it('falls back to the status bar when the navigation hide, as it runs, adds no is-hidden-nav', () => {
    mobileNavigation.hideNavigation.mockImplementationOnce(() => {});
    const { bars, runFrames, onNavigationHeld } = makeBars();

    bars.hide();
    expect(statusBar.hide).not.toHaveBeenCalled();
    runFrames(2);
    expect(mobileNavigation.hideNavigation).toHaveBeenCalledOnce();
    expect(statusBar.hide).toHaveBeenCalledOnce();
    expect(onNavigationHeld).not.toHaveBeenCalled();

    bars.show();
    expect(statusBar.show).toHaveBeenCalledOnce();
    expect(statusBar.show).toHaveBeenCalledWith(FADE);
    runFrames(2);
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
  });

  it('takes nothing when the view was shown before the navigation hide runs', () => {
    const { bars, runFrames, onNavigationHeld, setHidden } = makeBars();

    bars.hide();
    setHidden(false);
    runFrames(2);
    expect(mobileNavigation.hideNavigation).not.toHaveBeenCalled();
    expect(onNavigationHeld).not.toHaveBeenCalled();

    bars.show();
    runFrames(2);
    expect(mobileNavigation.restoreNavigation).not.toHaveBeenCalled();
    expect(statusBar.show).not.toHaveBeenCalled();
  });
});
