import {
  Plugin,
  Notice,
  QueryController,
  TFile,
  TFolder,
  PaneType,
  stringifyYaml,
  type BasesViewConfig,
  type MenuItem,
} from 'obsidian';
import { PersistenceManager } from './src/persistence';
import {
  VALID_IMAGE_EXTENSIONS,
  GRID_VIEW_TYPE,
  MASONRY_VIEW_TYPE,
  isCardViewType,
} from './src/constants';
import { getAvailableBasePath } from './src/core/file';
import { getBasesViewOptions } from './src/core/settings-schema';
import { DynamicViewsGridView } from './src/bases/grid-view';
import { DynamicViewsMasonryView } from './src/bases/masonry-view';
import { rebuildStaleCardViews } from './src/bases/stale-card-views';
import { DynamicViewsSettingTab } from './src/plugin-settings';
import {
  initImageCaches,
  cleanupImageCaches,
  setDocumentProvider,
} from './src/core/slideshow';
import {
  publishColorScales,
  clearColorScales,
} from './src/core/color-scale-probe';
import {
  openRandomFile,
  toggleShuffleActiveView,
  getActiveBasesView,
} from './src/core/randomize';
import { getPaneType } from './src/core/pane-target';
import {
  clearInFlightLoads,
  invalidateContentCacheForFile,
  invalidateImageResultsForFile,
  invalidateImageResultsReferencing,
} from './src/core/content-loader';
import { evictWidthCacheForFile } from './src/core/property-measure';
import { installDropTextPatch } from './src/core/drag';
import {
  invalidateCacheForFile,
  initAspectRatioPersistence,
  flushAspectRatioPersistence,
} from './src/core/image-loader';
import { getNotebookNavigatorAPI } from './src/core/notebook-navigator';
import { closeAllViewers } from './src/core/image-viewer';
import { getOwnerWindow } from './src/utils/owner-window';
import { pruneGroupFolds } from './src/core/group-fold-store';

/** Undocumented Bases view shape — used only by __slowMount debug utility */
interface DebugBasesView {
  controller?: {
    view?: {
      virtualItems?: unknown[];
      debugSlowMount?: boolean;
    };
  };
}

// Plugin/feature names (proper nouns, not subject to sentence case)
const GRID = 'Grid';
const MASONRY = 'Masonry';
const NEW_GRID_BASE = 'New Grid base';
const NEW_MASONRY_BASE = 'New Masonry base';

export default class DynamicViews extends Plugin {
  persistenceManager: PersistenceManager;
  /** Tracks which NN API instance we registered menus with */
  private nnRegisteredApi: unknown = null;
  /** Disposer for the folder menu registered against `nnRegisteredApi` */
  private nnMenuDispose: (() => void) | null = null;

