import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { PersistenceManager, diffSparseSettingsKeys } from '../src/persistence';
import {
  PLUGIN_SETTINGS_CHANGE,
  SETTINGS_TEMPLATE_CHANGE,
} from '../src/constants';
import type { PluginSettings } from '../src/types';
import { Plugin } from 'obsidian';

// Mock dependencies
vi.mock('../src/utils/sanitize', () => ({
  sanitizeObject: vi.fn((obj) => obj),
  sanitizeString: vi.fn((str) => str),
}));

describe('PersistenceManager', () => {
  let mockPlugin: Plugin;
  let manager: PersistenceManager;

  beforeEach(() => {
    mockPlugin = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
      app: { workspace: { trigger: vi.fn() } },
    } as any;

    manager = new PersistenceManager(mockPlugin);
  });

  describe('constructor', () => {
    it('should initialize with empty data', () => {
      const settings = manager.getPluginSettings();
      expect(settings).toBeDefined();
      // Returns defaults merged with empty stored data
      expect(settings.createdTimeProperty).toBe('');
    });
  });

  describe('load', () => {
    it('should load data from plugin', async () => {
      const mockData = {
        pluginSettings: { smartTimestamp: true },
        templates: {},
      };

      mockPlugin.loadData = vi.fn().mockResolvedValue(mockData);
      await manager.load();

      const settings = manager.getPluginSettings();
      expect(settings.smartTimestamp).toBe(true);
    });

    it('should handle null loaded data', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue(null);
      await manager.load();

      const settings = manager.getPluginSettings();
      expect(settings).toBeDefined();
    });

    it('should handle partial loaded data', async () => {
      const mockData = {
        pluginSettings: { createdTimeProperty: 'made on' },
      };

      mockPlugin.loadData = vi.fn().mockResolvedValue(mockData);
      await manager.load();

      const settings = manager.getPluginSettings();
      expect(settings.createdTimeProperty).toBe('made on');
      // Default value preserved
      expect(settings.smartTimestamp).toBe(false);
    });
  });

  describe('load — malformed data.json shapes', () => {
    it('falls back to empty pluginSettings when the stored value is a string', async () => {
      // Object.keys()/delete on a string primitive throws TypeError in strict
      // mode — this must not reach that path at all.
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: 'not-an-object',
      });
      await manager.load();

      expect(manager.getPluginSettings().createdTimeProperty).toBe('');
    });

    it('falls back to empty pluginSettings when the stored value is an array', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: ['nope'],
      });
      await manager.load();

      expect(manager.getPluginSettings().createdTimeProperty).toBe('');
    });

    it('falls back to empty templates when the stored value is not an object', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: 'not-an-object',
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')).toBeUndefined();
      expect(manager.getSettingsTemplate('masonry')).toBeUndefined();
    });

    it('strips a malformed per-view-type template entry without throwing, keeping a valid sibling', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: 'not-an-object', masonry: { cardSize: 400 } },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')).toBeUndefined();
      expect(manager.getSettingsTemplate('masonry')?.cardSize).toBe(400);
    });
  });

  describe('load — stale template kinds', () => {
    it('deletes a template stored under a key other than grid or masonry, and saves', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: {
          grid: { cardSize: 400 },
          list: { cardSize: 400 },
        },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')?.cardSize).toBe(400);
      expect(mockPlugin.saveData).toHaveBeenCalled();
      const savedData = (mockPlugin.saveData as Mock).mock.calls[0][0] as {
        templates?: Record<string, unknown>;
      };
      expect(savedData.templates).not.toHaveProperty('list');
      expect(savedData.templates).toHaveProperty('grid');
    });

    it('does not save when templates hold only grid and masonry keys', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardSize: 400 } },
      });
      await manager.load();

      expect(mockPlugin.saveData).not.toHaveBeenCalled();
    });
  });

  describe('preventSidebarSwipe migration (via load)', () => {
    it('should migrate "disabled" to false and trigger save', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { preventSidebarSwipe: 'disabled' },
      });
      await manager.load();

      expect(manager.getPluginSettings().preventSidebarSwipe).toBe(false);
      expect(mockPlugin.saveData).toHaveBeenCalled();
    });

    it('should migrate "all-views" by deleting (falls back to default true)', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { preventSidebarSwipe: 'all-views' },
      });
      await manager.load();

      expect(manager.getPluginSettings().preventSidebarSwipe).toBe(true);
      expect(mockPlugin.saveData).toHaveBeenCalled();
    });

    it('should migrate "base-files" by deleting (falls back to default true)', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { preventSidebarSwipe: 'base-files' },
      });
      await manager.load();

      expect(manager.getPluginSettings().preventSidebarSwipe).toBe(true);
      expect(mockPlugin.saveData).toHaveBeenCalled();
    });

    it('should not migrate when already boolean true', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { preventSidebarSwipe: true },
      });
      await manager.load();

      expect(manager.getPluginSettings().preventSidebarSwipe).toBe(true);
      // The migration leaves booleans alone, but `true` is the default, so the
      // generic cleaner strips the key and that save is the one seen here
      expect(mockPlugin.saveData).toHaveBeenCalled();
    });

    it('should not migrate when already boolean false', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { preventSidebarSwipe: false },
      });
      await manager.load();

      expect(manager.getPluginSettings().preventSidebarSwipe).toBe(false);
      expect(mockPlugin.saveData).not.toHaveBeenCalled();
    });
  });

  describe('cleanupPluginSettings (via load)', () => {
    /** Stored plugin settings after load, or `undefined` once none remain */
    const savedPluginSettings = () =>
      (
        (mockPlugin.saveData as Mock).mock.calls[0][0] as Record<
          string,
          unknown
        >
      ).pluginSettings as Record<string, unknown> | undefined;

    it.each(['card', 'title'])(
      'should strip the removed openFileAction key stored as %s',
      async (stored) => {
        mockPlugin.loadData = vi.fn().mockResolvedValue({
          pluginSettings: { openFileAction: stored },
        });
        await manager.load();

        const settings = manager.getPluginSettings() as unknown as Record<
          string,
          unknown
        >;
        expect(settings.openFileAction).toBeUndefined();
        expect(settings.openOnTitle).toBe(false);
        expect(savedPluginSettings()).toBeUndefined();
      }
    );

    it('should strip an unknown key', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: {
          someRemovedSetting: 'whatever',
          createdTimeProperty: 'made on',
        },
      });
      await manager.load();

      expect(savedPluginSettings()).toEqual({ createdTimeProperty: 'made on' });
    });

    it('should strip a key whose value equals its default but keep one that differs', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { smartTimestamp: false, folderCommands: false },
      });
      await manager.load();

      expect(savedPluginSettings()).toEqual({ folderCommands: false });
    });

    it('should run after the preventSidebarSwipe migration, not clobber it', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { preventSidebarSwipe: 'disabled' },
      });
      await manager.load();

      // Stripping the stale string first would fall back to the default `true`
      expect(manager.getPluginSettings().preventSidebarSwipe).toBe(false);
      expect(savedPluginSettings()).toEqual({ preventSidebarSwipe: false });
    });

    it('should strip a plugin setting stored with the wrong type', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { smartTimestamp: 'true', folderCommands: false },
      });
      await manager.load();

      const settings = manager.getPluginSettings();
      // Wrong-typed value discarded — falls back to the boolean default
      expect(settings.smartTimestamp).toBe(false);
      expect(settings.folderCommands).toBe(false);
      expect(savedPluginSettings()).toEqual({ folderCommands: false });
    });

    it('should keep a correctly typed non-default value', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        pluginSettings: { createdTimeProperty: 'made on' },
      });
      await manager.load();

      expect(manager.getPluginSettings().createdTimeProperty).toBe('made on');
    });
  });

  describe('setPluginSettings — unchanged-sparse-result early return', () => {
    it('does not save when the resulting sparse object is unchanged', async () => {
      // Fresh manager already has an empty sparse pluginSettings ({}); setting
      // a value equal to its default produces the same {} — no genuine change.
      await manager.setPluginSettings({ smartTimestamp: false });

      expect(mockPlugin.saveData).not.toHaveBeenCalled();
    });

    it('does not broadcast PLUGIN_SETTINGS_CHANGE when unchanged', async () => {
      await manager.setPluginSettings({ smartTimestamp: false });

      expect(mockPlugin.app.workspace.trigger).not.toHaveBeenCalled();
    });

    it('still saves when the sparse object genuinely changes', async () => {
      await manager.setPluginSettings({ smartTimestamp: true });

      expect(mockPlugin.saveData).toHaveBeenCalledTimes(1);
    });

    it('does not save a second identical call for the same non-default value', async () => {
      await manager.setPluginSettings({ smartTimestamp: true });
      await manager.setPluginSettings({ smartTimestamp: true });

      expect(mockPlugin.saveData).toHaveBeenCalledTimes(1);
    });
  });

  // Views read the broadcast keys to skip work a render-inert key never needs,
  // so a key must be reported whichever way its stored entry moved
  describe('setPluginSettings — change broadcast', () => {
    it('broadcasts exactly the keys that changed', async () => {
      await manager.setPluginSettings({
        smartTimestamp: true,
        folderCommands: false,
      });

      expect(mockPlugin.app.workspace.trigger).toHaveBeenCalledWith(
        PLUGIN_SETTINGS_CHANGE,
        new Set(['smartTimestamp', 'folderCommands'])
      );
    });

    it('broadcasts a key a reset to its default removed from storage', async () => {
      await manager.setPluginSettings({
        smartTimestamp: true,
        folderCommands: false,
      });
      vi.mocked(mockPlugin.app.workspace.trigger).mockClear();

      await manager.setPluginSettings({ smartTimestamp: false });

      expect(mockPlugin.app.workspace.trigger).toHaveBeenCalledWith(
        PLUGIN_SETTINGS_CHANGE,
        new Set(['smartTimestamp'])
      );
    });
  });

  describe('diffSparseSettingsKeys', () => {
    it('reports a key whose value differs', () => {
      expect(
        diffSparseSettingsKeys<PluginSettings>(
          { smartTimestamp: true },
          { smartTimestamp: false }
        )
      ).toEqual(new Set(['smartTimestamp']));
    });

    it('reports a key present on one side only, in either direction', () => {
      expect(
        diffSparseSettingsKeys<PluginSettings>(
          { smartTimestamp: true },
          { folderCommands: false }
        )
      ).toEqual(new Set(['smartTimestamp', 'folderCommands']));
    });

    it('reports nothing for equivalent objects, whatever their key order', () => {
      expect(
        diffSparseSettingsKeys<PluginSettings>(
          { smartTimestamp: true, folderCommands: false },
          { folderCommands: false, smartTimestamp: true }
        ).size
      ).toBe(0);
    });
  });

  describe('save', () => {
    it('should save sparse data to plugin', async () => {
      await manager.setPluginSettings({ smartTimestamp: true });

      expect(mockPlugin.saveData).toHaveBeenCalled();
      // Saves only non-default values
      const savedData = (mockPlugin.saveData as Mock).mock.calls[0][0];
      expect(savedData.pluginSettings).toEqual({ smartTimestamp: true });
    });
  });

  describe('getPluginSettings', () => {
    it('should return merged defaults with stored settings', () => {
      const settings = manager.getPluginSettings();
      expect(settings.createdTimeProperty).toBe('');
    });
  });

  describe('setPluginSettings', () => {
    it('should update plugin settings', async () => {
      await manager.setPluginSettings({ smartTimestamp: true });

      const settings = manager.getPluginSettings();
      expect(settings.smartTimestamp).toBe(true);
    });

    it('should only store non-default values', async () => {
      // Prime a non-default value first — setting it back to the default is a
      // real transition, which the unchanged-sparse-result early return must
      // still save (see the "does not save" describe block below).
      await manager.setPluginSettings({ smartTimestamp: true });
      await manager.setPluginSettings({ smartTimestamp: false });

      const savedData = (mockPlugin.saveData as Mock).mock.calls[1][0];
      // smartTimestamp: false is the default, so shouldn't be in sparse storage
      expect(savedData.pluginSettings?.smartTimestamp).toBeUndefined();
    });

    it('should save after updating', async () => {
      await manager.setPluginSettings({ createdTimeProperty: 'made on' });

      expect(mockPlugin.saveData).toHaveBeenCalled();
    });

    it('should sanitize settings', async () => {
      const { sanitizeObject } = (await import('../src/utils/sanitize')) as any;

      await manager.setPluginSettings({ createdTimeProperty: 'test' });

      expect(sanitizeObject).toHaveBeenCalled();
    });
  });

  describe('getSettingsTemplate', () => {
    it('should return undefined for non-existent template', () => {
      const template = manager.getSettingsTemplate('grid');
      expect(template).toBeUndefined();
    });

    it('should return stored template', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });

      const template = manager.getSettingsTemplate('grid');
      expect(template?.cardSize).toBe(300);
    });
  });

  describe('setSettingsTemplate', () => {
    it('should store template', async () => {
      await manager.setSettingsTemplate('masonry', { cardSize: 250 });

      const template = manager.getSettingsTemplate('masonry');
      expect(template?.cardSize).toBe(250);
    });

    it('should delete template when null', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      await manager.setSettingsTemplate('grid', null);

      const template = manager.getSettingsTemplate('grid');
      expect(template).toBeUndefined();
    });

    it('stores no template and writes none to data.json when the template is empty', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      await manager.setSettingsTemplate('grid', {});

      expect(manager.getSettingsTemplate('grid')).toBeUndefined();
      expect(mockPlugin.saveData).toHaveBeenLastCalledWith({});
    });

    it("removes an existing template when the kind's new template is empty, keeping the other kind's", async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      await manager.setSettingsTemplate('masonry', { cardSize: 250 });

      await manager.setSettingsTemplate('grid', {});

      expect(manager.getSettingsTemplate('grid')).toBeUndefined();
      expect(mockPlugin.saveData).toHaveBeenLastCalledWith({
        templates: { masonry: { cardSize: 250 } },
      });
    });

    it('should save after updating', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });

      expect(mockPlugin.saveData).toHaveBeenCalled();
    });

    it('broadcasts the saved kind only after the save', async () => {
      const order: string[] = [];
      vi.mocked(mockPlugin.saveData).mockImplementation(() => {
        order.push('save');
        return Promise.resolve();
      });
      vi.mocked(mockPlugin.app.workspace.trigger).mockImplementation(
        (name: string) => {
          order.push(name);
        }
      );

      await manager.setSettingsTemplate('masonry', { cardSize: 250 });

      expect(mockPlugin.app.workspace.trigger).toHaveBeenCalledTimes(1);
      expect(mockPlugin.app.workspace.trigger).toHaveBeenCalledWith(
        SETTINGS_TEMPLATE_CHANGE,
        'masonry'
      );
      expect(order).toEqual(['save', SETTINGS_TEMPLATE_CHANGE]);
    });

    it('broadcasts a cleared template too', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      vi.mocked(mockPlugin.app.workspace.trigger).mockClear();

      await manager.setSettingsTemplate('grid', null);

      expect(mockPlugin.app.workspace.trigger).toHaveBeenCalledWith(
        SETTINGS_TEMPLATE_CHANGE,
        'grid'
      );
    });

    // Every open view of the kind answers the broadcast, so an unchanged template sends none
    it('skips the save and the broadcast for a template equal to the stored one', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      vi.mocked(mockPlugin.saveData).mockClear();
      vi.mocked(mockPlugin.app.workspace.trigger).mockClear();

      await manager.setSettingsTemplate('grid', { cardSize: 300 });

      expect(mockPlugin.saveData).not.toHaveBeenCalled();
      expect(mockPlugin.app.workspace.trigger).not.toHaveBeenCalled();
    });

    it('skips the save and the broadcast for clearing a slot that holds nothing', async () => {
      await manager.setSettingsTemplate('grid', null);
      await manager.setSettingsTemplate('grid', {});

      expect(mockPlugin.saveData).not.toHaveBeenCalled();
      expect(mockPlugin.app.workspace.trigger).not.toHaveBeenCalled();
    });

    // A failed write leaves data.json on the old template, so new views must keep taking it
    it('rejects and restores the previous template when the save fails', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      vi.mocked(mockPlugin.app.workspace.trigger).mockClear();
      const failure = new Error('disk full');
      vi.mocked(mockPlugin.saveData).mockRejectedValueOnce(failure);

      await expect(
        manager.setSettingsTemplate('grid', { cardSize: 400 })
      ).rejects.toBe(failure);

      expect(manager.getSettingsTemplate('grid')).toEqual({ cardSize: 300 });
      expect(mockPlugin.app.workspace.trigger).not.toHaveBeenCalled();
    });

    it('rejects and leaves the slot empty when a first save fails', async () => {
      vi.mocked(mockPlugin.saveData).mockRejectedValueOnce(new Error('locked'));

      await expect(
        manager.setSettingsTemplate('masonry', { cardSize: 250 })
      ).rejects.toThrow('locked');

      expect(manager.getSettingsTemplate('masonry')).toBeUndefined();
    });

    it('rejects and restores the template a failed clear removed', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      vi.mocked(mockPlugin.saveData).mockRejectedValueOnce(new Error('locked'));

      await expect(manager.setSettingsTemplate('grid', null)).rejects.toThrow(
        'locked'
      );

      expect(manager.getSettingsTemplate('grid')).toEqual({ cardSize: 300 });
    });

    // The rollback must not overwrite a newer template saved while the failing write was pending
    it('keeps a later template when an earlier overlapping save fails', async () => {
      const failure = deferSaveFailure(mockPlugin);
      const first = manager.setSettingsTemplate('grid', { cardSize: 300 });

      await manager.setSettingsTemplate('grid', { cardSize: 400 });
      failure.reject(new Error('locked'));

      await expect(first).rejects.toThrow('locked');
      expect(manager.getSettingsTemplate('grid')).toEqual({ cardSize: 400 });
    });
  });

  describe('cleanupTemplateSettings (via load)', () => {
    it('should remove stale keys not in ViewDefaults', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardSize: 400, deletedSetting: 'stale' } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('deletedSetting');
      expect(template?.cardSize).toBe(400);
      expect(mockPlugin.saveData).toHaveBeenCalled();
    });

    it('should delete values with wrong type (string instead of number)', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { thumbnailSize: 'compact', cardSize: 400 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('thumbnailSize');
      expect(template?.cardSize).toBe(400);
    });

    it('should delete values with wrong type (number instead of string)', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { imageProperty: 123, cardSize: 400 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('imageProperty');
      expect(template?.cardSize).toBe(400);
    });

    it('should delete values with wrong type (string instead of boolean)', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { masonry: { showNoteContent: 'yes', cardSize: 400 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('masonry');
      expect(template).not.toHaveProperty('showNoteContent');
      expect(template?.cardSize).toBe(400);
    });

    it('should delete null values (typeof null !== any expected type)', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardSize: null, imageProperty: null } },
      });
      await manager.load();

      // Template removed entirely since all settings cleaned
      const template = manager.getSettingsTemplate('grid');
      expect(template).toBeUndefined();
    });

    it('should reset invalid enum values to the default and drop them as sparse', async () => {
      // The reset now lands on VIEW_DEFAULTS' own default ('inline') with no
      // overlay to keep it, so the sparse pass strips it like any other
      // default-equal key — a second key proves the rest of the template survives.
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: {
          grid: { propertyNamePosition: 'invalid-mode', cardSize: 400 },
        },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('propertyNamePosition');
      expect(template?.cardSize).toBe(400);
    });

    it('should drop an invalid enum value that repairs to a stripped default', async () => {
      // The repair lands on the field's default, so the sparse pass then removes
      // the only key in the template.
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { imagePosition: 'invalid-pos' } },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')).toBeUndefined();
    });

    it('should keep valid enum values', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { imageFormat: 'cover' } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template?.imageFormat).toBe('cover');
    });

    it("should strip a template minimumColumns equal to its own view type's default", async () => {
      // A template holds the resolved number, and the template store's
      // minimumColumns rule strips it against the view type's own default
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { masonry: { minimumColumns: 2 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('masonry');
      // minimumColumns=2 is the masonry default, so it gets removed by sparse cleanup
      expect(template).toBeUndefined();
    });

    it('should preserve non-default minimumColumns in grid templates', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { minimumColumns: 2 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      // Grid default is 1, so 2 is non-default and preserved
      expect(template?.minimumColumns).toBe(2);
    });

    it('should delete a template minimumColumns that is neither 1 nor 2', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { minimumColumns: 3, cardSize: 400 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('minimumColumns');
      expect(template?.cardSize).toBe(400);
    });

    it('should remove keys matching VIEW_DEFAULTS (sparse cleanup)', async () => {
      // cardSize=300 matches VIEW_DEFAULTS, imageFormat="cover" doesn't
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardSize: 300, imageFormat: 'cover' } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('cardSize');
      expect(template?.imageFormat).toBe('cover');
    });

    it('should remove template entirely when all settings cleaned', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { deletedKey: 'stale' } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).toBeUndefined();
    });

    it("should keep a template's non-default propertyNamePosition ('hide')", async () => {
      // 'inline' is now the plain VIEW_DEFAULTS default, so 'hide' is a genuine
      // non-default choice and survives sparse cleanup like any other value.
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { propertyNamePosition: 'hide' } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template?.propertyNamePosition).toBe('hide');
    });

    it("should drop a template's propertyNamePosition matching the default ('inline')", async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { propertyNamePosition: 'inline', cardSize: 400 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('propertyNamePosition');
      expect(template?.cardSize).toBe(400);
    });

    it('should not trigger save when no cleanup needed', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardSize: 400 } },
      });
      await manager.load();

      // No save call from cleanup — only loadData was called
      expect(mockPlugin.saveData).not.toHaveBeenCalled();
    });

    it('should handle empty templates', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: {} },
      });
      await manager.load();

      // Empty template is harmless (no overrides) — no cleanup triggered
      expect(mockPlugin.saveData).not.toHaveBeenCalled();
    });

    it('should strip a template minimumColumns stored as a YAML-style string', async () => {
      // Only a view's config holds the dropdown's 'one'/'two' spelling — a
      // template holds the resolved number, so a string here is a real mistype.
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { minimumColumns: 'two', cardSize: 400 } },
      });
      await manager.load();

      const template = manager.getSettingsTemplate('grid');
      expect(template).not.toHaveProperty('minimumColumns');
      expect(template?.cardSize).toBe(400);
    });

    it('should clamp an out-of-range template number to the slider bounds', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardSize: 5000 } },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')?.cardSize).toBe(800);
    });

    it('should clamp a template number below the slider minimum', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { subtitleLines: 0 } },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')?.subtitleLines).toBe(1);
    });

    it('should not round a fractional field within range', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { imageRatio: 1.35 } },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')?.imageRatio).toBe(1.35);
    });

    it('should round a fractional value on a non-fractional field', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardGap: 10.6 } },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')?.cardGap).toBe(11);
    });

    it('should leave an in-range template number untouched', async () => {
      mockPlugin.loadData = vi.fn().mockResolvedValue({
        templates: { grid: { cardSize: 500 } },
      });
      await manager.load();

      expect(manager.getSettingsTemplate('grid')?.cardSize).toBe(500);
    });
  });

  describe('clearSettingsTemplates', () => {
    it('should remove both templates in exactly one save', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      await manager.setSettingsTemplate('masonry', { cardSize: 250 });
      (mockPlugin.saveData as Mock).mockClear();

      await manager.clearSettingsTemplates();

      expect(manager.getSettingsTemplate('grid')).toBeUndefined();
      expect(manager.getSettingsTemplate('masonry')).toBeUndefined();
      expect(mockPlugin.saveData).toHaveBeenCalledTimes(1);
    });

    it('broadcasts the change once for each kind that held a template', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      await manager.setSettingsTemplate('masonry', { cardSize: 250 });
      const trigger = vi.mocked(mockPlugin.app.workspace.trigger);
      trigger.mockClear();

      await manager.clearSettingsTemplates();

      expect(trigger).toHaveBeenCalledTimes(2);
      expect(trigger).toHaveBeenCalledWith(SETTINGS_TEMPLATE_CHANGE, 'grid');
      expect(trigger).toHaveBeenCalledWith(SETTINGS_TEMPLATE_CHANGE, 'masonry');
    });

    it('broadcasts nothing for a kind that held no template', async () => {
      await manager.setSettingsTemplate('masonry', { cardSize: 250 });
      const trigger = vi.mocked(mockPlugin.app.workspace.trigger);
      trigger.mockClear();

      await manager.clearSettingsTemplates();

      expect(trigger).toHaveBeenCalledTimes(1);
      expect(trigger).toHaveBeenCalledWith(SETTINGS_TEMPLATE_CHANGE, 'masonry');
    });

    it('skips the save and the broadcast when neither kind holds a template', async () => {
      const trigger = vi.mocked(mockPlugin.app.workspace.trigger);
      vi.mocked(mockPlugin.saveData).mockClear();
      trigger.mockClear();

      await manager.clearSettingsTemplates();

      expect(mockPlugin.saveData).not.toHaveBeenCalled();
      expect(trigger).not.toHaveBeenCalled();
    });

    // The rollback must not overwrite a template saved while the failing clear was pending
    it('keeps a template saved while a failing clear was pending', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      const failure = deferSaveFailure(mockPlugin);
      const clearing = manager.clearSettingsTemplates();

      await manager.setSettingsTemplate('grid', { cardSize: 400 });
      failure.reject(new Error('locked'));

      await expect(clearing).rejects.toThrow('locked');
      expect(manager.getSettingsTemplate('grid')).toEqual({ cardSize: 400 });
    });

    it('rejects, restores both templates and broadcasts nothing when the save fails', async () => {
      await manager.setSettingsTemplate('grid', { cardSize: 300 });
      await manager.setSettingsTemplate('masonry', { cardSize: 250 });
      const trigger = vi.mocked(mockPlugin.app.workspace.trigger);
      trigger.mockClear();
      vi.mocked(mockPlugin.saveData).mockRejectedValueOnce(new Error('locked'));

      await expect(manager.clearSettingsTemplates()).rejects.toThrow('locked');

      expect(manager.getSettingsTemplate('grid')).toEqual({ cardSize: 300 });
      expect(manager.getSettingsTemplate('masonry')).toEqual({ cardSize: 250 });
      expect(trigger).not.toHaveBeenCalled();
    });
  });
});

