/**
 * The five vault listeners main.ts registers, and the stale view heal it wires up, driven through the real onload() so a listener that is dropped, renamed or re-scoped fails here.
 *
 * The caches they invalidate are mocked: each cache's own behavior is covered in its module's suite, and the question here is only which invalidators each vault event reaches.
 */

import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterEach,
} from 'vitest';
import { TFile } from 'obsidian';
import { noticeLog, resetNoticeLog } from './__mocks__/obsidian';
import {
  CARD_VIEWS,
  PLUGIN_SETTINGS_CHANGE,
  VALID_IMAGE_EXTENSIONS,
  VIEW_KINDS,
} from '../src/constants';
import {
  invalidateContentCacheForFile,
  invalidateImageResultsForFile,
  invalidateImageResultsReferencing,
} from '../src/core/content-loader';
import { invalidateCacheForFile } from '../src/core/image-loader';
import { rebuildStaleCardViews } from '../src/bases/stale-views';
import {
  clearColorScales,
  publishColorScales,
} from '../src/core/color-scale-probe';
import { planViewConfigRepair } from '../src/bases/view-config-repair';

vi.mock('../src/core/content-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/content-loader')>()),
  invalidateContentCacheForFile: vi.fn(),
  invalidateImageResultsForFile: vi.fn(),
  invalidateImageResultsReferencing: vi.fn(),
}));
vi.mock('../src/core/image-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/image-loader')>()),
  invalidateCacheForFile: vi.fn(),
}));
// The probe reads theme stylesheets jsdom does not have, covered in tests/core/color-scale-probe.test.ts; here the question is only which events publish and clear, and onto which document.
vi.mock('../src/core/color-scale-probe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/color-scale-probe')>()),
  publishColorScales: vi.fn(),
  clearColorScales: vi.fn(),
}));
// The rebuild walks live workspace internals, covered in tests/bases/stale-views.test.ts; here the question is only when onload triggers it.
vi.mock('../src/bases/stale-views', () => ({
  rebuildStaleCardViews: vi.fn(),
}));
// onload patches the window's DataTransfer, which would outlive the test — nothing here drags.
vi.mock('../src/core/drag', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/drag')>()),
  installDropTextPatch: vi.fn(() => () => {}),
}));

type VaultListener = (file: unknown, oldPath?: string) => void;
type WorkspaceListener = (...args: unknown[]) => void;

/** Everything onload() touches on `app`. The vault and workspace stubs keep each listener they are handed, so a test can fire the event itself. */
function makeApp() {
  const vaultListeners = new Map<string, VaultListener>();
  const workspaceListeners = new Map<string, WorkspaceListener>();
  const app = {
    vault: {
      on: vi.fn((name: string, listener: VaultListener) => {
        vaultListeners.set(name, listener);
        return { name };
      }),
    },
    workspace: {
      layoutReady: false,
      on: vi.fn((name: string, listener: WorkspaceListener) => {
        workspaceListeners.set(name, listener);
        return { name };
      }),
      trigger: vi.fn(),
      onLayoutReady: vi.fn(),
    },
    loadLocalStorage: vi.fn(() => null),
    saveLocalStorage: vi.fn(),
  };
  return { app, vaultListeners, workspaceListeners };
}

const makeFile = (path: string, extension: string): TFile =>
  Object.assign(new TFile(), { path, extension });

