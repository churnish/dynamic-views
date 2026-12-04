/**
 * Follows the two fingers a touch gesture uses across events, by `identifier`, since a touch list's order says nothing about which finger is which.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

/** The part of a `Touch` the tracker reads. */
export interface FingerContact {
  readonly identifier: number;
  readonly clientX: number;
  readonly clientY: number;
}

/** The gesture's two fingers after one update. */
export interface FingerSlots {
  /** The longest-tracked finger still down. */
  primary: FingerContact | null;
  secondary: FingerContact | null;
  /** The primary's position on the previous update, when it was tracked then as either finger; null for a finger new to the gesture. */
  primaryPrevious: FingerContact | null;
  /** The secondary's position on the previous update, when it was the secondary then; null for a finger new to the slot, a promoted one's partner included. */
  secondaryPrevious: FingerContact | null;
}

export interface FingerTracker {
  update(fingers: readonly FingerContact[]): FingerSlots;
}

function findFinger(
  fingers: readonly FingerContact[],
  tracked: FingerContact | null
): FingerContact | null {
  if (!tracked) return null;
  return (
    fingers.find((finger) => finger.identifier === tracked.identifier) ?? null
  );
}

/** A finger's position as it is now, apart from the object it came from. */
function copyContact(finger: FingerContact | null): FingerContact | null {
  return (
    finger && {
      identifier: finger.identifier,
      clientX: finger.clientX,
      clientY: finger.clientY,
    }
  );
}

export function createFingerTracker(): FingerTracker {
  let lastPrimary: FingerContact | null = null;
  let lastSecondary: FingerContact | null = null;

  return {
    update(fingers) {
      let primary = findFinger(fingers, lastPrimary);
      let secondary = findFinger(fingers, lastSecondary);
      let primaryPrevious = primary ? lastPrimary : null;
      let secondaryPrevious = secondary ? lastSecondary : null;
      // The first finger lifted: its partner becomes the primary, so a pan or pinch carries on from the finger still down
      if (!primary && secondary) {
        primary = secondary;
        primaryPrevious = secondaryPrevious;
        secondary = null;
        secondaryPrevious = null;
      }
      // Empty slots take untracked fingers in list order
      for (const finger of fingers) {
        if (primary && secondary) break;
        if (finger === primary || finger === secondary) continue;
        if (!primary) primary = finger;
        else secondary = finger;
      }
      // Copies, not the event's own objects: a browser reusing a `Touch` across events would move the held one along with the finger, leaving no previous position to move from
      lastPrimary = copyContact(primary);
      lastSecondary = copyContact(secondary);
      return { primary, secondary, primaryPrevious, secondaryPrevious };
    },
  };
}