  async onload() {
    initImageCaches();
    // Two closure stores, no I/O — the store hydrates lazily on first read
    initAspectRatioPersistence({
      // loadLocalStorage is typed `any` — narrow at the boundary, the store validates the shape itself
      load: () =>
        this.app.loadLocalStorage('dynamic-views-aspect-ratios') as unknown,
      save: (data) =>
        this.app.saveLocalStorage('dynamic-views-aspect-ratios', data),
    });
    setDocumentProvider(() => [document, ...this.getAllPopoutDocuments()]);
    this.register(installDropTextPatch(this.app));
    this.persistenceManager = new PersistenceManager(this);
    await this.persistenceManager.load();

    // Both --color-base-* scales, captured for the over-image text colours. A
    // dark veil wants light ink whichever mode the app is in, so the rungs it
    // reads belong to whichever scale is not currently live.
    publishColorScales([document, ...this.getAllPopoutDocuments()]);
    // Fires after the new stylesheet is applied, so the re-read sees the incoming
    // theme's scale — measured across a real theme switch. It also fires twice
    // per switch, which is why this stays a four-property write and nothing more.
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        publishColorScales([document, ...this.getAllPopoutDocuments()]);
      })
    );

    // Register settings tab
    this.addSettingTab(new DynamicViewsSettingTab(this.app, this));

    // Register Bases views
    // Note: Named "Grid" to differentiate from built-in Bases "Cards" view
    this.registerBasesView(GRID_VIEW_TYPE, {
      name: 'Grid',
      icon: 'lucide-grid-2x-2',
      factory: (controller: QueryController, scrollEl: HTMLElement) =>
        new DynamicViewsGridView(controller, scrollEl),
      options: (config: BasesViewConfig) =>
        getBasesViewOptions('grid', config, this.persistenceManager),
    });

    this.registerBasesView(MASONRY_VIEW_TYPE, {
      name: 'Masonry',
      icon: 'panels-right-bottom',
      factory: (controller: QueryController, scrollEl: HTMLElement) =>
        new DynamicViewsMasonryView(controller, scrollEl),
      options: (config: BasesViewConfig) =>
        getBasesViewOptions('masonry', config, this.persistenceManager),
    });

    // Skips a pointless walk at a normal app start, where community plugins load before the layout exists, so no Grid or Masonry view can predate this module; any later load (reload, Lazy Plugins delay) subscribes below.
    if (this.app.workspace.layoutReady) {
      // Rebuilds on the first `changed` after load rather than inside onload itself, because Obsidian only inserts the plugin stylesheet after onload resolves (loadPlugin: load() then loadCSS()), and enablePlugin fires `changed` after that — rebuilding earlier renders a view unstyled. Measured order: stylesheet inserted 953ms, changed 996ms; the disable's own changed (893ms) fires before this module even exists. A different plugin's changed landing in that gap would still rebuild early, but every Obsidian path toggles plugins one at a time, so the window stays unguarded.
      const firstChangeAfterLoad = this.app.plugins?.on?.('changed', () => {
        this.app.plugins?.offref?.(firstChangeAfterLoad);
        rebuildStaleCardViews(this.app);
      });
      if (firstChangeAfterLoad) this.registerEvent(firstChangeAfterLoad);
    }

    // Notify Style Settings to parse our CSS (applies stored class-select values).
    this.app.workspace.trigger('parse-style-settings');

    // TEMP DEBUG — kept intentionally for ongoing mount ordering work.
    // Console: __slowMount() / __slowMount(false). Auditors: ignore.
    this.app.__slowMount = (on = true) => {
      let count = 0;
      for (const leaf of this.app.workspace.getLeavesOfType('bases')) {
        const view = (leaf.view as unknown as DebugBasesView).controller?.view;
        if (view && view.virtualItems && view.virtualItems.length > 0) {
          view.debugSlowMount = on;
          count++;
        }
      }
      return count
        ? `${on ? 'ON' : 'OFF'} for ${count} view(s)`
        : 'No views found';
    };

    // Add ribbon icons
    this.addRibbonIcon(
      'lucide-grid-2x-2',
      `Create new ${GRID} base`,
      async (evt: MouseEvent) => {
        await this.createBaseFile(
          GRID_VIEW_TYPE,
          'Grid',
          getPaneType(evt, false)
        );
      }
    );

    this.addRibbonIcon(
      'panels-right-bottom',
      `Create new ${MASONRY} base`,
      async (evt: MouseEvent) => {
        await this.createBaseFile(
          MASONRY_VIEW_TYPE,
          'Masonry',
          getPaneType(evt, false)
        );
      }
    );

    this.addRibbonIcon('shuffle', 'Shuffle base', () => {
      closeAllViewers();
      toggleShuffleActiveView(this.app);
    });

    this.addRibbonIcon(
      'dices',
      'Open random file from base',
      async (evt: MouseEvent) => {
        closeAllViewers();
        const openInNewTab =
          this.persistenceManager.getPluginSettings().openRandomInNewTab;
        await openRandomFile(this.app, evt, openInNewTab);
      }
    );

    // Add commands for Random and Shuffle
    // checkCallback rather than callback so the palette hides these without an
    // active Bases view (#434). The ribbon icons still call the same functions
    // unconditionally and surface the "no active view" notice themselves.
    this.addCommand({
      id: 'open-random-file',
      name: 'Open random file from base',
      icon: 'dices',
      checkCallback: (checking) => {
        if (!getActiveBasesView(this.app)) return false;
        if (!checking) {
          closeAllViewers();
          const openInNewTab =
            this.persistenceManager.getPluginSettings().openRandomInNewTab;
          void openRandomFile(this.app, null, openInNewTab);
        }
        return true;
      },
    });

    this.addCommand({
      id: 'shuffle-base',
      name: 'Shuffle base',
      icon: 'shuffle',
      checkCallback: (checking) => {
        if (!getActiveBasesView(this.app)) return false;
        if (!checking) {
          closeAllViewers();
          toggleShuffleActiveView(this.app);
        }
        return true;
      },
    });

    this.addCommand({
      id: 'fold-groups',
      name: 'Fold all groups',
      icon: 'lucide-minimize-2',
      checkCallback: (checking) => {
        const view = this.getActiveDynamicViewsGroupedView();
        if (!view) return false;
        if (!checking) view.foldAllGroups();
        return true;
      },
    });

    this.addCommand({
      id: 'unfold-groups',
      name: 'Unfold all groups',
      icon: 'lucide-maximize-2',
      checkCallback: (checking) => {
        const view = this.getActiveDynamicViewsGroupedView();
        if (!view) return false;
        if (!checking) view.unfoldAllGroups();
        return true;
      },
    });

    this.addCommand({
      id: 'create-grid-base',
      name: `Create new ${GRID} base`,
      icon: 'lucide-grid-2x-2',
      callback: async () => {
        await this.createBaseFile(GRID_VIEW_TYPE, 'Grid', false);
      },
    });

    this.addCommand({
      id: 'create-masonry-base',
      name: `Create new ${MASONRY} base`,
      icon: 'panels-right-bottom',
      callback: async () => {
        await this.createBaseFile(MASONRY_VIEW_TYPE, 'Masonry', false);
      },
    });

    // Invalidate image metadata cache when vault files are modified (#17)
    // Only invalidate for image files to avoid unnecessary cache clears
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file instanceof TFile) {
          invalidateContentCacheForFile(file);
          // Property values moved, so the widths measured from them are stale
          evictWidthCacheForFile(file);
          const ext = file.extension.toLowerCase();
          if (VALID_IMAGE_EXTENSIONS.includes(ext)) {
            invalidateCacheForFile(file.path);
            // Notes embedding this image cache its resource URL under THEIR files — the line above cannot reach those entries
            invalidateImageResultsReferencing(file.path);
          }
        }
      })
    );

    // The content and width caches are keyed by TFile and held in strong Maps, so a deleted file stays resident — and its entries stay servable — until something drops them by hand.
    this.registerEvent(
      this.app.vault.on('delete', (file) => {
        if (file instanceof TFile) {
          invalidateContentCacheForFile(file);
          evictWidthCacheForFile(file);
        }
      })
    );

    // Not redundant with identity keying: image embeds resolve through getFirstLinkpathDest(link, sourcePath), so a MOVE leaves the note's own surviving cache entry holding URLs resolved against the old folder.
    this.registerEvent(
      this.app.vault.on('rename', (file) => {
        if (file instanceof TFile) invalidateImageResultsForFile(file);
      })
    );

    // Handle editor-drop events for plugin cards
    this.registerEvent(
      this.app.workspace.on('editor-drop', (evt, editor, view) => {
        // Another handler already claimed this drop — don't double-handle it.
        if (evt.defaultPrevented) return;

        const data = evt.dataTransfer?.getData('text/plain');

        // Check if it's an obsidian:// URI from our plugin
        if (data && data.startsWith('obsidian://open?vault=')) {
          // Extract file path from URI
          const url = new URL(data);
          const filePath = url.searchParams.get('file');

          if (filePath) {
            // Decode path and get TFile object
            const decodedPath = decodeURIComponent(filePath);
            const file = this.app.vault.getAbstractFileByPath(
              decodedPath + '.md'
            );

            if (file instanceof TFile) {
              // Generate link respecting user's link format settings
              const sourcePath = view.file?.path || '';
              const link = this.app.fileManager.generateMarkdownLink(
                file,
                sourcePath
              );

              // Insert link at cursor position
              editor.replaceSelection(link);

              // Prevent default behavior
              evt.preventDefault();
            }
          }
        }
      })
    );

    // Add "New Grid/Masonry base" to folder context menus
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFolder)) return;
        if (!this.persistenceManager.getPluginSettings().folderCommands) return;

        menu.addItem((item) =>
          item
            .setTitle(NEW_GRID_BASE)
            .setIcon('lucide-grid-2x-2')
            .setSection('action-primary')
            .onClick(async () => {
              await this.createBaseFile(
                GRID_VIEW_TYPE,
                'Grid',
                false,
                file.path
              );
            })
        );

        menu.addItem((item) =>
          item
            .setTitle(NEW_MASONRY_BASE)
            .setIcon('panels-right-bottom')
            .setSection('action-primary')
            .onClick(async () => {
              await this.createBaseFile(
                MASONRY_VIEW_TYPE,
                'Masonry',
                false,
                file.path
              );
            })
        );
      })
    );

    // Register folder context menus in Notebook Navigator.
    // NN's async onload may not have finished by onLayoutReady, and NN may be
    // installed or enabled later in the session — the plugin registry's
    // `changed` event covers both without polling. It fires for every plugin
    // toggle in the vault; the API identity check makes repeat calls no-ops.
    this.app.workspace.onLayoutReady(() => {
      // Layout-ready, not onload: the sweep asks the vault whether each stored
      // path still resolves, which needs the file index populated.
      pruneGroupFolds(this.app);
      this.register(() => this.disposeNotebookNavigatorMenus());
      this.registerNotebookNavigatorMenus();
      // `app.plugins` is undocumented. Guard the subscription so a future
      // Obsidian that reshapes it degrades to startup-only registration
      // instead of throwing here. An unknown event name is already safe —
      // Obsidian's Events.on returns a ref without validating the name.
      const pluginsChanged = this.app.plugins?.on?.('changed', () => {
        this.registerNotebookNavigatorMenus();
      });
      if (pluginsChanged) this.registerEvent(pluginsChanged);
    });
  }

  /**
   * Create a `.base` carrying one card view and open it.
   *
   * The file is written deliberately incomplete — `newView: true` and nothing
   * else — because the first render is what runs `cleanUpBaseFile`, which seeds
   * the title and fills the view's gaps from the saved template. A caller that
   * creates a base without opening it standalone no longer misses that pass: it
   * runs against the config's own `.base` file, so an embed initializes itself.
   * Writing the file complete here is still the better option for such a caller,
   * since it spares the view a rewrite on its first render.
   */
  async createBaseFile(
    viewType: typeof GRID_VIEW_TYPE | typeof MASONRY_VIEW_TYPE,
    viewName: string,
    paneType: PaneType | boolean,
    folderPath?: string
  ) {
    try {
      if (!folderPath) {
        const activeFile = this.app.workspace.getActiveFile();
        folderPath = this.app.fileManager.getNewFileParent(
          activeFile?.path ?? ''
        ).path;
      }
      const filePath = getAvailableBasePath(this.app, folderPath, 'Untitled');
      // minimumColumns is deliberately absent: getMinimumColumnsDefault() gives
      // Grid 1 and Masonry 2, and an absent key re-resolves that on every view
      // type switch. Writing it pinned the creating type's value across a later
      // switch — a Grid base turned Masonry stayed at one column, overriding
      // Masonry's own default. Persisting across the switch was the stated point
      // of e847688; the reverse case is why it was given up.
      // A template still governs it: cleanUpBaseFile fills a new view's absent
      // keys from the template, converting minimumColumns 1|2 to one|two. An
      // absent key is now the only kind it fills, so writing one here would take
      // the template out of the picture as well.
      const content = stringifyYaml({
        views: [{ type: viewType, name: viewName, newView: true }],
      });

      await this.app.vault.create(filePath, content);

      const file = this.app.vault.getFileByPath(filePath);
      if (file) {
        const leaf = this.app.workspace.getLeaf(paneType);
        await leaf.openFile(file, { eState: { rename: 'all' } });
      }
    } catch (error) {
      new Notice(`Failed to create file.`);
      console.error('Base file creation failed:', error);
    }
  }

  /**
   * Register "New Grid/Masonry base" in Notebook Navigator folder menus.
   * Skips if already registered with the same API instance.
   * Re-registers when NN is disabled/re-enabled (new API instance).
   */
  private registerNotebookNavigatorMenus(): boolean {
    const nnApi = getNotebookNavigatorAPI(this.app);
    if (!nnApi) return false;
    if (nnApi === this.nnRegisteredApi) return true;
    // Disabling and re-enabling NN yields a fresh API object with a rebuilt
    // menu registry, so drop the previous registration before adding a new one
    // — otherwise repeated toggling accumulates stale disposers.
    this.disposeNotebookNavigatorMenus();
    this.nnRegisteredApi = nnApi;

    const dispose = nnApi.menus.registerFolderMenu(({ addItem, folder }) => {
      if (!this.persistenceManager.getPluginSettings().folderCommands) return;

      const added: MenuItem[] = [];
      addItem((item) => {
        item
          .setTitle(NEW_GRID_BASE)
          .setIcon('lucide-grid-2x-2')
          .onClick(async () => {
            await this.createBaseFile(
              GRID_VIEW_TYPE,
              'Grid',
              false,
              folder.path
            );
          });
        added.push(item);
      });
      addItem((item) => {
        item
          .setTitle(NEW_MASONRY_BASE)
          .setIcon('panels-right-bottom')
          .onClick(async () => {
            await this.createBaseFile(
              MASONRY_VIEW_TYPE,
              'Masonry',
              false,
              folder.path
            );
          });
        added.push(item);

        // NN's extension API appends items near the bottom of the menu.
        // Obsidian's Menu.addItem pushes to items[] before calling the
        // callback, so both items are in the array now. Splice them into
        // the creation group (before the first separator) synchronously
        // — before the menu is shown.
        // Uses undocumented MenuItem.menu and Menu.items (stable since 1.0).
        const menu = (item as MenuItem & { menu?: { items: MenuItem[] } }).menu;
        if (!menu) return;
        const items = menu.items as (MenuItem & { titleEl?: HTMLElement })[];
        for (const a of added) {
          const idx = items.indexOf(a);
          if (idx >= 0) items.splice(idx, 1);
        }
        const firstSep = items.findIndex((i) => !i.titleEl);
        if (firstSep >= 0) {
          items.splice(firstSep, 0, ...added);
        }
      });
    });

    this.nnMenuDispose = dispose;
    return true;
  }

  /**
   * Drop the current Notebook Navigator folder menu registration, if any.
   * The disposer may belong to an already-unloaded NN instance, so it can throw.
   */
  private disposeNotebookNavigatorMenus(): void {
    const dispose = this.nnMenuDispose;
    this.nnMenuDispose = null;
    if (!dispose) return;
    try {
      dispose();
    } catch (error) {
      console.warn('Notebook Navigator menu disposal failed:', error);
    }
  }

  private getActiveDynamicViewsGroupedView():
    DynamicViewsGridView | DynamicViewsMasonryView | null {
    const leaf = this.app.workspace.getMostRecentLeaf();
    if (!leaf) return null;
    const view = leaf.view as unknown as {
      controller?: {
        view?: DynamicViewsGridView | DynamicViewsMasonryView;
      };
    };
    const dynamicViewsView = view?.controller?.view;
    if (!dynamicViewsView) return null;
    if (isCardViewType(dynamicViewsView.type) && dynamicViewsView.isGrouped) {
      return dynamicViewsView;
    }
    return null;
  }

  /** Refresh card width debug badges (idempotent, live-updating via ResizeObserver) */
  debugWidths() {
    const ATTR = 'data-dynamic-views-debug-widths';
    // Collect documents from all windows (main + popouts)
    const docs = [document, ...this.getAllPopoutDocuments()];

    // Remove existing badges before reapplying (idempotent)
    docs.forEach((d) =>
      d.querySelectorAll(`[${ATTR}]`).forEach((badge) => {
        (badge as HTMLElement & { _ro?: ResizeObserver })._ro?.disconnect();
        badge.remove();
      })
    );

    let count = 0;
    docs.forEach((d) =>
      d.querySelectorAll('.dynamic-views .card').forEach((card) => {
        const badge = card.createDiv('dynamic-views-debug-width-badge');
        badge.setAttribute(ATTR, '');
        const update = () => {
          badge.textContent = `${(card as HTMLElement).offsetWidth}px`;
        };
        const win = getOwnerWindow(card);
        const ro = new win.ResizeObserver(update);
        ro.observe(card);
        (badge as HTMLElement & { _ro?: ResizeObserver })._ro = ro;
        update();
        count++;
      })
    );
    console.debug(`refreshed width badges (${count} cards)`);
  }

  getAllPopoutDocuments(): Document[] {
    const floating = (
      this.app.workspace as unknown as {
        floatingSplit?: { children: { doc: Document }[] };
      }
    ).floatingSplit?.children;
    return floating ? floating.map((w) => w.doc) : [];
  }

  onunload() {
    delete this.app.__slowMount;

    clearColorScales([document, ...this.getAllPopoutDocuments()]);

    clearInFlightLoads();
    cleanupImageCaches();
    flushAspectRatioPersistence();
  }
}