describe('onload — vault listeners', () => {
  const { app, vaultListeners } = makeApp();

  /** Fire a vault event through the listener onload() registered for it. */
  const fire = (event: string, file: TFile, oldPath?: string): void => {
    const listener = vaultListeners.get(event);
    expect(listener).toBeTypeOf('function');
    listener!(file, oldPath);
  };

  beforeAll(async () => {
    // Named with its extension because Vite tries .js before .ts, so a bare `../main` loads the built main.js bundle whenever one sits beside main.ts. Passed as a string rather than an import() specifier, which tsc rejects for a .ts extension. The modules main.ts imports still resolve through the mocks above.
    const { default: DynamicViews } =
      await vi.importActual<typeof import('../main')>('../main.ts');
    const plugin = new DynamicViews(app as never, {} as never);
    // The Obsidian mock's Plugin takes no constructor arguments and lacks the two registration methods onload calls first.
    Object.assign(plugin, {
      app,
      addSettingTab: vi.fn(),
      registerBasesView: vi.fn(() => true),
    });
    await plugin.onload();
  });

  beforeEach(() => {
    vi.mocked(invalidateContentCacheForFile).mockClear();
    vi.mocked(invalidateCacheForFile).mockClear();
    vi.mocked(invalidateImageResultsReferencing).mockClear();
    vi.mocked(invalidateImageResultsForFile).mockClear();
  });

  // A private extension list once omitted avif, so modified avif images kept serving stale results.
  it('invalidates the image caches when an avif image is modified', () => {
    expect(VALID_IMAGE_EXTENSIONS).toContain('avif');
    const file = makeFile('Images/photo.avif', 'avif');

    fire('modify', file);

    expect(invalidateCacheForFile).toHaveBeenCalledWith('Images/photo.avif');
    expect(invalidateImageResultsReferencing).toHaveBeenCalledWith(
      'Images/photo.avif'
    );
    expect(invalidateContentCacheForFile).toHaveBeenCalledWith(file);
  });

  it('drops only the content caches when a note is modified', () => {
    const file = makeFile('Notes/note.md', 'md');

    fire('modify', file);

    expect(invalidateContentCacheForFile).toHaveBeenCalledWith(file);
    expect(invalidateCacheForFile).not.toHaveBeenCalled();
    expect(invalidateImageResultsReferencing).not.toHaveBeenCalled();
    expect(invalidateImageResultsForFile).not.toHaveBeenCalled();
  });

  it('drops the content caches when a file is deleted', () => {
    const file = makeFile('Notes/note.md', 'md');

    fire('delete', file);

    expect(invalidateContentCacheForFile).toHaveBeenCalledWith(file);
  });

  it('invalidates the image results of a renamed file', () => {
    const file = makeFile('Moved/note.md', 'md');

    fire('rename', file, 'Notes/note.md');

    expect(invalidateImageResultsForFile).toHaveBeenCalledWith(file);
  });

  // An accent change fires no css-change, so without this listener Accent text on a veil card in the other theme (a dark veil in light mode, a light veil in dark mode) keeps the old accent
  it('republishes the color scales when the accent color changes', () => {
    vi.mocked(publishColorScales).mockClear();

    vaultListeners.get('config-changed')!('accentColor');

    expect(publishColorScales).toHaveBeenCalledExactlyOnceWith(document);
  });

  it('does not republish the color scales for another config key', () => {
    vi.mocked(publishColorScales).mockClear();

    vaultListeners.get('config-changed')!('focusNewTab');

    expect(publishColorScales).not.toHaveBeenCalled();
  });
});

// The probe writes the main body only: Obsidian's body mirror carries the values into every popout, whose own stylesheet is still the previous theme's when css-change fires
describe('onload — color scales', () => {
  /** Load a plugin into a workspace holding one popout, keeping the workspace listeners onload() registers. */
  async function loadWithPopout() {
    const { app, workspaceListeners } = makeApp();
    const popoutDoc = document.implementation.createHTMLDocument('popout');
    Object.assign(app.workspace, {
      floatingSplit: { children: [{ doc: popoutDoc }] },
    });
    vi.mocked(publishColorScales).mockClear();
    vi.mocked(clearColorScales).mockClear();
    const { default: DynamicViews } =
      await vi.importActual<typeof import('../main')>('../main.ts');
    const plugin = new DynamicViews(app as never, {} as never);
    Object.assign(plugin, {
      app,
      addSettingTab: vi.fn(),
      registerBasesView: vi.fn(() => true),
    });
    await plugin.onload();
    return { plugin, workspaceListeners };
  }

  afterEach(() => {
    document.body.className = '';
    document.body.removeAttribute('style');
  });

  // Before any view renders, so no card paints the stock fallbacks first
  it('publishes onto the main document at load', async () => {
    await loadWithPopout();

    expect(publishColorScales).toHaveBeenCalledExactlyOnceWith(document);
  });

  // Every theme switch depends on this listener
  it('republishes onto the main document on css-change', async () => {
    const { workspaceListeners } = await loadWithPopout();
    vi.mocked(publishColorScales).mockClear();

    workspaceListeners.get('css-change')!();

    expect(publishColorScales).toHaveBeenCalledExactlyOnceWith(document);
  });

  it('clears the main document on unload', async () => {
    const { plugin } = await loadWithPopout();

    plugin.onunload();

    expect(clearColorScales).toHaveBeenCalledExactlyOnceWith(document);
  });
});

