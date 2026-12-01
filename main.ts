import {
  Plugin,
  Notice,
  TFile,
  TFolder,
  PaneType,
  stringifyYaml,
  type BasesViewConfig,
  type BasesViewFactory,
  type MenuItem,
} from 'obsidian';
import { PersistenceManager } from './src/persistence';
import {
  VALID_IMAGE_EXTENSIONS,
  CARD_VIEWS,
  HELP_URL,
  PLUGIN_SETTINGS_CHANGE,
} from './src/constants';
import type { ViewKind } from './src/types';
import { getAvailableBasePath } from './src/core/file';
import { getBasesViewOptions } from './src/core/settings-schema';
import {
  applyDisplayStyles,
  clearDisplayStyles,
} from './src/core/display-styles';
import {
  applyViewConfigPatch,
  planViewConfigRepair,
} from './src/bases/view-config-repair';
import { CardViewShared } from './src/bases/card-view-shared';
import { DynamicViewsGridView } from './src/bases/grid-view';
import { DynamicViewsMasonryView } from './src/bases/masonry-view';
import { rebuildStaleCardViews } from './src/bases/stale-views';
import { DynamicViewsSettingTab } from './src/plugin-settings';
import {
  initStatusProbe,
  cleanupStatusProbe,
} from './src/core/multi-image/preload';
import {
  publishColorScales,
  clearColorScales,
} from './src/core/color-scale-probe';
import {
  openRandomFile,
  toggleShuffleActiveView,
  getActiveBasesView,
} from './src/core/randomize';
import { getPaneType, openUrlInPane } from './src/core/pane-target';
import {
  clearContentCaches,
  invalidateContentCacheForFile,
  invalidateImageResultsForFile,
  invalidateImageResultsReferencing,
} from './src/core/content-loader';
import { installDropTextPatch } from './src/core/drag';
import {
  invalidateCacheForFile,
  initAspectRatioPersistence,
  flushAspectRatioPersistence,
  resetBrokenImageUrls,
} from './src/core/image-loader';
import { getNotebookNavigatorAPI } from './src/core/notebook-navigator';
import { closeAllViewers } from './src/core/image-viewer';
import { removePendingHolders } from './src/core/pending-picture';
import { pruneGroupFolds } from './src/core/group-fold-store';

/** The class behind each card view, keyed like CARD_VIEWS — kept here because src/constants.ts sits below the views that import it. */
const CARD_VIEW_FACTORIES: Record<ViewKind, BasesViewFactory> = {
  grid: (controller, scrollEl) =>
    new DynamicViewsGridView(controller, scrollEl),
  masonry: (controller, scrollEl) =>
    new DynamicViewsMasonryView(controller, scrollEl),
};

/**
 * Move menu items Notebook Navigator appended near the bottom of a folder menu into its creation group.
 *
 * Obsidian's Menu.addItem pushes to items[] before calling the callback, so every item is in the array when the last callback runs. Splices synchronously — before the menu is shown. Uses undocumented MenuItem.menu and Menu.items (stable since 1.0).
 */
function moveIntoCreationGroup(item: MenuItem, added: MenuItem[]): void {
  const menu = item.menu;
  if (!menu) return;
  const items = menu.items;
  for (const a of added) {
    const idx = items.indexOf(a);
    if (idx >= 0) items.splice(idx, 1);
  }
  const firstSep = items.findIndex((i) => !('titleEl' in i));
  if (firstSep >= 0) {
    items.splice(firstSep, 0, ...added);
  }
}

/** Whether a vault file is one of the image formats cards show. */
function isImageFile(file: TFile): boolean {
  return VALID_IMAGE_EXTENSIONS.includes(file.extension.toLowerCase());
}

export default class DynamicViews extends Plugin {
  persistenceManager: PersistenceManager;
  /** Tracks which NN API instance we registered menus with */
  private nnRegisteredApi: unknown = null;
  /** Disposer for the folder menu registered against `nnRegisteredApi` */
  private nnMenuDispose: (() => void) | null = null;

