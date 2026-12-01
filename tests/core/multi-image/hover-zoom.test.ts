import { beforeEach, describe, expect, it } from 'vitest';
import {
  setupHoverZoomEligibility,
  type HoverZoomHandle,
} from '../../../src/core/multi-image/hover-zoom';
import { mountDualImageEmbed } from '../../helpers/multi-image-fixtures';

/**
 * Eligibility is the second half of the cover hover-zoom rule: the CSS needs `.card.interact-hover` on the card AND `img.hover-zoom-eligible` on the image. These handlers own the second half, so a pointer that cannot hover must never move it — on WebKit a finger tap synthesizes a mouseleave/mouseenter pair, and under a resting trackpad pointer that replayed the zoom on every tap.
 */
describe('setupHoverZoomEligibility', () => {
  let card: HTMLElement;
  let hoverTarget: HTMLElement;
  let currImg: HTMLImageElement;
  let nextImg: HTMLImageElement;
  let handle: HoverZoomHandle;
  let controller: AbortController;

  const enter = (pointerType: string, pressure = 0) =>
    hoverTarget.dispatchEvent(
      new PointerEvent('pointerenter', {
        pointerType,
        pressure,
        bubbles: false,
      })
    );
  const leave = (pointerType: string, pressure = 0) =>
    hoverTarget.dispatchEvent(
      new PointerEvent('pointerleave', {
        pointerType,
        pressure,
        bubbles: false,
      })
    );
  const eligible = (img: HTMLImageElement = currImg) =>
    img.classList.contains('hover-zoom-eligible');
  const canceled = (img: HTMLImageElement) =>
    img.classList.contains('zoom-cancel');

  beforeEach(() => {
    document.body.replaceChildren();
    controller = new AbortController();
    card = document.createElement('div');
    card.className = 'card';
    hoverTarget = document.createElement('div');
    hoverTarget.className = 'card-cover card-cover-slide';
    card.appendChild(hoverTarget);
    document.body.appendChild(card);
    let embed: HTMLElement;
    ({ embed, currImg, nextImg } = mountDualImageEmbed(hoverTarget));
    handle = setupHoverZoomEligibility(hoverTarget, embed, controller.signal);
  });

  it('grants eligibility to a hovering mouse', () => {
    enter('mouse');
    expect(eligible()).toBe(true);
  });

  it('grants eligibility to a hovering pen', () => {
    enter('pen', 0);
    expect(eligible()).toBe(true);
  });

  it('grants it to the frame on screen only', () => {
    enter('mouse');
    expect(eligible(nextImg)).toBe(false);
  });

  it('ignores a touch enter', () => {
    enter('touch');
    expect(eligible()).toBe(false);
  });

  it('ignores a pen in contact', () => {
    enter('pen', 0.5);
    expect(eligible()).toBe(false);
  });

  it('a touch leave does not revoke eligibility a mouse is holding', () => {
    // WebKit fabricates this pair from a tap, and revoking then re-granting replays the zoom while the real pointer never moved.
    enter('mouse');
    expect(eligible()).toBe(true);
    leave('touch');
    expect(eligible()).toBe(true);
    enter('touch');
    expect(eligible()).toBe(true);
  });

  it('a genuine mouse leave revokes eligibility from every frame', () => {
    enter('mouse');
    nextImg.classList.add('hover-zoom-eligible');
    leave('mouse');
    expect(eligible()).toBe(false);
    expect(eligible(nextImg)).toBe(false);
  });

  it('keeps eligibility when the image viewer is open', () => {
    enter('mouse');
    card.classList.add('viewer-active');
    leave('mouse');
    expect(eligible()).toBe(true);
  });

  describe('the image viewer resume marker', () => {
    // The image viewer's close leaves the marker so the genuine pointerenter its overlay's removal fires replays nothing
    it('an enter consumes it and grants nothing', () => {
      card.dataset.zoomResume = '1';
      currImg.classList.add('zoom-cancel');

      enter('mouse');

      expect(card.dataset.zoomResume).toBeUndefined();
      expect(eligible()).toBe(false);
      // The state from before the image viewer opened is kept
      expect(canceled(currImg)).toBe(true);
    });

    it('a genuine leave drops a marker no enter consumed', () => {
      card.dataset.zoomResume = '1';

      leave('mouse');

      expect(card.dataset.zoomResume).toBeUndefined();
      enter('mouse');
      expect(eligible()).toBe(true);
    });

    it('survives a leave while the image viewer is open', () => {
      card.dataset.zoomResume = '1';
      card.classList.add('viewer-active');

      leave('mouse');

      expect(card.dataset.zoomResume).toBe('1');
    });
  });

  describe('the zoom cancel', () => {
    it('drops eligibility and suppresses the transition on every frame', () => {
      enter('mouse');

      handle.cancelForFrameChange();

      for (const img of [currImg, nextImg]) {
        expect(eligible(img)).toBe(false);
        expect(canceled(img)).toBe(true);
      }
    });

    // zoom-cancel goes on first: a recalc landing between the two writes must find the transition already suppressed
    it('adds zoom-cancel before it removes eligibility', () => {
      enter('mouse');
      const observer = new MutationObserver(() => {});
      observer.observe(currImg, {
        attributes: true,
        attributeFilter: ['class'],
        attributeOldValue: true,
      });

      handle.cancelForFrameChange();

      const states = observer
        .takeRecords()
        .map((record) => record.oldValue ?? '');
      observer.disconnect();
      expect(states).toHaveLength(2);
      expect(states[0]).toContain('hover-zoom-eligible');
      expect(states[1]).toContain('hover-zoom-eligible');
      expect(states[1]).toContain('zoom-cancel');
    });

    it('cancels once per hover session', () => {
      enter('mouse');
      handle.cancelForFrameChange();
      currImg.classList.add('hover-zoom-eligible');

      handle.cancelForFrameChange();

      expect(eligible()).toBe(true);
    });

    it('re-arms on the next hover entry, which also clears the cancel', () => {
      enter('mouse');
      handle.cancelForFrameChange();
      leave('mouse');

      enter('mouse');

      expect(canceled(currImg)).toBe(false);
      expect(canceled(nextImg)).toBe(false);
      expect(eligible()).toBe(true);
      handle.cancelForFrameChange();
      expect(eligible()).toBe(false);
    });

    // The entry the image viewer's close resumes does not start a session, so a cancel already spent stays spent
    it('stays spent through an entry that consumes the resume marker', () => {
      enter('mouse');
      handle.cancelForFrameChange();
      card.dataset.zoomResume = '1';
      enter('mouse');
      currImg.classList.add('hover-zoom-eligible');

      handle.cancelForFrameChange();

      expect(eligible()).toBe(true);
    });
  });

  it('clears the frame that just slid out once a slide lands', () => {
    enter('mouse');
    // The roles as a finished slide leaves them: the eligible frame now holds the incoming role
    currImg.classList.replace(
      'multi-image-frame-current',
      'multi-image-frame-next'
    );
    nextImg.classList.replace(
      'multi-image-frame-next',
      'multi-image-frame-current'
    );
    nextImg.classList.add('hover-zoom-eligible');

    handle.clearOnSlideEnd();

    expect(eligible(currImg)).toBe(false);
    expect(eligible(nextImg)).toBe(true);
  });
});