/** Holds the plugin's next save open until `reject` fails it; every later save resolves as before. */
function deferSaveFailure(plugin: { saveData: unknown }): {
  reject: (error: Error) => void;
} {
  let reject: (error: Error) => void = () => {};
  vi.mocked(plugin.saveData as Plugin['saveData']).mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, rejectSave) => {
        reject = rejectSave;
      })
  );
  return { reject: (error) => reject(error) };
}

/** A manager over a plugin whose data.json holds `data`. */
function managerLoading(data: unknown) {
  const plugin = {
    loadData: vi.fn().mockResolvedValue(data),
    saveData: vi.fn().mockResolvedValue(undefined),
    app: { workspace: { trigger: vi.fn() } },
  };
  return {
    plugin,
    manager: new PersistenceManager(plugin as unknown as Plugin),
  };
}

// An older build stored a template saved from all-default settings as {} — no overrides at all
describe('PersistenceManager — load drops an empty template', () => {
  it('drops a stored {} template that cleanup finds nothing to change in', async () => {
    const { manager } = managerLoading({
      templates: { grid: {}, masonry: { cardSize: 400 } },
    });

    await manager.load();

    expect(manager.getSettingsTemplate('grid')).toBeUndefined();
    expect(manager.getSettingsTemplate('masonry')).toEqual({ cardSize: 400 });
  });

  it('leaves the dropped template out of the next save', async () => {
    const { plugin, manager } = managerLoading({ templates: { grid: {} } });
    await manager.load();

    await manager.setPluginSettings({ smartTimestamp: true });

    expect(plugin.saveData).toHaveBeenLastCalledWith({
      pluginSettings: { smartTimestamp: true },
    });
  });
});