  async onload() {
    initStatusProbe();
    resetBrokenImageUrls();
    // Two closure stores, no I/O — the store hydrates lazily on first read
    initAspectRatioPersistence({
      // loadLocalStorage is typed `any` — narrow at the boundary, the store validates the shape itself
      load: () =>
        this.app.loadLocalStorage('dynamic-views-aspect-ratios') as unknown,
      save: (data) =>
        this.app.saveLocalStorage('dynamic-views-aspect-ratios', data),
    });
    this.register(installDropTextPatch(this.app));
    this.persistenceManager = new PersistenceManager(this);
    await this.persistenceManager.load();

    // Targets every open document, not just the main window: Obsidian mirrors main-body classes and inline styles into popouts only at the next microtask (measured), so a main-only write would leave an already-open popout view measuring stale styles in the same task. The mirror is what styles a popout opened later.
    applyDisplayStyles(
      this.getAllDocuments(),
      this.persistenceManager.getPluginSettings()
    );
    // Registered before any view exists (before registerBasesView below), so Events.trigger, which calls listeners in registration order (Obsidian 1.14.2), calls this listener before every view's own — a view's synchronous re-clip would otherwise measure the previous styles.
    this.registerEvent(
      this.app.workspace.on(PLUGIN_SETTINGS_CHANGE, (changedKeys) =>
        applyDisplayStyles(
          this.getAllDocuments(),
          this.persistenceManager.getPluginSettings(),
          changedKeys
        )
      )
    );

    // The other theme's color values the over-image cards read (see color-scale-probe.ts). The main document only: Obsidian's body mirror carries them into every popout.
    publishColorScales(document);
    // Fires after the new stylesheet is applied, so the re-read sees the incoming theme's values — measured across a real theme switch. It also fires twice per switch, which is why this stays a small fixed write (see publishColorScales) and nothing more.
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        publishColorScales(document);
      })
    );
    // An accent change fires no css-change, so without this Accent text on a veil card in the other theme (a dark veil in light mode, a light veil in dark mode) keeps the old accent. config-changed fires with accentColor after Obsidian wrote the new --accent-h/s/l, so a dark probe read here returns the new value (measured); the light probe's --color-accent resolves from the same --accent-h/s/l.
    this.registerEvent(
      this.app.vault.on('config-changed', (key) => {
        if (key === 'accentColor') publishColorScales(document);
      })
    );

    // Register settings tab
    this.addSettingTab(new DynamicViewsSettingTab(this.app, this));

    // Register Bases views
    for (const view of Object.values(CARD_VIEWS)) {
      this.registerBasesView(view.type, {
        name: view.label,
        icon: view.icon,
        factory: CARD_VIEW_FACTORIES[view.kind],
        options: (config: BasesViewConfig) =>
          getBasesViewOptions(view.kind, config, this.persistenceManager),
      });
    }

    // Skips a pointless walk at a normal app start, where community plugins load before the layout exists, so no Grid or Masonry view can predate this module; any later load (reload, Lazy Plugins delay) subscribes below.
    if (this.app.workspace.layoutReady) {
      // Rebuilds on the first `changed` after load rather than inside onload itself, because Obsidian only inserts the plugin stylesheet after onload resolves (loadPlugin: load() then loadCSS()), and enablePlugin fires `changed` after that — rebuilding earlier renders a view unstyled. Measured order: stylesheet inserted 953ms, changed 996ms; the disable's own changed (893ms) fires before this module even exists. A different plugin's changed landing in that gap would still rebuild early, but every Obsidian path toggles plugins one at a time, so the window stays unguarded.
      const firstChangeAfterLoad = this.app.plugins?.on?.('changed', () => {
        this.app.plugins?.offref?.(firstChangeAfterLoad);
        rebuildStaleCardViews(this.app);
      });
      if (firstChangeAfterLoad) this.registerEvent(firstChangeAfterLoad);
    }

    // TEMP DEBUG — kept intentionally for ongoing mount ordering work.
    // Console: __slowMount() / __slowMount(false). Auditors: ignore.
    // Kept in vault-scoped localStorage rather than data.json: it survives restarts on this device without syncing to others
    CardViewShared.debugSlowMount =
      this.app.loadLocalStorage('dynamic-views-slow-mount') === true;
    this.app.__slowMount = (on = true) => {
      CardViewShared.debugSlowMount = on;
      this.app.saveLocalStorage('dynamic-views-slow-mount', on ? true : null);
      return on ? 'ON for every card view, kept across restarts' : 'OFF';
    };

    // Add ribbon icons
    for (const view of Object.values(CARD_VIEWS)) {
      this.addRibbonIcon(
        view.icon,
        `Create new ${view.label} base`,
        async (evt: MouseEvent) => {
          await this.createBaseFile(view.kind, getPaneType(evt, false));
        }
      );
    }

    this.addRibbonIcon('shuffle', 'Shuffle base', () =>
      this.shuffleActiveBase()
    );

    this.addRibbonIcon(
      'dices',
      'Open random file from base',
      (evt: MouseEvent) => this.openRandomFileFromBase(evt)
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
        if (!checking) void this.openRandomFileFromBase(null);
        return true;
      },
    });

    this.addCommand({
      id: 'shuffle-base',
      name: 'Shuffle base',
      icon: 'shuffle',
      checkCallback: (checking) => {
        if (!getActiveBasesView(this.app)) return false;
        if (!checking) this.shuffleActiveBase();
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
      id: 'open-help',
      name: 'Open help',
      icon: 'lucide-circle-help',
      // Web viewer when it takes external links, like a card's URL button
      callback: () => openUrlInPane(this.app, HELP_URL, 'tab', window),
    });

    for (const view of Object.values(CARD_VIEWS)) {
      this.addCommand({
        // create-grid-base, create-masonry-base — ids users' hotkeys are bound to
        id: `create-${view.kind}-base`,
        name: `Create new ${view.label} base`,
        icon: view.icon,
        callback: async () => {
          await this.createBaseFile(view.kind, false);
        },
      });
    }

    // Every modified file drops its content caches, read from its old contents; an image also drops its metadata and the results of notes embedding it (#17)
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file instanceof TFile) {
          invalidateContentCacheForFile(file);
          if (isImageFile(file)) {
            invalidateCacheForFile(file.path);
            // Notes embedding this image cache its resource URL under THEIR files — the line above cannot reach those entries
            invalidateImageResultsReferencing(file.path);
          }
        }
      })
    );

    // The content caches are keyed by TFile and held in strong Maps, so a deleted file stays resident — and its entries stay servable — until something drops them by hand.
    this.registerEvent(
      this.app.vault.on('delete', (file) => {
        if (file instanceof TFile) {
          invalidateContentCacheForFile(file);
          // Notes embedding the image cache its URL, and a load of that URL while the image is gone marks it broken for good — so a sync client's delete-then-create would leave those notes showing nothing
          if (isImageFile(file)) invalidateImageResultsReferencing(file.path);
        }
      })
    );

    // The other half of a sync client's delete-then-create: image loads still in flight from the gap lose their promotion, and any result holding a URL for the path is dropped. Registered once the layout is ready, since the vault fires create for every existing file while it loads.
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(
        this.app.vault.on('create', (file) => {
          if (file instanceof TFile && isImageFile(file)) {
            invalidateImageResultsReferencing(file.path);
          }
        })
      );
    });

    // Not redundant with identity keying: image embeds resolve through getFirstLinkpathDest(link, sourcePath), so a MOVE leaves the note's own surviving cache entry holding URLs resolved against the old folder.
    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        if (!(file instanceof TFile)) return;
        invalidateImageResultsForFile(file);
        if (isImageFile(file)) {
          // A renamed image is a delete at the old path and a create at the new one: notes embedding the old path hold its URL, and a note whose embed named nothing may now resolve to the new name
          invalidateImageResultsReferencing(oldPath);
          invalidateImageResultsReferencing(file.path);
        }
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
          // Already decoded: Obsidian's getObsidianUrl encodes the path exactly once, and searchParams decodes it once — decoding again throws on a literal % and turns a name's own %20 into a space
          const filePath = url.searchParams.get('file');

          if (filePath) {
            // getObsidianUrl strips the extension only for Markdown files, so a non-Markdown drop (an image, a PDF, a .base) needs the path as given
            const file =
              this.app.vault.getAbstractFileByPath(filePath + '.md') ??
              this.app.vault.getAbstractFileByPath(filePath);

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

        for (const view of Object.values(CARD_VIEWS)) {
          menu.addItem((item) =>
            item
              .setTitle(`New ${view.label} base`)
              .setIcon(view.icon)
              .setSection('action-primary')
              .onClick(async () => {
                await this.createBaseFile(view.kind, false, file.path);
              })
          );
        }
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
   * Create a `.base` carrying one Grid or Masonry view and open it.
   *
   * The file is written complete rather than create-then-save:
   * `planViewConfigRepair()` plans the same initialization `repairConfig()`
   * would otherwise apply on the new view's first visible render — the title
   * seed and the saved template's gap-fill — and `applyViewConfigPatch()`
   * folds that patch into the view object before it is serialized. One write
   * instead of two, and no first-render `config.set()` burst: every live
   * instance of a `![[…]]` embed that renders the new view would otherwise
   * initialize and save its own copy.
   */
  async createBaseFile(
    kind: ViewKind,
    paneType: PaneType | boolean,
    folderPath?: string
  ) {
    const { type, label } = CARD_VIEWS[kind];
    try {
      if (!folderPath) {
        const activeFile = this.app.workspace.getActiveFile();
        folderPath = this.app.fileManager.getNewFileParent(
          activeFile?.path ?? ''
        ).path;
      }
      const filePath = getAvailableBasePath(this.app, folderPath, 'Untitled');
      // Planned over the view's data alone: type and name are Bases' own properties, never part of the record repairConfig() repairs
      // Starts as { newView: true } rather than {} so the stamp keeps its slot right after `name` in the written YAML — the repair only reassigns an existing key, where an added one is appended last
      const data: Record<string, unknown> = { newView: true };
      // minimumColumns is deliberately left for the gap-fill below to decide: a later layout switch carries over the value the view was showing (CardViewShared.repairConfig), so there is nothing to pin at creation — a template naming it still governs it, the repair converting minimumColumns 1|2 to one|two.
      applyViewConfigPatch(
        data,
        planViewConfigRepair(
          data,
          kind,
          this.persistenceManager.getSettingsTemplate(kind)
        )
      );
      const content = stringifyYaml({
        views: [{ type, name: label, ...data }],
      });

      const file = await this.app.vault.create(filePath, content);

      const leaf = this.app.workspace.getLeaf(paneType);
      await leaf.openFile(file, { eState: { rename: 'all' } });
    } catch (error) {
      new Notice('Failed to create file');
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

      const views = Object.values(CARD_VIEWS);
      const added: MenuItem[] = [];
      for (const view of views) {
        addItem((item) => {
          item
            .setTitle(`New ${view.label} base`)
            .setIcon(view.icon)
            .onClick(async () => {
              await this.createBaseFile(view.kind, false, folder.path);
            });
          added.push(item);
          // NN's extension API appends items near the bottom of the menu, so
          // once the last one is in, move them all before the first separator
          if (added.length === views.length) moveIntoCreationGroup(item, added);
        });
      }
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
    const view = this.app.workspace.getMostRecentLeaf()?.view.controller?.view;
    if (!(
      view instanceof DynamicViewsGridView ||
      view instanceof DynamicViewsMasonryView
    )) {
      return null;
    }
    return view.isGrouped ? view : null;
  }

  getAllPopoutDocuments(): Document[] {
    return (
      this.app.workspace.floatingSplit?.children.map((popout) => popout.doc) ??
      []
    );
  }

  /** The main window's document and every popout's, for work that spans all windows with no element to derive a document from. */
  private getAllDocuments(): Document[] {
    return [document, ...this.getAllPopoutDocuments()];
  }

  /** Shuffle the active base — the ribbon icon and the command share it. */
  private shuffleActiveBase(): void {
    closeAllViewers();
    toggleShuffleActiveView(this.app);
  }

  /** Open a random file from the active base — the ribbon icon passes its click for pane targeting, the command passes null. */
  private async openRandomFileFromBase(evt: MouseEvent | null): Promise<void> {
    closeAllViewers();
    const openInNewTab =
      this.persistenceManager.getPluginSettings().openRandomFileInNewTab;
    await openRandomFile(this.app, evt, openInNewTab);
  }

  onunload() {
    delete this.app.__slowMount;

    clearColorScales(document);
    clearDisplayStyles(this.getAllDocuments());
    // Open views outlive onunload (stale-views.ts), so this also stops them parking again
    removePendingHolders(this.getAllDocuments());

    clearContentCaches();
    cleanupStatusProbe();
    resetBrokenImageUrls();
    flushAspectRatioPersistence();
  }
}
