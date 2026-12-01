/** Which card takes focus after a delete. Pure resolvers over item indices and positions, which each view feeds from its own records. */

/** The card that takes a deleted card's place inside its own group.
 *
 *  `groupCards` are the group's post-render cards in index order, so their indices are POST-render; `deletedIndex` is the deleted card's PRE-render one. The two index spaces differ on purpose: a full render renumbers items from scratch, so the deleted index is never present afterwards and the first surviving index at or after it is exactly the card that shifted into the vacated slot.
 *
 *  When the deleted card was its group's last, nothing shifted up, so the last index below it — the group's new final card — takes focus instead. An empty group returns null: the delete emptied it, and `resolveEmptiedGroupSuccessor` looks beyond it. */
export function resolveSuccessorIndex(
  groupCards: readonly { index: number }[],
  deletedIndex: number
): number | null {
  let previous: number | null = null;
  for (const { index } of groupCards) {
    if (index >= deletedIndex) return index;
    previous = index;
  }
  return previous;
}

/** The card that takes focus when a delete empties its group: the first card of the nearest group below that still has one, else the last card of the nearest group above. `below` and `above` hold group keys, nearest group first, and `cardsIn` gives a group's post-render cards in index order, read only for the groups the walk reaches. A folded group renders no cards, so it has none and is passed over. Null when no other group has a card. */
export function resolveEmptiedGroupSuccessor<K>(
  below: readonly K[],
  above: readonly K[],
  cardsIn: (key: K) => readonly { index: number }[] | undefined
): number | null {
  for (const key of below) {
    const cards = cardsIn(key);
    if (cards?.length) return cards[0].index;
  }
  for (const key of above) {
    const cards = cardsIn(key);
    if (cards?.length) return cards[cards.length - 1].index;
  }
  return null;
}

/** The candidate nearest a point, by squared distance — monotonic in the real distance, so the square root would only cost time. Ties go to the first candidate, which in a group's item order is the earlier card. */
export function findNearestIndex(
  candidates: readonly { index: number; x: number; y: number }[],
  origin: { x: number; y: number }
): number | null {
  let nearest: number | null = null;
  let nearestDistance = Infinity;
  for (const candidate of candidates) {
    const dx = candidate.x - origin.x;
    const dy = candidate.y - origin.y;
    const distance = dx * dx + dy * dy;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = candidate.index;
    }
  }
  return nearest;
}