describe('PersistenceManager — load validates plugin setting enums', () => {
  it('deletes a hand-edited revealInNotebookNavigator value the dropdown never offers', async () => {
    const { plugin, manager } = managerLoading({
      pluginSettings: {
        revealInNotebookNavigator: 'bogus',
        folderCommands: false,
      },
    });

    await manager.load();

    expect(manager.getPluginSettings().revealInNotebookNavigator).toBe(
      'disable'
    );
    expect(plugin.saveData).toHaveBeenCalledWith({
      pluginSettings: { folderCommands: false },
    });
  });

  it('keeps a listed non-default value', async () => {
    const { plugin, manager } = managerLoading({
      pluginSettings: { revealInNotebookNavigator: 'tags' },
    });

    await manager.load();

    expect(manager.getPluginSettings().revealInNotebookNavigator).toBe('tags');
    expect(plugin.saveData).not.toHaveBeenCalled();
  });

  it('deletes a hand-edited DisplaySettings select value the dropdown never offers', async () => {
    const { plugin, manager } = managerLoading({
      pluginSettings: { omitFirstLine: 'bogus', folderCommands: false },
    });

    await manager.load();

    expect(manager.getPluginSettings().omitFirstLine).toBe('ifMatchesTitle');
    expect(plugin.saveData).toHaveBeenCalledWith({
      pluginSettings: { folderCommands: false },
    });
  });
});