// onload itself cannot rebuild: Obsidian inserts the plugin stylesheet only after
// onload resolves, so the rebuild waits for the `changed` the enable fires next
describe('onload — stale view heal', () => {
  /** Load a fresh plugin against `app`, with a plugin registry that hands back one listener ref. */
  async function loadInto(layoutReady: boolean) {
    const { app } = makeApp();
    app.workspace.layoutReady = layoutReady;
    const ref = { name: 'changed' };
    let onChanged: (() => void) | undefined;
    const plugins = {
      on: vi.fn((_name: string, callback: () => void) => {
        onChanged = callback;
        return ref;
      }),
      offref: vi.fn(),
    };
    Object.assign(app, { plugins });
    const { default: DynamicViews } =
      await vi.importActual<typeof import('../main')>('../main.ts');
    const plugin = new DynamicViews(app as never, {} as never);
    const registerEvent = vi.fn();
    Object.assign(plugin, {
      app,
      addSettingTab: vi.fn(),
      registerBasesView: vi.fn(() => true),
      registerEvent,
    });
    await plugin.onload();
    return { app, plugins, ref, registerEvent, fire: () => onChanged?.() };
  }

  beforeEach(() => {
    vi.mocked(rebuildStaleCardViews).mockClear();
  });

  it('rebuilds on the first plugin change after loading into a ready layout, then unsubscribes', async () => {
    const { app, plugins, ref, registerEvent, fire } = await loadInto(true);

    expect(plugins.on).toHaveBeenCalledTimes(1);
    expect(plugins.on).toHaveBeenCalledWith('changed', expect.any(Function));
    expect(registerEvent).toHaveBeenCalledWith(ref);
    expect(rebuildStaleCardViews).not.toHaveBeenCalled();

    fire();

    expect(rebuildStaleCardViews).toHaveBeenCalledTimes(1);
    expect(rebuildStaleCardViews).toHaveBeenCalledWith(app);
    expect(plugins.offref).toHaveBeenCalledWith(ref);
  });

  // At a normal app start community plugins load before the layout exists, so
  // no card view can predate this module
  it('subscribes to nothing when loading before the layout is ready', async () => {
    const { plugins } = await loadInto(false);

    expect(plugins.on).not.toHaveBeenCalled();
  });
});

