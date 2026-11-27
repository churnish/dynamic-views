/**
 * Scroll preservation for Bases views
 * Simple scroll save/restore - no visibility manipulation
 */

import type { App, EventRef, WorkspaceLeaf } from 'obsidian';
import { getOwnerWindow } from '../utils/owner-window';

/** Runtime-only properties on WorkspaceLeaf not exposed in public types */
export interface LeafRuntimeProps {
  id?: string;
  parent?: unknown;
  /** Undocumented; getMostRecentLeaf() uses it to skip background tabs. */
  isVisible?: () => boolean;
}

/** Safely access runtime-only leaf properties */
export function getLeafProps(
  leaf: WorkspaceLeaf | null | undefined
): LeafRuntimeProps {
  if (!leaf) return {};
  return leaf;
}

export interface ScrollPreservationConfig {
  leafId: string;
  scrollEl: HTMLElement;
  registerEvent: (event: EventRef) => void;
  register: (cleanup: () => void) => void;
  app: App;
}

export class ScrollPreservation {
  /** Only matched against active-leaf-change: every embed in a note resolves the note's leaf, so a position keyed by it would be shared between them. */
  private leafId: string;
  private scrollEl: HTMLElement;
  private app: App;
  private scrollHandler: () => void;
  /** This view's own saved position, 0 when none. Per instance: each instance owns one scroller and dies with its view, so nothing outlives it to share. */
  private savedScrollTop = 0;

  constructor(config: ScrollPreservationConfig) {
    if (!config.leafId || config.leafId.length === 0) {
      throw new Error('ScrollPreservation: leafId cannot be empty');
    }
    this.leafId = config.leafId;
    this.scrollEl = config.scrollEl;
    this.app = config.app;

    // Setup active-leaf-change handler
    config.registerEvent(
      config.app.workspace.on('active-leaf-change', (leaf) => {
        const leafId = getLeafProps(leaf).id;
        // Guard: skip if leaf has no id (transitional state)
        if (!leafId) return;

        if (leafId === this.leafId) {
          this.handleSwitchTo();
        } else {
          this.handleSwitchAway(leaf);
        }
      })
    );

    // Setup scroll tracking
    this.scrollHandler = this.createScrollHandler();
    this.scrollEl.addEventListener('scroll', this.scrollHandler, {
      passive: true,
    });
    config.register(() => {
      this.scrollEl.removeEventListener('scroll', this.scrollHandler);
    });
  }

  /** Restore scroll position from saved state */
  private restore(): void {
    if (!this.scrollEl.isConnected) return;
    if (this.savedScrollTop > 0) {
      this.scrollEl.scrollTop = this.savedScrollTop;
    }
  }

  private handleSwitchTo(): void {
    this.restore();
  }

  private handleSwitchAway(newLeaf: WorkspaceLeaf | null): void {
    if (!this.scrollEl.isConnected) return;

    // Get this view's leaf - abort if not found (view may be destroyed)
    const thisLeaf = this.app.workspace.getLeafById(this.leafId);
    if (!thisLeaf) return;

    // Compare parent containers to detect same-pane tab switches
    const thisParent = getLeafProps(thisLeaf).parent;
    const newParent = getLeafProps(newLeaf).parent;

    // Only save for same-pane switches
    if (thisParent !== newParent) return;

    // Don't save when container collapsed or has no scrollable content
    if (!this.hasScrollableContent()) return;

    const currentScroll = this.scrollEl.scrollTop;
    if (currentScroll > 0) {
      this.savedScrollTop = currentScroll;
    }
  }

  /** Whether the scroller holds content taller than itself — false while collapsed (0 tall) or with nothing to scroll. */
  private hasScrollableContent(): boolean {
    const { scrollHeight, clientHeight } = this.scrollEl;
    return scrollHeight > 0 && scrollHeight > clientHeight;
  }

  private createScrollHandler(): () => void {
    let scheduled = false;
    return () => {
      if (scheduled) return;
      scheduled = true;
      getOwnerWindow(this.scrollEl).requestAnimationFrame(() => {
        scheduled = false;
        if (!this.scrollEl.isConnected) return;

        // Don't save when container collapsed or has no scrollable content
        if (!this.hasScrollableContent()) return;

        this.savedScrollTop = this.scrollEl.scrollTop;
      });
    };
  }

  /** Restore scroll position after render */
  restoreAfterRender(): void {
    this.restore();
  }

  /** Save where the pane is now — for a full render that has just placed it. The scroll handler saves only a frame after a scroll event, so an update replayed in the same task would otherwise restore the position from before the render. */
  recordCurrentPosition(): void {
    this.savedScrollTop = this.scrollEl.scrollTop;
  }

  /** Clear saved scroll position (for intentional scroll-to-top) */
  clearSavedPosition(): void {
    this.savedScrollTop = 0;
  }

  /** Clean up on view unload */
  cleanup(): void {
    this.savedScrollTop = 0;
  }
}
