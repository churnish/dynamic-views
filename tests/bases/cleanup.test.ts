import { vi } from 'vitest';
import { App, TFile } from 'obsidian';
import { cleanUpBaseFile } from '../../src/bases/utils';

// VIEW_DEFAULTS is derived from the real module rather than hand-copied:
// ALLOWED_VIEW_KEYS and both sparse-cleanup passes are spread from
// Object.keys(VIEW_DEFAULTS), so a key missing from a copied table reads as
// unrecognised and cleanUpBaseFile silently deletes it from the .base file.
vi.mock('../../src/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/constants')>();
  return {
    ...actual,
    VIEW_DEFAULTS: {
      ...actual.VIEW_DEFAULTS,
      // Two deliberate fixture deviations from the shipped defaults, so the
      // repair and sparse passes are exercised against values a .base file
      // under test does not already happen to match.
      rightPropertyPosition: 'right',
      urlProperty: 'url',
    },
  };
});

function createMockFile(path: string): TFile {
  const file = new TFile();
  file.path = path;
  file.name = path.split('/').pop() ?? path;
  file.basename = file.name.replace(/\.base$/, '');
  file.extension = 'base';
  file.stat = { ctime: 0, mtime: 0, size: 0 };
  return file;
}

function createMockPlugin() {
  return {
    persistenceManager: {
      migrateBasesState: vi.fn().mockResolvedValue(undefined),
      getSettingsTemplate: vi.fn().mockReturnValue(undefined),
    },
  } as any;
}

/**
 * Set up vault.process to capture the callback transformation.
 * Returns a function that retrieves the transformed data after cleanUpBaseFile runs.
 */
function setupVaultProcess(app: App, data: unknown): () => unknown {
  const content = JSON.stringify(data);
  let transformedContent: string = content;

  app.vault.process = vi.fn(async (_file: TFile, fn: (c: string) => string) => {
    transformedContent = fn(content);
    return transformedContent;
  });

  return () => {
    try {
      return JSON.parse(transformedContent);
    } catch {
      return transformedContent;
    }
  };
}