describe('createBaseFile', () => {
  let DynamicViewsCtor: typeof import('../main').default;

  beforeAll(async () => {
    ({ default: DynamicViewsCtor } =
      await vi.importActual<typeof import('../main')>('../main.ts'));
  });

  beforeEach(() => resetNoticeLog());

  /** A vault stub whose create() resolves to the new file, as the real one does. getFileByPath serves only the collision check getAvailableBasePath runs before create(), and finds nothing. */
  function makeVaultStub() {
    return {
      getFileByPath: vi.fn((_path: string) => null),
      create: vi.fn(async (path: string, _content: string) =>
        Object.assign(new TFile(), { path })
      ),
    };
  }

  /** The written view's data record — the shape repairConfig() repairs, without Bases' own `type` and `name`. */
  function viewData(written: {
    views: Record<string, unknown>[];
  }): Record<string, unknown> {
    const data = { ...written.views[0] };
    delete data.type;
    delete data.name;
    return data;
  }

  function makePlugin(
    options: {
      activeFile?: TFile | null;
      template?: Record<string, unknown>;
    } = {}
  ) {
    const vault = makeVaultStub();
    const leaf = { openFile: vi.fn().mockResolvedValue(undefined) };
    const app = {
      workspace: {
        getActiveFile: vi.fn(() => options.activeFile ?? null),
        getLeaf: vi.fn(() => leaf),
      },
      fileManager: {
        getNewFileParent: vi.fn((path: string) => ({
          path: `parent-of(${path})`,
        })),
      },
      vault,
    };
    const plugin = Object.assign(Object.create(DynamicViewsCtor.prototype), {
      app,
      persistenceManager: {
        getSettingsTemplate: vi.fn(() => options.template),
      },
    }) as InstanceType<typeof DynamicViewsCtor>;
    return { plugin, app, vault, leaf };
  }

  it.each(VIEW_KINDS)(
    'creates a complete %s base with no template: no minimumColumns, titleProperty seeded, newView false',
    async (kind) => {
      const { plugin, vault } = makePlugin();

      await plugin.createBaseFile(kind, false);

      const [, content] = vault.create.mock.calls[0];
      const written = JSON.parse(content);
      expect(written.views).toEqual([
        {
          type: CARD_VIEWS[kind].type,
          name: CARD_VIEWS[kind].label,
          newView: false,
          titleProperty: 'file.name',
        },
      ]);
      // Idempotent: the view's first visible render repairs the same data again and must find nothing to change
      expect(planViewConfigRepair(viewData(written), kind).size).toBe(0);
    }
  );

  it.each(VIEW_KINDS)(
    "gap-fills a %s base from the saved template, converting minimumColumns to the YAML 'one'/'two' string",
    async (kind) => {
      const { plugin, vault } = makePlugin({
        template: { cardSize: 500, minimumColumns: 2 },
      });

      await plugin.createBaseFile(kind, false);

      const [, content] = vault.create.mock.calls[0];
      const written = JSON.parse(content);
      expect(written.views[0]).toMatchObject({
        cardSize: 500,
        minimumColumns: 'two',
      });
      const template = { cardSize: 500, minimumColumns: 2 as const };
      expect(planViewConfigRepair(viewData(written), kind, template).size).toBe(
        0
      );
    }
  );

  it("falls back to the active file's folder when none is given", async () => {
    const activeFile = Object.assign(new TFile(), { path: 'Folder/Note.md' });
    const { plugin, app } = makePlugin({ activeFile });

    await plugin.createBaseFile('grid', false);

    expect(app.fileManager.getNewFileParent).toHaveBeenCalledWith(
      'Folder/Note.md'
    );
  });

  it('falls back to the vault root when there is no active file', async () => {
    const { plugin, app } = makePlugin({ activeFile: null });

    await plugin.createBaseFile('grid', false);

    expect(app.fileManager.getNewFileParent).toHaveBeenCalledWith('');
  });

  it('opens the created file with rename eState', async () => {
    const { plugin, leaf, vault } = makePlugin();

    await plugin.createBaseFile('grid', false);

    const [path] = vault.create.mock.calls[0];
    expect(leaf.openFile).toHaveBeenCalledWith(
      expect.objectContaining({ path }),
      { eState: { rename: 'all' } }
    );
  });

  it('shows a notice and logs the error, opening nothing, when vault.create is rejected', async () => {
    const { plugin, app, leaf, vault } = makePlugin();
    vault.create.mockRejectedValueOnce(new Error('disk full'));
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    await plugin.createBaseFile('grid', false);

    expect(noticeLog).toEqual(['Failed to create file']);
    expect(consoleError).toHaveBeenCalled();
    expect(app.workspace.getLeaf).not.toHaveBeenCalled();
    expect(leaf.openFile).not.toHaveBeenCalled();

    consoleError.mockRestore();
  });
});

/** Load a fresh plugin into `app` through the real onload(). */
async function loadPlugin(app: ReturnType<typeof makeApp>['app']) {
  const { default: DynamicViews } =
    await vi.importActual<typeof import('../main')>('../main.ts');
  const plugin = new DynamicViews(app as never, {} as never);
  Object.assign(plugin, {
    app,
    addSettingTab: vi.fn(),
    registerBasesView: vi.fn(() => true),
  });
  await plugin.onload();
}

