/**
 * The three vault listeners main.ts registers, driven through the real onload() so a listener that is dropped, renamed or re-scoped fails here.
 *
 * The caches they invalidate are mocked: each cache's own behavior is covered in its module's suite, and the question here is only which invalidators each vault event reaches.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { TFile } from 'obsidian';
import { VALID_IMAGE_EXTENSIONS } from '../src/constants';
import {
  invalidateContentCacheForFile,
  invalidateImageResultsForFile,
  invalidateImageResultsReferencing,
} from '../src/core/content-loader';
import { evictWidthCacheForFile } from '../src/core/property-measure';
import { invalidateCacheForFile } from '../src/core/image-loader';

vi.mock('../src/core/content-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/content-loader')>()),
  invalidateContentCacheForFile: vi.fn(),
  invalidateImageResultsForFile: vi.fn(),
  invalidateImageResultsReferencing: vi.fn(),
}));
vi.mock('../src/core/property-measure', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/property-measure')>()),
  evictWidthCacheForFile: vi.fn(),
}));
vi.mock('../src/core/image-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/image-loader')>()),
  invalidateCacheForFile: vi.fn(),
}));
// onload patches the window's DataTransfer, which would outlive the test — nothing here drags.
vi.mock('../src/core/drag', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/core/drag')>()),
  installDropTextPatch: vi.fn(() => () => {}),
}));

type VaultListener = (file: unknown, oldPath?: string) => void;

/** Everything onload() touches on `app`. The vault stub keeps each listener it is handed, so a test can fire the event itself. */
function makeApp() {
  const vaultListeners = new Map<string, VaultListener>();
  const app = {
    vault: {
      on: vi.fn((name: string, listener: VaultListener) => {
        vaultListeners.set(name, listener);
        return { name };
      }),
    },
    workspace: {
      layoutReady: false,
      on: vi.fn(() => ({})),
      trigger: vi.fn(),
      onLayoutReady: vi.fn(),
    },
    loadLocalStorage: vi.fn(() => null),
    saveLocalStorage: vi.fn(),
  };
  return { app, vaultListeners };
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
    vi.mocked(evictWidthCacheForFile).mockClear();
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
    expect(evictWidthCacheForFile).toHaveBeenCalledWith(file);
  });

  it('drops only the content and width caches when a note is modified', () => {
    const file = makeFile('Notes/note.md', 'md');

    fire('modify', file);

    expect(invalidateContentCacheForFile).toHaveBeenCalledWith(file);
    expect(evictWidthCacheForFile).toHaveBeenCalledWith(file);
    expect(invalidateCacheForFile).not.toHaveBeenCalled();
    expect(invalidateImageResultsReferencing).not.toHaveBeenCalled();
    expect(invalidateImageResultsForFile).not.toHaveBeenCalled();
  });

  it('drops the content and width caches when a file is deleted', () => {
    const file = makeFile('Notes/note.md', 'md');

    fire('delete', file);

    expect(invalidateContentCacheForFile).toHaveBeenCalledWith(file);
    expect(evictWidthCacheForFile).toHaveBeenCalledWith(file);
  });

  it('invalidates the image results of a renamed file', () => {
    const file = makeFile('Moved/note.md', 'md');

    fire('rename', file, 'Notes/note.md');

    expect(invalidateImageResultsForFile).toHaveBeenCalledWith(file);
  });
});
