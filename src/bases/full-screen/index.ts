/**
 * Phone full screen for card views. Mounts only on a phone with Obsidian's own Full screen on and the plugin's Full screen setting on.
 */

import { FullScreenController, type FullScreenWorkspace } from './controller';
import type { MobileNavigation } from './system-chrome';

export { FullScreenController };

/** Null when the leaf's `.view-content` or the navbar is missing: on Android `.mobile-navbar` can be absent when the view is built, so the caller tries again later. */
export function createFullScreenController(
  scrollEl: HTMLElement,
  containerEl: HTMLElement,
  plugin: {
    app: {
      workspace: FullScreenWorkspace;
      mobileNavbar: MobileNavigation | null;
    };
    persistenceManager: {
      getPluginSettings(): { fullScreen: boolean };
    };
  },
  register: (cleanup: () => void) => void
): FullScreenController | null {
  const viewContent = scrollEl.closest<HTMLElement>('.view-content');
  const navbar =
    scrollEl.ownerDocument.querySelector<HTMLElement>('.mobile-navbar');
  if (!viewContent || !navbar) return null;

  const controller = new FullScreenController(
    { scrollEl, container: containerEl, viewContent, navbar },
    plugin.app.workspace,
    plugin.app.mobileNavbar
  );
  if (plugin.persistenceManager.getPluginSettings().fullScreen)
    controller.mount();
  // Unmounting also ends the controller's active-leaf-change listener
  register(() => controller.unmount());
  return controller;
}