// A card drag carries Obsidian's own obsidian://open URL, whose file parameter getObsidianUrl encodes exactly once — and URL.searchParams already decodes it once
describe('onload — editor drop', () => {
  type DropListener = (evt: unknown, editor: unknown, view: unknown) => void;

  /** Load a plugin over a vault holding `files`, keeping the editor-drop listener onload() registers. */
  async function loadWithDropListener(files: TFile[]) {
    const { app } = makeApp();
    let onDrop: DropListener | undefined;
    Object.assign(app.workspace, {
      on: vi.fn((name: string, listener: DropListener) => {
        if (name === 'editor-drop') onDrop = listener;
        return { name };
      }),
    });
    Object.assign(app.vault, {
      getAbstractFileByPath: vi.fn(
        (path: string) => files.find((file) => file.path === path) ?? null
      ),
    });
    const generateMarkdownLink = vi.fn((file: TFile) => `[[${file.path}]]`);
    Object.assign(app, { fileManager: { generateMarkdownLink } });
    await loadPlugin(app);
    expect(onDrop).toBeTypeOf('function');
    return { onDrop: onDrop!, generateMarkdownLink };
  }

  /** Drop `uri` into an editor showing Notes/Host.md. */
  function drop(onDrop: DropListener, uri: string) {
    const evt = {
      defaultPrevented: false,
      dataTransfer: { getData: () => uri },
      preventDefault: vi.fn(),
    };
    const editor = { replaceSelection: vi.fn() };
    onDrop(evt, editor, { file: { path: 'Notes/Host.md' } });
    return { evt, editor };
  }

  it('links a note whose name holds a literal percent sign', async () => {
    const note = makeFile('100% done.md', 'md');
    const { onDrop, generateMarkdownLink } = await loadWithDropListener([note]);

    const { evt, editor } = drop(
      onDrop,
      'obsidian://open?vault=v&file=100%25%20done'
    );

    expect(generateMarkdownLink).toHaveBeenCalledWith(note, 'Notes/Host.md');
    expect(editor.replaceSelection).toHaveBeenCalledWith('[[100% done.md]]');
    expect(evt.preventDefault).toHaveBeenCalled();
  });

  it('links the note named with an escape sequence, not the one that sequence decodes to', async () => {
    const literal = makeFile('a%20b.md', 'md');
    const decoded = makeFile('a b.md', 'md');
    const { onDrop, generateMarkdownLink } = await loadWithDropListener([
      literal,
      decoded,
    ]);

    drop(onDrop, 'obsidian://open?vault=v&file=a%2520b');

    expect(generateMarkdownLink).toHaveBeenCalledWith(literal, 'Notes/Host.md');
    expect(generateMarkdownLink).not.toHaveBeenCalledWith(
      decoded,
      expect.anything()
    );
  });

  // getObsidianUrl strips the extension only for Markdown files, so a non-Markdown card's dropped URI keeps it — the lookup must fall back to the path as given
  it('links a non-Markdown file, whose dropped URI keeps its extension', async () => {
    const image = makeFile('Images/photo.png', 'png');
    const { onDrop, generateMarkdownLink } = await loadWithDropListener([
      image,
    ]);

    const { evt } = drop(
      onDrop,
      'obsidian://open?vault=v&file=Images%2Fphoto.png'
    );

    expect(generateMarkdownLink).toHaveBeenCalledWith(image, 'Notes/Host.md');
    expect(evt.preventDefault).toHaveBeenCalled();
  });
});

// A sync client replaces an image by deleting it and creating it again at the same path. A note embedding it keeps the resource URL whose load failed while the image was gone, and the broken-URL filter drops that URL from then on — unless the note's cached result goes too.
describe('onload — image delete and re-create', () => {
  /** Load a plugin whose vault keeps every listener, holding onLayoutReady callbacks until `ready()` runs them. */
  async function load() {
    const { app, vaultListeners } = makeApp();
    const layoutReadyCallbacks: (() => void)[] = [];
    Object.assign(app.workspace, {
      onLayoutReady: vi.fn((callback: () => void) => {
        layoutReadyCallbacks.push(callback);
      }),
    });
    await loadPlugin(app);
    return {
      vaultListeners,
      ready: () => {
        for (const callback of layoutReadyCallbacks) callback();
      },
    };
  }

  const photo = makeFile('Images/photo.png', 'png');
  const note = makeFile('Notes/note.md', 'md');

  beforeEach(() => {
    vi.mocked(invalidateImageResultsReferencing).mockClear();
  });

  it('invalidates the results of notes embedding an image when the image is deleted', async () => {
    const { vaultListeners } = await load();

    vaultListeners.get('delete')!(photo);

    expect(invalidateImageResultsReferencing).toHaveBeenCalledWith(
      'Images/photo.png'
    );
  });

  it('leaves image results alone when a note is deleted', async () => {
    const { vaultListeners } = await load();

    vaultListeners.get('delete')!(note);

    expect(invalidateImageResultsReferencing).not.toHaveBeenCalled();
  });

  // The vault fires create for every existing file while it loads, so an earlier listener would scan the image results once per image in the vault
  it('listens for created files only once the layout is ready', async () => {
    const { vaultListeners, ready } = await load();

    expect(vaultListeners.has('create')).toBe(false);
    ready();
    expect(vaultListeners.get('create')).toBeTypeOf('function');
  });

  it('invalidates the results of notes embedding an image when the image is created again', async () => {
    const { vaultListeners, ready } = await load();
    ready();

    vaultListeners.get('create')!(photo);

    expect(invalidateImageResultsReferencing).toHaveBeenCalledWith(
      'Images/photo.png'
    );
  });

  it('leaves image results alone when a note is created', async () => {
    const { vaultListeners, ready } = await load();
    ready();

    vaultListeners.get('create')!(note);

    expect(invalidateImageResultsReferencing).not.toHaveBeenCalled();
  });

  it('invalidates the results referencing both paths of a renamed image', async () => {
    const { vaultListeners } = await load();

    vaultListeners.get('rename')!(photo, 'Old/photo.png');

    expect(invalidateImageResultsReferencing).toHaveBeenCalledWith(
      'Old/photo.png'
    );
    expect(invalidateImageResultsReferencing).toHaveBeenCalledWith(
      'Images/photo.png'
    );
  });

  it('leaves referencing results alone when a note is renamed', async () => {
    const { vaultListeners } = await load();

    vaultListeners.get('rename')!(note, 'Old/note.md');

    expect(invalidateImageResultsReferencing).not.toHaveBeenCalled();
  });
});

