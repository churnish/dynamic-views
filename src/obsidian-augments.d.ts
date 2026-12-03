/**
 * Obsidian module augmentations for undocumented APIs used by this plugin.
 */

import {
  App,
  TFile,
  Plugin,
  EventRef,
  KeymapContext,
  PluginManifest,
  PaneType,
  WorkspaceFloating,
  WorkspaceWindow,
} from 'obsidian';
import type {
  PLUGIN_SETTINGS_CHANGE,
  SETTINGS_TEMPLATE_CHANGE,
} from './constants';
import type { PluginSettings, ViewKind } from './types';

declare global {
  interface Window {
    /** Global Obsidian App instance (available at runtime in all Obsidian contexts) */
    app?: App;
  }

  /** TypeScript 5.9's DOM lib predates this option. Chrome 145, Safari 18.4 and Firefox 104 honor it; older engines ignore it. */
  interface FocusOptions {
    focusVisible?: boolean;
  }
}

declare module 'obsidian' {
  interface FileManager {
    /** Prompt user to rename a file (undocumented API) */
    promptForFileRename(file: TFile): Promise<void>;
  }
  interface App {
    /** Vault-local id that `loadLocalStorage`/`saveLocalStorage` prepend to every key they touch (undocumented API). Needed only to sweep those keys directly, which the documented pair cannot do. */
    appId: string;
    /** Registry of known frontmatter property types across the vault (undocumented API). `MetadataCache.getAllPropertyInfos()` is a deprecated shim that forwards to this and logs a deprecation warning on every call — route through here instead. */
    metadataTypeManager: {
      getAllProperties(): Record<string, { name?: string; widget?: string }>;
    };
    /** Open file with system default app (undocumented API) */
    openWithDefaultApp(path: string): void;
    /** Point every `img`, `audio`, `video` and `source` src under `el` that names a vault file at that file's resource path, resolved from `sourcePath`, and a desktop `file:///` src at the app's resource prefix (undocumented API, Obsidian 1.15.1). `HTMLValue.renderTo` calls it with `''` on the HTML it renders. */
    fixFileLinks(el: HTMLElement, sourcePath: string): void;
    /** Access installed plugins by ID (undocumented API) */
    plugins: {
      plugins: Record<string, Plugin | undefined>;
      /** Manifests for every installed plugin, enabled or not (undocumented API) */
      manifests: Record<string, PluginManifest | undefined>;
      /**
       * Enable an installed plugin by ID and persist it (undocumented API).
       * NEVER use bare `enablePlugin`: it loads the plugin without adding it to
       * `enabledPlugins` or requesting a config save, so the plugin silently
       * reverts to disabled on the next launch. Resolves false on failure and
       * never throws, surfacing its own Notice for load failures.
       */
      enablePluginAndSave(id: string): Promise<boolean>;
      /**
       * Fires (debounced) whenever any community plugin is enabled or disabled.
       * `Events.on` tolerates unknown event names, so if Obsidian ever drops
       * this event the listener silently never fires rather than throwing.
       */
      on(name: 'changed', callback: () => unknown): EventRef;
      /** Unsubscribe a listener registered via `on` (undocumented API, `Events.offref`). */
      offref(ref: EventRef): void;
    };
    /** Drag manager for file/link/folder drag operations (undocumented API) */
    dragManager: {
      dragFile(evt: DragEvent, file: TFile): unknown;
      dragLink(
        evt: DragEvent,
        linktext: string,
        sourcePath: string,
        title?: string,
        source?: string
      ): unknown;
      onDragStart(evt: DragEvent, dragData: unknown): void;
      /** Detaches the ghost, clears drag state and removes `is-grabbing` from body */
      onDragEnd(): void;
    };
    /** Settings pane controller (undocumented API) */
    setting?: {
      /** Navigate the open settings pane to a core or plugin tab; null when no such tab */
      openTabById?(id: string): { id: string } | null;
      /** Close the settings pane */
      close?(): void;
    };
    /** Debug: slow mount toggle for mount ordering work (temporary) */
    __slowMount?: (on?: boolean) => string;
    isMobile: boolean;
    /** Phone navigation (undocumented API, Obsidian 1.16.0); null on desktop. measured: `hideNavigation()` adds `is-hidden-nav` to the body, which hides the navbar and, with Native interface on, every native bar, and fades the status bar; `restoreNavigation(true)` reverses it. Markdown views hide and restore it as they scroll; Bases views never do. */
    mobileNavbar: {
      hideNavigation(): void;
      restoreNavigation(animate: boolean): void;
    } | null;
    internalPlugins: {
      plugins: Record<
        string,
        {
          enabled: boolean;
          instance?: {
            openGlobalSearch?: (query: string) => void;
            revealInFolder?: (file: unknown) => void;
          };
        }
      >;
      /** Returns the plugin's instance when enabled, else null (undocumented API) */
      getEnabledPluginById(id: 'webviewer'): {
        options?: { openExternalURLs?: boolean };
        openUrl?(
          url: string,
          leafType: PaneType | boolean,
          active?: boolean
        ): void;
      } | null;
      getEnabledPluginById(id: string): unknown;
    };
  }
  interface View {
    /** The query controller behind a Bases leaf's view (undocumented API). Declared on every view because the Bases leaf's view class is not exported; only a Bases leaf's view is known to carry it, so narrow the result before trusting it. */
    controller?: QueryController;
  }
  interface Vault {
    /** Reads an app setting from the vault's config, such as `focusNewTab` ("Always focus new tabs"). Undocumented — verified in 1.15.1. */
    getConfig(key: string): unknown;
    /** Fires with the changed key after an app setting is written, such as `accentColor`. Undocumented — emitted by `Vault.setConfig`. */
    on(
      name: 'config-changed',
      callback: (key: string) => unknown,
      ctx?: unknown
    ): EventRef;
  }
  interface Workspace {
    /** Appends native's URL actions (Copy URL, Open link in default browser) to an existing menu and fires `url-menu`. Undocumented — verified present in 1.13.7. */
    handleExternalLinkContextMenu(menu: Menu, url: string): boolean;
    /** The split every popout window hangs from, one child per popout (undocumented API). Null until the layout loads and again once it unloads — verified in 1.14.2. */
    floatingSplit?:
      (WorkspaceFloating & { children: WorkspaceWindow[] }) | null;
    /** The plugin's own settings broadcast, named by PLUGIN_SETTINGS_CHANGE: PersistenceManager.setPluginSettings triggers it with the keys that changed, and never without them. */
    on(
      name: typeof PLUGIN_SETTINGS_CHANGE,
      callback: (changedKeys: ReadonlySet<keyof PluginSettings>) => unknown,
      ctx?: unknown
    ): EventRef;
    /** The plugin's own template broadcast, named by SETTINGS_TEMPLATE_CHANGE: PersistenceManager triggers it only once a save changed the stored template, with its layout on a save, and on a reset once per layout that held one. */
    on(
      name: typeof SETTINGS_TEMPLATE_CHANGE,
      callback: (kind: ViewKind) => unknown,
      ctx?: unknown
    ): EventRef;
  }
  interface Menu {
    /** Every item and separator, in display order (undocumented API). `addItem` pushes before it runs its callback, so an item is already in here while that callback runs. */
    items: (MenuItem | MenuSeparator)[];
  }
  interface MenuItem {
    /** The menu the item was added to (undocumented API). Optional because it is undocumented: a build without it should leave items where they were added. */
    menu?: Menu;
    /** The item's title element, built with every item (undocumented API) — a separator has none, which is how the two are told apart. */
    titleEl: HTMLElement;
    /** The item's rendered DOM element (undocumented API). Optional because it is undocumented: code with no need for it can skip the DOM entirely. */
    dom?: HTMLElement;
  }
  interface MenuSeparator {
    /** The separator's rendered DOM element (undocumented API) — mirrors MenuItem.dom. */
    dom?: HTMLElement;
  }
  interface BasesView {
    /** Shared global that can return the wrong file — `getConfigBaseFile()` reads the config's own query instead (undocumented API) */
    file: TFile;
    /** Stamped onto every view by Obsidian's own BasesView constructor (undocumented API) — see stale-views.ts's isStaleCardViewController, which reads it as a back-reference to identify a view's owning controller. */
    queryController?: QueryController;
  }
  interface BasesViewConfig {
    /** Back-reference to the query this config belongs to; `config.set` is `data[k]=v; this.query.save()` (undocumented API). Optional because a ```base code block is parsed from note text and never gets a file. */
    query?: {
      file?: TFile;
      /** The base's formulas by name, each holding its source in `text`, shared by every view of the base (undocumented API). */
      formulas?: Record<string, { text?: string } | undefined>;
      /** The base's global filters as a parsed tree, absent when none; plain data, so it serializes (undocumented API). */
      filters?: unknown;
    };
    /** This view's own filters as a parsed tree, absent when none (undocumented API). */
    filters?: unknown;
    /** Every stored key except the own properties `type`, `name`, `filters`, `groupBy`, `order`, `sort`, `limit`, `summaries` — the live `data` object, or a fresh `{}` while none is stored (undocumented API). */
    getAll?(): Record<string, unknown>;
  }
  interface QueryController {
    /** Raw Bases search box query string, or null when the box is empty (undocumented API). */
    getSearchQuery?(): string | null;
    /** The view the controller currently drives — core's own or a plugin's (undocumented API). Null or absent while none is built, as when its view type is not registered. */
    view?: BasesView | null;
  }
  interface Scope {
    /** The dispatch a key event reaches on the top scope, walking `parent` when nothing matches (undocumented API). Returns whatever the matched listener returned: `false` or `undefined` from the hotkey catch-all, anything at all from a third-party listener. */
    handleKey(evt: KeyboardEvent, ctx: KeymapContext): unknown;
  }
}
