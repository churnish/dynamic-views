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
      rightSidePropertyPosition: 'right',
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

function createMockGetSettingsTemplate() {
  return vi.fn().mockReturnValue(undefined);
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
  let getSettingsTemplate: ReturnType<typeof createMockGetSettingsTemplate>;

  beforeEach(() => {
    app = new App();
    getSettingsTemplate = createMockGetSettingsTemplate();
  });

  it('should return null for non-.base files', async () => {
    const file = createMockFile('test.md');
    const result = await cleanUpBaseFile(app, file, getSettingsTemplate);
    expect(result).toBeNull();
  });

  it('should return null for null file', async () => {
    const result = await cleanUpBaseFile(app, null, getSettingsTemplate);
    expect(result).toBeNull();
  });

  it('should return empty map when no views exist', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, { views: [] });

    const result = await cleanUpBaseFile(app, file, getSettingsTemplate);
    expect(result).toEqual(new Map());
  });

  it('should skip non-dynamic-views view types', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, {
      views: [{ type: 'table', name: 'Table View' }],
    });

    const result = await cleanUpBaseFile(app, file, getSettingsTemplate);
    expect(result).toEqual(new Map());
  });

  // Empty rather than null: the guard returns from inside vault.process before the
  // view loop, so the Map is built but never filled. The caller tells the two apart
  // to know whether the view it asked about was actually processed.
  //
  // The fixture's second view carries a stale key that a normal pass would strip —
  // proving the guard returns before the view loop runs at all, for any view,
  // not just the missing one.
  it('should return the file content unchanged, string for string, when the calling view is absent from the file', async () => {
    const file = createMockFile('test.base');
    const data = {
      views: [
        { type: 'dynamic-views-grid', name: 'Existing', newView: false },
        {
          type: 'dynamic-views-grid',
          name: 'Other',
          newView: false,
          staleKey: 'should survive untouched',
        },
      ],
    };
    const content = JSON.stringify(data);
    let returned: string | undefined;
    app.vault.process = vi.fn(
      async (_file: TFile, fn: (c: string) => string) => {
        returned = fn(content);
        return returned;
      }
    );

    const result = await cleanUpBaseFile(
      app,
      file,
      getSettingsTemplate,
      'Not Yet Saved'
    );

    expect(result).toEqual(new Map());
    expect(returned).toBe(content);
  });

  it('should remove stale keys not in ALLOWED_VIEW_KEYS', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'My View',
          newView: false,
          cardSize: 400,
          deletedSetting: 'stale',
          listMarker: 'bullet', // Not in allowed keys
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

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
          newView: false,
          cardSize: 400,
          titleProperty: 'file.name',
          subtitleProperty: 'note.author',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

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
          newView: false,
          displayFirstAsTitle: true,
          displaySecondAsSubtitle: true,
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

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
          newView: false,
          thumbnailSize: 'compact', // string instead of number
          cardSize: 400,
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('thumbnailSize');
    expect(result.views[0].cardSize).toBe(400);
  });

  // The reset reads VIEW_DEFAULTS directly, not the head of the option list —
  // titleColor's list leads with 'faint' while its default is 'normal', so a
  // head-of-list reset would silently repaint every invalid colour.
  // propertyNamePosition shows the repair in the file: BASES_DEFAULTS overrides it, so
  // the sparse pass leaves the repaired value behind instead of stripping it.
  it('should reset invalid enum values to the default', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          newView: false,
          propertyNamePosition: 'invalid-mode',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].propertyNamePosition).toBe('hide');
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
          newView: false,
          imagePosition: 'invalid-pos',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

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
          newView: false,
          imagePosition: 'top',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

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
          newView: false,
          cardSize: 300, // matches VIEW_DEFAULTS
          imageFormat: 'cover', // doesn't match
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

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
          newView: false,
          // VIEW_DEFAULTS.propertyNamePosition = "hide", but BASES_DEFAULTS overrides to
          // "inline", so this value should NOT be removed by sparse cleanup
          propertyNamePosition: 'hide',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].propertyNamePosition).toBe('hide');
  });

  it('should preserve BASES_DEFAULTS key even when matching VIEW_DEFAULTS, while removing non-BASES_DEFAULTS key', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          newView: false,
          // propertyNamePosition: "hide" matches VIEW_DEFAULTS, but it's in BASES_DEFAULTS — preserve
          propertyNamePosition: 'hide',
          // cardSize: 300 matches VIEW_DEFAULTS and is NOT in BASES_DEFAULTS — remove
          cardSize: 300,
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].propertyNamePosition).toBe('hide');
    expect(result.views[0]).not.toHaveProperty('cardSize');
  });

  it('should preserve minimumColumns (YAML strings not type-checked)', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          newView: false,
          minimumColumns: 'two',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    // minimumColumns skipped for type check, "two" is valid enum, and
    // YAML "two" !== VIEW_DEFAULTS number 1, so preserved by sparse cleanup
    expect(result.views[0].minimumColumns).toBe('two');
  });

  it('should handle invalid YAML gracefully', async () => {
    const file = createMockFile('test.base');
    app.vault.process = vi.fn(
      async (_file: TFile, fn: (c: string) => string) => {
        return fn('not-valid-json');
      }
    );

    const result = await cleanUpBaseFile(app, file, getSettingsTemplate);
    // parseYaml (mocked as JSON.parse) throws, callback returns original content
    expect(result).toEqual(new Map());
  });

  it('should handle content without views array', async () => {
    const file = createMockFile('test.base');
    setupVaultProcess(app, { otherKey: 'value' });

    const result = await cleanUpBaseFile(app, file, getSettingsTemplate);
    expect(result).toEqual(new Map());
  });

  it('should return content unchanged when no cleanup needed', async () => {
    const file = createMockFile('test.base');
    const originalData = {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          newView: false,
          imageFormat: 'cover',
        },
      ],
    };
    const getResult = setupVaultProcess(app, originalData);

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    // When changeCount is 0, callback returns original content string (not stringifyYaml)
    const result = getResult();
    expect(typeof result).toBe('object');
    expect((result as any).views[0].imageFormat).toBe('cover');
  });

  it('should preserve VIEW_DEFAULTS values when template conflicts', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          newView: false,
          imageFormat: 'thumbnail', // matches VIEW_DEFAULTS but conflicts with template
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].imageFormat).toBe('thumbnail'); // preserved
  });

  it('should strip VIEW_DEFAULTS values when no template conflict', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster', // template only has imageFormat
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Test',
          newView: false,
          cardSize: 300, // matches VIEW_DEFAULTS, NOT in template
          imageFormat: 'thumbnail', // matches VIEW_DEFAULTS, IS in template
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('cardSize'); // stripped
    expect(result.views[0].imageFormat).toBe('thumbnail'); // preserved
  });

  it('should convert numeric minimumColumns in template to YAML string for new views', async () => {
    const file = createMockFile('test.base');

    // Template with minimumColumns: 2 (number) → YAML should get 'two'
    getSettingsTemplate.mockReturnValue({
      minimumColumns: 2,
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'New View',
          // No newView marker — treated as new view
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].minimumColumns).toBe('two');

    // Now test minimumColumns: 1 → 'one'
    getSettingsTemplate.mockReturnValue({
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

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result2 = getResult2() as { views: Record<string, unknown>[] };
    expect(result2.views[0].minimumColumns).toBe('one');
  });

  // Obsidian does NOT pre-populate schema defaults: addView constructs the view
  // with no data, and display() only reads `config.get(key) ?? default`. Every
  // template key is therefore absent on a genuinely new view, and gap-fill writes
  // all of them.
  it('should write a template value into a key the new view does not carry', async () => {
    const file = createMockFile('test.base');

    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'New View',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].imageFormat).toBe('poster');
  });

  // An uninitialized view is not necessarily a new one: a view only ever rendered
  // inside a note stays uninitialized until it is opened standalone, and the keys
  // it carries by then are its user's own, set through the embed toolbar.
  it('should leave a key the uninitialized view already carries alone', async () => {
    const file = createMockFile('test.base');

    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Embed-configured View',
          imageFormat: 'cover',
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].imageFormat).toBe('cover');
  });

  it('should not inject template values into existing view YAML', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
      cardSize: 500,
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Existing',
          newView: false,
        },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('imageFormat');
    expect(result.views[0]).not.toHaveProperty('cardSize');
  });

  it('should seed titleProperty for a new view', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'New View' }],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].titleProperty).toBe('file.name');
  });

  // The seed tests key PRESENCE, not the value: a Bases property picker clears by
  // deleting the key, so a stored '' never came from the picker and a view that
  // carries one is left titleless. The key then goes too — '' matches
  // VIEW_DEFAULTS.titleProperty, which is not a BASES_DEFAULTS key, so the sparse
  // pass drops it. Absent resolves to '' at read time, the same outcome.
  it('should leave a view carrying an empty titleProperty titleless', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [
        { type: 'dynamic-views-grid', name: 'New View', titleProperty: '' },
      ],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('titleProperty');
  });

  it('should let a template title win over the seed', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      titleProperty: 'note.heading',
    });
    const getResult = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'New View' }],
    });

    await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].titleProperty).toBe('note.heading');
  });

  // The only idempotency coverage: pass one seeds and stamps the marker, pass two
  // must find nothing left to do.
  it('should leave a seeded view unchanged on a second pass', async () => {
    const file = createMockFile('test.base');
    const getFirst = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'New View' }],
    });
    await cleanUpBaseFile(app, file, getSettingsTemplate);
    const first = getFirst();

    const getSecond = setupVaultProcess(app, first);
    await cleanUpBaseFile(app, file, getSettingsTemplate);

    expect(getSecond()).toEqual(first);
  });
  // The retired id is the only evidence an upgraded view was already initialized.
  // Run with a template present so a stamp would be visible.
  it('should map a legacy id to newView: false without seeding or stamping', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Legacy',
          id: 'abc123 Legacy',
          cardSize: 500,
        },
      ],
    });

    const newViewByName = await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].newView).toBe(false);
    expect(result.views[0]).not.toHaveProperty('id');
    expect(result.views[0]).not.toHaveProperty('imageFormat');
    expect(result.views[0].cardSize).toBe(500);
    expect(result.views[0]).not.toHaveProperty('titleProperty');
    expect(newViewByName?.get('Legacy')).toBe(false);
  });

  // The marker `newView` replaced, removed without a mapping. Gap-fill would
  // already protect this view's settings, but not a title its user cleared by
  // deleting the key — the mapping is what stops the seed putting it back.
  it('should map the retired initialized marker to newView: false without seeding or stamping', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Upgraded',
          '_dynamic-views-initialized': true,
          cardSize: 500,
        },
      ],
    });

    const newViewByName = await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].newView).toBe(false);
    expect(result.views[0]).not.toHaveProperty('_dynamic-views-initialized');
    expect(result.views[0]).not.toHaveProperty('imageFormat');
    expect(result.views[0]).not.toHaveProperty('titleProperty');
    expect(result.views[0].cardSize).toBe(500);
    expect(newViewByName?.get('Upgraded')).toBe(false);
  });

  it('should seed a view with neither marker and stamp it initialized', async () => {
    const file = createMockFile('test.base');
    const getResult = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'Fresh' }],
    });

    const newViewByName = await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].titleProperty).toBe('file.name');
    expect(result.views[0].newView).toBe(false);
    expect(newViewByName?.get('Fresh')).toBe(true);
  });

  it('should leave a view marked newView: false alone', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [{ type: 'dynamic-views-grid', name: 'Existing', newView: false }],
    });

    const newViewByName = await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0]).not.toHaveProperty('titleProperty');
    expect(result.views[0]).not.toHaveProperty('imageFormat');
    expect(newViewByName?.get('Existing')).toBe(false);
  });

  // Duplicating a view copies the whole entry, marker included — so the copy is an
  // existing view under a new name, and stamping it would overwrite settings the
  // user chose on the original.
  it('should carry newView: false into a duplicated view without re-stamping', async () => {
    const file = createMockFile('test.base');
    getSettingsTemplate.mockReturnValue({
      imageFormat: 'poster',
    });
    const getResult = setupVaultProcess(app, {
      views: [
        {
          type: 'dynamic-views-grid',
          name: 'Original',
          newView: false,
          imageFormat: 'cover',
        },
        {
          type: 'dynamic-views-grid',
          name: 'Original copy',
          newView: false,
          imageFormat: 'cover',
        },
      ],
    });

    const newViewByName = await cleanUpBaseFile(app, file, getSettingsTemplate);

    const result = getResult() as { views: Record<string, unknown>[] };
    expect(result.views[0].imageFormat).toBe('cover');
    expect(result.views[1].imageFormat).toBe('cover');
    expect(newViewByName?.get('Original')).toBe(false);
    expect(newViewByName?.get('Original copy')).toBe(false);
  });
});