// The stylesheet reads display settings only as body classes, so every open document must carry them
describe('onload — display styles', () => {
  type SettingsListener = (changedKeys: ReadonlySet<string>) => void;

  /** Load a plugin into a workspace holding one popout, keeping the PLUGIN_SETTINGS_CHANGE listener onload() registers. */
  async function loadWithPopout() {
    const { app } = makeApp();
    const popoutDoc = document.implementation.createHTMLDocument('popout');
    let onSettingsChange: SettingsListener | undefined;
    const on = vi.fn((name: string, listener: SettingsListener) => {
      if (name === PLUGIN_SETTINGS_CHANGE) onSettingsChange = listener;
      return { name };
    });
    Object.assign(app.workspace, {
      on,
      floatingSplit: { children: [{ doc: popoutDoc }] },
    });
    const { default: DynamicViews } =
      await vi.importActual<typeof import('../main')>('../main.ts');
    const plugin = new DynamicViews(app as never, {} as never);
    const registerBasesView = vi.fn(() => true);
    Object.assign(plugin, {
      app,
      addSettingTab: vi.fn(),
      registerBasesView,
    });
    await plugin.onload();
    expect(onSettingsChange).toBeTypeOf('function');
    return {
      plugin,
      docs: [document, popoutDoc],
      on,
      registerBasesView,
      fire: (changedKeys: ReadonlySet<string>) =>
        onSettingsChange!(changedKeys),
    };
  }

  afterEach(() => {
    document.body.className = '';
    document.body.removeAttribute('style');
  });

  it('writes the classes onto the main document and a popout', async () => {
    const { docs } = await loadWithPopout();

    for (const doc of docs) {
      expect(
        doc.body.classList.contains('dynamic-views-trim-letterbox-bars-masonry')
      ).toBe(true);
    }
  });

  it('re-applies them to every document when a display setting changes', async () => {
    const { plugin, docs, fire } = await loadWithPopout();
    await plugin.persistenceManager.setPluginSettings({
      trimLetterboxBars: 'grid',
      dimImagesInDarkMode: true,
    });

    fire(new Set(['trimLetterboxBars', 'dimImagesInDarkMode']));

    for (const doc of docs) {
      expect(
        doc.body.classList.contains('dynamic-views-trim-letterbox-bars-grid')
      ).toBe(true);
      expect(
        doc.body.classList.contains('dynamic-views-trim-letterbox-bars-masonry')
      ).toBe(false);
      expect(
        doc.body.classList.contains('dynamic-views-dim-images-in-dark-mode')
      ).toBe(true);
    }
  });

  it('leaves every document as it is when no display setting changed', async () => {
    const { plugin, docs, fire } = await loadWithPopout();
    await plugin.persistenceManager.setPluginSettings({
      dimImagesInDarkMode: true,
    });

    fire(new Set(['folderCommands']));

    for (const doc of docs) {
      expect(
        doc.body.classList.contains('dynamic-views-dim-images-in-dark-mode')
      ).toBe(false);
    }
  });

  it('clears them from every document on unload', async () => {
    const { plugin, docs } = await loadWithPopout();

    plugin.onunload();

    for (const doc of docs) {
      expect(
        doc.body.classList.contains('dynamic-views-trim-letterbox-bars-masonry')
      ).toBe(false);
    }
  });

  // Events.trigger dispatches in registration order, and a view's own listener re-measures against the styles this one writes
  it('registers its listener before any Bases view', async () => {
    const { on, registerBasesView } = await loadWithPopout();

    const listenerCall = on.mock.calls.findIndex(
      ([name]) => name === PLUGIN_SETTINGS_CHANGE
    );

    expect(on.mock.invocationCallOrder[listenerCall]).toBeLessThan(
      registerBasesView.mock.invocationCallOrder[0]
    );
  });
});
