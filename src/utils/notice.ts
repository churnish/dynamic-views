/** Notice creation with the container re-attach workaround every background-action Notice needs. */

import { Notice } from 'obsidian';

/**
 * Create a Notice, re-attaching its container if Obsidian left it detached.
 *
 * Obsidian caches the notice container per window but does not clear the
 * cache when the container is detached after the last notice fades, so a
 * Notice created while the container sits in that state is built and never
 * painted. Re-attaching the (now-empty) cached container to the window's
 * document body fixes it for this Notice and every later one in the window.
 */
export function showNotice(
  message: string | DocumentFragment,
  duration?: number
): Notice {
  const notice = new Notice(message, duration);
  const container = notice.containerEl?.parentElement;
  if (container && !container.isConnected) {
    activeWindow.document.body.appendChild(container);
  }
  return notice;
}