describe('cleanUpBaseFile', () => {
  let app: App;
  let plugin: ReturnType<typeof createMockPlugin>;

  beforeEach(() => {
    app = new App();
    plugin = createMockPlugin();
  });

  it('should return null for non-.base files', async () => {
    const file = createMockFile('test.md');
    const result = await cleanUpBaseFile(app, file, plugin);
    expect(result).toBeNull();
  });

  it('should return null for null file', async () => {
    const result = await cleanUpBaseFile(app, null, plugin);
    expect(result).toBeNull();
  });

  it('should return empty map when no views exist', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, { views: [] });

    const result = await cleanUpBaseFile(app, file, plugin);
    expect(result).toEqual(new Map());
  });

  it('should skip non-dynamic-views view types', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, {
      views: [{ type: 'table', name: 'Table View' }],
    });

    const result = await cleanUpBaseFile(app, file, plugin);
    expect(result).toEqual(new Map());
  });

  it('should remove stale keys not in ALLOWED_VIEW_KEYS', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'My View',
          id: 'abc123-My View',
          cardSize: 400,
          deletedSetting: 'stale',
          listMarker: 'bullet', // Not in allowed keys
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('deletedSetting');
    expect(result.views[0]).not.toHaveProperty('listMarker');
    expect(result.views[0].cardSize).toBe(400);
  });

  it('should preserve stored titleProperty/subtitleProperty keys', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'My View',
          id: 'abc123-My View',
          cardSize: 400,
          titleProperty: 'file.name',
          subtitleProperty: 'note.author',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].titleProperty).toBe('file.name');
    expect(result.views[0].subtitleProperty).toBe('note.author');
    expect(result.views[0].cardSize).toBe(400);
  });

  // Both left VIEW_DEFAULTS, so ALLOWED_VIEW_KEYS — spread from it — no longer
  // admits them and the generic filter strips them with every other stale key.
  it('should strip the retired display toggles', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'My View',
          id: 'abc123-My View',
          displayFirstAsTitle: true,
          displaySecondAsSubtitle: true,
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('displayFirstAsTitle');
    expect(result.views[0]).not.toHaveProperty('displaySecondAsSubtitle');
  });

  it('should delete values with wrong type', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          thumbnailSize: 'compact', // string instead of number
          cardSize: 400,
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('thumbnailSize');
    expect(result.views[0].cardSize).toBe(400);
  });

  // The reset reads VIEW_DEFAULTS directly, not the head of the option list —
  // titleColor's list leads with 'faint' while its default is 'normal', so a
  // head-of-list reset would silently repaint every invalid colour.
  // propertyNames shows the repair in the file: BASES_DEFAULTS overrides it, so
  // the sparse pass leaves the repaired value behind instead of stripping it.
  it('should reset invalid enum values to the default', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          propertyNames: 'invalid-mode',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].propertyNames).toBe('hide');
  });

  // Same repair on a key the sparse pass does strip: the invalid value becomes
  // the default, and a default-valued key is not persisted.
  it('should drop an invalid enum value that repairs to a stripped default', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          imagePosition: 'invalid-pos',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].imagePosition).toBeUndefined();
  });

  it('should preserve a valid non-default enum value', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          imagePosition: 'top',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].imagePosition).toBe('top');
  });

  it('should remove keys matching VIEW_DEFAULTS (sparse cleanup)', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          cardSize: 300, // matches VIEW_DEFAULTS
          imageFormat: 'cover', // doesn't match
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('cardSize');
    expect(result.views[0].imageFormat).toBe('cover');
  });

  it('should skip sparse cleanup for BASES_DEFAULTS keys', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          // VIEW_DEFAULTS.propertyNames = "hide", but BASES_DEFAULTS overrides to
          // "inline", so this value should NOT be removed by sparse cleanup
          propertyNames: 'hide',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].propertyNames).toBe('hide');
  });

  it('should preserve BASES_DEFAULTS key even when matching VIEW_DEFAULTS, while removing non-BASES_DEFAULTS key', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          // propertyNames: "hide" matches VIEW_DEFAULTS, but it's in BASES_DEFAULTS — preserve
          propertyNames: 'hide',
          // cardSize: 300 matches VIEW_DEFAULTS and is NOT in BASES_DEFAULTS — remove
          cardSize: 300,
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].propertyNames).toBe('hide');
    expect(result.views[0]).not.toHaveProperty('cardSize');
  });

  it('should preserve minimumColumns (YAML strings not type-checked)', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          minimumColumns: 'two',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    // minimumColumns skipped for type check, "two" is valid enum, and
    // YAML "two" !== VIEW_DEFAULTS number 1, so preserved by sparse cleanup
    expect(result.views[0].minimumColumns).toBe('two');
  });

  it('should generate view IDs for named views without IDs', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'New View',
        },
      ],
    });

    const viewIds = await cleanUpBaseFile(app, file, plugin);

    expect(viewIds?.get('New View')).toBeDefined();
    expect(viewIds?.get('New View')?.isNew).toBe(true);
    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].id).toMatch(/^[0-9a-z]{6} New View$/);
  });

  it('should migrate basesState when view is renamed', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Renamed View',
          id: 'abc123-Old Name', // name in ID doesn't match current name
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    expect(plugin.persistenceManager.migrateBasesState).toHaveBeenCalledWith(
      'abc123-Old Name',
      expect.stringContaining(' Renamed View')
    );
  });

  it('should not migrate when view ID is duplicated', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'View A',
          id: 'abc123-Original',
        },
        {
          type: 'dynamic-views-grid',
          name: 'View B',
          id: 'abc123-Original', // duplicate ID — indicates copy, not rename
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    // No migration for duplicated IDs (it's a copy, not a rename)
    expect(plugin.persistenceManager.migrateBasesState).not.toHaveBeenCalled();
  });

  it('should handle invalid YAML gracefully', async () => {
    const file = createMockFile('test.base');
    app.vault.process = vi.fn(
      async (_file: TFile, fn: (c: string) => string) => {
        return fn('not-valid-json');
      }
    );

    const result = await cleanUpBaseFile(app, file, plugin);
    // parseYaml (mocked as JSON.parse) throws, callback returns original content
    expect(result).toEqual(new Map());
  });

  it('should handle content without views array', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, { otherKey: 'value' });

    const result = await cleanUpBaseFile(app, file, plugin);
    expect(result).toEqual(new Map());
  });

  it('should return content unchanged when no cleanup needed', async () => {
    const file = createMockFile('test.base');
    const originalData = {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          imageFormat: 'cover',
        },
      ],
    };
    const getResult = setupVaultProcess(app, originalData);

    await cleanUpBaseFile(app, file, plugin);

    // When changeCount is 0, callback returns original content string (not stringifyYaml)
    const result = getResult();
    expect(typeof result).toBe('object');
    expect((result as any).views[0].imageFormat).toBe('cover');
  });

  it('should preserve VIEW_DEFAULTS values when template conflicts', async () => {
    const file = createMockFile('test.base');
    plugin.persistenceManager.getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          imageFormat: 'thumbnail', // matches VIEW_DEFAULTS but conflicts with template
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].imageFormat).toBe('thumbnail'); // preserved
  });

  it('should strip VIEW_DEFAULTS values when no template conflict', async () => {
    const file = createMockFile('test.base');
    plugin.persistenceManager.getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster', // template only has imageFormat
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          id: 'abc-Test',
          cardSize: 300, // matches VIEW_DEFAULTS, NOT in template
          imageFormat: 'thumbnail', // matches VIEW_DEFAULTS, IS in template
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('cardSize'); // stripped
    expect(result.views[0].imageFormat).toBe('thumbnail'); // preserved
  });

  it('should return isNew=true for new views and isNew=false for existing', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, {
      views: [
        { type: 'dynamic-views-grid', name: 'New View' },
        { type: 'dynamic-views-grid', name: 'Old View', id: 'abc-Old View' },
      ],
    });

    const viewIds = await cleanUpBaseFile(app, file, plugin);
    expect(viewIds?.get('New View')?.isNew).toBe(true);
    expect(viewIds?.get('Old View')?.isNew).toBe(false);
  });

  it('should return isNew=false for renamed views', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Renamed View',
          id: 'abc123-Old Name',
        },
      ],
    });

    const viewIds = await cleanUpBaseFile(app, file, plugin);
    expect(viewIds?.get('Renamed View')?.isNew).toBe(false);
  });

  it('should convert numeric minimumColumns in template to YAML string for new views', async () => {
    const file = createMockFile('test.base');

    // Template with minimumColumns: 2 (number) → YAML should get 'two'
    plugin.persistenceManager.getSettingsTemplate.mockReturnValue({
      minimumColumns: 2,
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'New View',
          // No id — treated as new view
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].minimumColumns).toBe('two');

    // Now test minimumColumns: 1 → 'one'
    plugin.persistenceManager.getSettingsTemplate.mockReturnValue({
      minimumColumns: 1,
    });
    const getResult2 = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Another New View',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result2 = getResult2() as { views: Record<string, unknown>[] };
    expect(result2.views[0].minimumColumns).toBe('one');
  });

  it('should overwrite pre-existing schema default keys with template values for new views', async () => {
    const file = createMockFile('test.base');

    // Template overrides imageFormat to 'poster'
    plugin.persistenceManager.getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    // New view (no id) already has imageFormat: 'thumbnail' — Obsidian pre-populates
    // schema defaults in the YAML before cleanUpBaseFile runs
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'New View',
          imageFormat: 'thumbnail',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    // Template must unconditionally overwrite the pre-existing schema default
    expect(result.views[0].imageFormat).toBe('poster');
  });

  it('should not inject template values into existing view YAML', async () => {
    const file = createMockFile('test.base');
    plugin.persistenceManager.getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
      cardSize: 500,
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Existing',
          id: 'abc-Existing',
        },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('imageFormat');
    expect(result.views[0]).not.toHaveProperty('cardSize');
  });

  it('should seed titleProperty for a new view', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'New View' }],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].titleProperty).toBe('file.name');
  });

  // Obsidian pre-populates the schema default, which is the empty string, so the
  // seed has to test the value rather than key presence.
  it('should seed titleProperty over a pre-populated empty string', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        { type: 'dynamic-views-grid', name: 'New View', titleProperty: '' },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].titleProperty).toBe('file.name');
  });

  // The id is the discriminator: a view that has been through cleanup has one,
  // so a title the user cleared stays cleared and a pre-existing view stays
  // titleless.
  it('should not seed titleProperty for a view that already has an id', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        { type: 'dynamic-views-grid', name: 'Existing', id: 'abc123 Existing' },
      ],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('titleProperty');
  });

  it('should let a template title win over the seed', async () => {
    const file = createMockFile('test.base');
    plugin.persistenceManager.getSettingsTemplate.mockReturnValue({
      titleProperty: 'note.heading',
    });
    const getResult = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'New View' }],
    });

    await cleanUpBaseFile(app, file, plugin);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].titleProperty).toBe('note.heading');
  });

  it('should leave a seeded view unchanged on a second pass', async () => {
    const file = createMockFile('test.base');
    const getFirst = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'New View' }],
    });
    await cleanUpBaseFile(app, file, plugin);
    const first = getFirst();

    const getSecond = setupVaultProcess(app, first);
    await cleanUpBaseFile(app, file, plugin);

    expect(getSecond()).toEqual(first);
  });
});
