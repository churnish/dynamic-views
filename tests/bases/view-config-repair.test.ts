import {
  applyViewConfigPatch,
  planViewConfigRepair,
  readViewConfigRecord,
} from '../../src/bases/view-config-repair';
import { createBasesConfigStub } from '../helpers/bases-config';
import type { SettingsTemplate } from '../../src/types';

/**
 * Apply a planViewConfigRepair() patch to a copy of `record`, via the same
 * applyViewConfigPatch() createBaseFile uses on a live view object.
 */
function applyPatch(
  record: Record<string, unknown>,
  patch: Map<string, unknown>
): Record<string, unknown> {
  const result = { ...record };
  applyViewConfigPatch(result, patch);
  return result;
}

/** planViewConfigRepair() against a Grid view record, patch applied — the shape every per-view assertion below reads. */
function repairedGrid(
  record: Record<string, unknown>,
  template?: SettingsTemplate
): Record<string, unknown> {
  return applyPatch(record, planViewConfigRepair(record, 'grid', template));
}

/** A view's data record as `config.getAll()` returns it — `type` and `name` are Bases' own properties and never part of it. */
const baseView = {
  newView: false,
};

describe('planViewConfigRepair', () => {
  it('removes stale keys not in ALLOWED_VIEW_KEYS', () => {
    const result = repairedGrid({
      ...baseView,
      cardSize: 400,
      deletedSetting: 'stale',
      listMarker: 'bullet', // Not in allowed keys
    });

    expect(result).not.toHaveProperty('deletedSetting');
    expect(result).not.toHaveProperty('listMarker');
    expect(result.cardSize).toBe(400);
  });

  it('preserves stored titleProperty/subtitleProperty keys', () => {
    const result = repairedGrid({
      ...baseView,
      cardSize: 400,
      titleProperty: 'file.name',
      subtitleProperty: 'note.author',
    });

    expect(result.titleProperty).toBe('file.name');
    expect(result.subtitleProperty).toBe('note.author');
    expect(result.cardSize).toBe(400);
  });

  // Both left VIEW_DEFAULTS, so ALLOWED_VIEW_KEYS — spread from it — no longer
  // admits them and the generic filter strips them with every other stale key.
  it('strips the retired display toggles', () => {
    const result = repairedGrid({
      ...baseView,
      displayFirstAsTitle: true,
      displaySecondAsSubtitle: true,
    });

    expect(result).not.toHaveProperty('displayFirstAsTitle');
    expect(result).not.toHaveProperty('displaySecondAsSubtitle');
  });

  it('deletes values with the wrong type', () => {
    const result = repairedGrid({
      ...baseView,
      thumbnailSize: 'compact', // string instead of number
      cardSize: 400,
    });

    expect(result).not.toHaveProperty('thumbnailSize');
    expect(result.cardSize).toBe(400);
  });

  // The reset reads VIEW_DEFAULTS directly, not the head of the option list —
  // titleColor's list leads with 'faint' while its default is 'normal', so a
  // head-of-list reset would silently repaint every invalid colour.
  // propertyNamePosition shows the repair in the record: BASES_DEFAULTS overrides it,
  // so the sparse pass leaves the repaired value behind instead of stripping it.
  it('resets an invalid enum value to the default', () => {
    const result = repairedGrid({
      ...baseView,
      propertyNamePosition: 'invalid-mode',
    });

    expect(result.propertyNamePosition).toBe('hide');
  });

  // Same repair on a key the sparse pass does strip: the invalid value becomes
  // the default, and a default-valued key is not persisted.
  it('drops an invalid enum value that repairs to a stripped default', () => {
    const result = repairedGrid({
      ...baseView,
      imagePosition: 'invalid-pos',
    });

    expect(result.imagePosition).toBeUndefined();
  });

  it('preserves a valid non-default enum value', () => {
    const result = repairedGrid({
      ...baseView,
      imagePosition: 'top',
    });

    expect(result.imagePosition).toBe('top');
  });

  it('removes keys matching VIEW_DEFAULTS (sparse cleanup)', () => {
    const result = repairedGrid({
      ...baseView,
      cardSize: 300, // matches VIEW_DEFAULTS
      imageFormat: 'cover', // doesn't match
    });

    expect(result).not.toHaveProperty('cardSize');
    expect(result.imageFormat).toBe('cover');
  });

  it('skips sparse cleanup for BASES_DEFAULTS keys', () => {
    const result = repairedGrid({
      ...baseView,
      // VIEW_DEFAULTS.propertyNamePosition = "hide", but BASES_DEFAULTS overrides to
      // "inline", so this value should NOT be removed by sparse cleanup
      propertyNamePosition: 'hide',
    });

    expect(result.propertyNamePosition).toBe('hide');
  });

  it('preserves a BASES_DEFAULTS key even when it matches VIEW_DEFAULTS, while removing a non-BASES_DEFAULTS key', () => {
    const result = repairedGrid({
      ...baseView,
      // propertyNamePosition: "hide" matches VIEW_DEFAULTS, but it's in BASES_DEFAULTS — preserve
      propertyNamePosition: 'hide',
      // cardSize: 300 matches VIEW_DEFAULTS and is NOT in BASES_DEFAULTS — remove
      cardSize: 300,
    });

    expect(result.propertyNamePosition).toBe('hide');
    expect(result).not.toHaveProperty('cardSize');
  });

  it('preserves a non-default minimumColumns value', () => {
    const result = repairedGrid({
      ...baseView,
      minimumColumns: 'two',
    });

    // Grid's own default is 'one', so the non-default 'two' survives sparse cleanup
    expect(result.minimumColumns).toBe('two');
  });

  it('produces an empty patch when nothing needs repair', () => {
    const record = { ...baseView, imageFormat: 'cover' };

    const patch = planViewConfigRepair(record, 'grid', undefined);

    expect(patch.size).toBe(0);
  });

  it('preserves a VIEW_DEFAULTS value when the template conflicts with it', () => {
    const result = repairedGrid(
      {
        ...baseView,
        imageFormat: 'thumbnail', // matches VIEW_DEFAULTS but conflicts with template
      },
      { imageFormat: 'poster' }
    );

    expect(result.imageFormat).toBe('thumbnail'); // preserved
  });

  it('strips a VIEW_DEFAULTS value with no template conflict', () => {
    const result = repairedGrid(
      {
        ...baseView,
        cardSize: 300, // matches VIEW_DEFAULTS, NOT in template
        imageFormat: 'thumbnail', // matches VIEW_DEFAULTS, IS in template
      },
      { imageFormat: 'poster' }
    );

    expect(result).not.toHaveProperty('cardSize'); // stripped
    expect(result.imageFormat).toBe('thumbnail'); // preserved
  });

  it('converts a numeric template minimumColumns to the YAML dropdown string for a new view', () => {
    // Template with minimumColumns: 2 (number) → YAML should get 'two'
    const twoCol = repairedGrid(
      {}, // No newView marker — treated as new view
      { minimumColumns: 2 }
    );
    expect(twoCol.minimumColumns).toBe('two');

    // Now test minimumColumns: 1 → 'one'
    const oneCol = repairedGrid({}, { minimumColumns: 1 });
    expect(oneCol.minimumColumns).toBe('one');
  });

  // Obsidian does NOT pre-populate schema defaults: addView constructs the view
  // with no data, and display() only reads `config.get(key) ?? default`. Every
  // template key is therefore absent on a genuinely new view, and gap-fill writes
  // all of them.
  it('writes a template value into a key the new view does not carry', () => {
    const result = repairedGrid({}, { imageFormat: 'poster' });

    expect(result.imageFormat).toBe('poster');
  });

  // An uninitialized view is not necessarily a new one: a view only ever rendered
  // inside a note stays uninitialized until it is opened standalone, and the keys
  // it carries by then are its user's own, set through the embed toolbar.
  it('leaves a key the uninitialized view already carries alone', () => {
    const result = repairedGrid(
      {
        imageFormat: 'cover',
      },
      { imageFormat: 'poster' }
    );

    expect(result.imageFormat).toBe('cover');
  });

  it('does not inject template values into an existing view', () => {
    const result = repairedGrid(baseView, {
      imageFormat: 'poster',
      cardSize: 500,
    });

    expect(result).not.toHaveProperty('imageFormat');
    expect(result).not.toHaveProperty('cardSize');
  });

  it('seeds titleProperty for a new view', () => {
    const result = repairedGrid({});
    expect(result.titleProperty).toBe('file.name');
  });

  // The seed tests key PRESENCE, not the value: a Bases property picker clears by
  // deleting the key, so a stored '' never came from a picker and a view that
  // carries one is left titleless. The key then goes too — '' matches
  // VIEW_DEFAULTS.titleProperty, which is not a BASES_DEFAULTS key, so the sparse
  // pass drops it. Absent resolves to '' at read time, the same outcome.
  it('leaves a view carrying an empty titleProperty titleless', () => {
    const result = repairedGrid({
      titleProperty: '',
    });

    expect(result).not.toHaveProperty('titleProperty');
  });

  it('lets a template title win over the seed', () => {
    const result = repairedGrid({}, { titleProperty: 'note.heading' });

    expect(result.titleProperty).toBe('note.heading');
  });

  // The only idempotency coverage: pass one seeds and stamps the marker, pass two
  // must find nothing left to do.
  it('leaves a seeded view unchanged on a second pass', () => {
    const first = repairedGrid({});

    const secondPatch = planViewConfigRepair(first, 'grid', undefined);

    expect(secondPatch.size).toBe(0);
  });

  // The retired id is the only evidence an upgraded view was already initialized.
  // Run with a template present so a stamp would be visible.
  it('maps a legacy id to newView: false without seeding or stamping', () => {
    const result = repairedGrid(
      {
        id: 'abc123 Legacy',
        cardSize: 500,
      },
      { imageFormat: 'poster' }
    );

    expect(result.newView).toBe(false);
    expect(result).not.toHaveProperty('id');
    expect(result).not.toHaveProperty('imageFormat');
    expect(result.cardSize).toBe(500);
    expect(result).not.toHaveProperty('titleProperty');
  });

  // The marker `newView` replaced, mapped the same way — gap-fill would
  // already protect this view's settings, but not a title its user cleared by
  // deleting the key — the mapping is what stops the seed putting it back.
  it('maps the retired initialized marker to newView: false without seeding or stamping', () => {
    const result = repairedGrid(
      {
        '_dynamic-views-initialized': true,
        cardSize: 500,
      },
      { imageFormat: 'poster' }
    );

    expect(result.newView).toBe(false);
    expect(result).not.toHaveProperty('_dynamic-views-initialized');
    expect(result).not.toHaveProperty('imageFormat');
    expect(result).not.toHaveProperty('titleProperty');
    expect(result.cardSize).toBe(500);
  });

  it('seeds a view with neither marker and stamps it initialized', () => {
    const result = repairedGrid({});

    expect(result.titleProperty).toBe('file.name');
    expect(result.newView).toBe(false);
  });

  it('leaves a view marked newView: false alone', () => {
    const result = repairedGrid(baseView, { imageFormat: 'poster' });

    expect(result).not.toHaveProperty('titleProperty');
    expect(result).not.toHaveProperty('imageFormat');
  });

  // Duplicating a view copies the whole entry, marker included — so the copy is an
  // existing view under a new name, and stamping it would overwrite settings the
  // user chose on the original.
  it('carries newView: false into a duplicated view without re-stamping', () => {
    const result = repairedGrid(
      { ...baseView, imageFormat: 'cover' },
      { imageFormat: 'poster' }
    );

    expect(result.imageFormat).toBe('cover');
    expect(result.newView).toBe(false);
  });
});

describe('planViewConfigRepair — picker-cleared keys', () => {
  it('produces an empty patch for an undefined titleProperty on an initialized view', () => {
    const patch = planViewConfigRepair(
      { ...baseView, titleProperty: undefined },
      'grid',
      undefined
    );

    expect(patch.size).toBe(0);
  });

  it('blocks the title seed on an uninitialized view whose titleProperty was picker-cleared', () => {
    // Asserted on the patch, not the applied result: the fixture's own
    // titleProperty: undefined is already present before repair runs, so an
    // empty-regarding-titleProperty patch leaves that pre-existing key in
    // place either way — the patch is what proves the seed never fired.
    const patch = planViewConfigRepair(
      {
        titleProperty: undefined,
      },
      'grid',
      undefined
    );

    expect(patch.has('titleProperty')).toBe(false);
  });

  it('skips a template-named property left undefined by a picker clear', () => {
    const patch = planViewConfigRepair(
      {
        imageProperty: undefined,
      },
      'grid',
      { imageProperty: 'note.cover' }
    );

    expect(patch.has('imageProperty')).toBe(false);
  });
});

// The order asserted here is what config.set() writes into the .base file's key order — see planViewConfigRepair's own doc.
describe('planViewConfigRepair — patch order', () => {
  it('orders template keys, then titleProperty, then newView, for a record with no newView key', () => {
    const patch = planViewConfigRepair({}, 'grid', { imageFormat: 'poster' });

    expect([...patch.keys()]).toEqual([
      'imageFormat',
      'titleProperty',
      'newView',
    ]);
  });

  // The createBaseFile shape: `newView: true` already occupies a key slot the
  // gap-fill and seed only ever reassign, so it keeps its earlier position.
  it('leads with newView for a createBaseFile-shaped record (newView: true)', () => {
    const patch = planViewConfigRepair({ newView: true }, 'grid', {
      imageFormat: 'poster',
    });

    expect([...patch.keys()]).toEqual([
      'newView',
      'imageFormat',
      'titleProperty',
    ]);
  });
});

describe('planViewConfigRepair — card gap keys', () => {
  it('preserves a non-default desktop gap and strips the retired phone gap', () => {
    const view = repairedGrid({ ...baseView, cardGap: 20, cardGapPhone: 14 });

    expect(view.cardGap).toBe(20);
    expect('cardGapPhone' in view).toBe(false);
  });

  it('deletes a non-numeric gap value via the type check', () => {
    const view = repairedGrid({
      ...baseView,
      cardGap: 'wide',
      cardGapPhone: 14,
    });

    expect('cardGap' in view).toBe(false);
    expect('cardGapPhone' in view).toBe(false);
  });

  // cardGap is dropped as sparse (matches its default); cardGapPhone is
  // dropped as an unrecognised key, since the phone gap is no longer a setting.
  it('drops a default desktop gap and the retired phone gap', () => {
    const view = repairedGrid({ ...baseView, cardGap: 8, cardGapPhone: 6 });

    expect('cardGap' in view).toBe(false);
    expect('cardGapPhone' in view).toBe(false);
  });
});

// The sparse pass compares a YAML minimumColumns against the store's own
// spelling (toMinimumColumnsYaml/fromMinimumColumnsYaml) — "Grid 'two' kept"
// is covered above by "preserves a non-default minimumColumns value".
// A stored minimumColumns is always a deliberate choice, and the default differs per layout, so a default-equal value must survive for a later layout switch to keep it.
describe('planViewConfigRepair — minimumColumns (YAML) is never stripped as default-equal', () => {
  it("keeps a Grid minimumColumns matching its own default ('one')", () => {
    const view = repairedGrid({ ...baseView, minimumColumns: 'one' });
    expect(view.minimumColumns).toBe('one');
  });

  it("keeps a Masonry minimumColumns matching its own default ('two')", () => {
    const record = {
      ...baseView,
      minimumColumns: 'two',
    };
    const view = applyPatch(record, planViewConfigRepair(record, 'masonry'));
    expect(view.minimumColumns).toBe('two');
  });

  it("deletes a minimumColumns value neither 'one' nor 'two' names", () => {
    const view = repairedGrid({ ...baseView, minimumColumns: 'three' });
    expect('minimumColumns' in view).toBe(false);
  });
});

// Every key here belongs to Obsidian's own Table, Cards, List or Board view
// types — see ALLOWED_VIEW_KEYS's doc — so a Dynamic Views view carrying one
// (left behind by a layout switch) must pass it through rather than strip it.
describe('planViewConfigRepair — native per-view keys from other Bases view types', () => {
  it.each([
    ['columnSize', { 'note.title': 120 }], // Table
    ['rowHeight', 'tall'], // Table
    ['cardSize', 500], // Cards — also a Dynamic Views key; non-default so it survives
    ['image', 'note.cover'], // Cards, Board
    ['imageFit', 'contain'], // Cards, Board — also a Dynamic Views key; non-default
    ['imageAspectRatio', 1.5], // Cards, Board
    ['markers', 'number'], // List
    ['indentProperties', true], // List
    ['separator', ' - '], // List
    ['hideEmptyGroups', true], // Board
    ['groupOrder', ['a', 'b']], // Board
    ['columnWidth', 320], // Board
  ])('leaves %s untouched on a round trip (empty patch)', (key, value) => {
    const record = { ...baseView, [key]: value };
    const patch = planViewConfigRepair(record, 'grid', undefined);
    expect(patch.size).toBe(0);
  });
});

describe('planViewConfigRepair — colour keys', () => {
  // An invalid enum is reset to the field's default, so the sparse pass then
  // drops the key entirely — its absence is the reset.
  it('resets an invalid colour enum to the default and drops it as sparse', () => {
    const view = repairedGrid({
      ...baseView,
      titleColor: 'chartreuse',
      subtitleColor: 'bogus',
      viewBackgroundColor: 'nonsense',
    });

    expect('titleColor' in view).toBe(false);
    expect('subtitleColor' in view).toBe(false);
    expect('viewBackgroundColor' in view).toBe(false);
  });

  it('preserves a valid non-default colour enum', () => {
    const view = repairedGrid({
      ...baseView,
      titleColor: 'purple',
      cardShadowDepthHover: 'soft',
    });

    expect(view.titleColor).toBe('purple');
    expect(view.cardShadowDepthHover).toBe('soft');
  });

  it('strips a colour equal to its default', () => {
    const view = repairedGrid({
      ...baseView,
      titleColor: 'normal',
      cardShadowDepth: 'none',
    });

    expect('titleColor' in view).toBe(false);
    expect('cardShadowDepth' in view).toBe(false);
  });

  it('deletes a non-string colour value via the type check', () => {
    const view = repairedGrid({ ...baseView, titleColor: 7 });
    expect('titleColor' in view).toBe(false);
  });
});

describe('planViewConfigRepair — embedded height', () => {
  // Bases' text control ignores a non-string value, so a numeric cap would leave
  // the field blank — the repair rewrites it as the string the control can render
  it('normalizes a numeric embedded height to text', () => {
    const view = repairedGrid({ ...baseView, embeddedHeight: 600 });
    expect(view.embeddedHeight).toBe('600');
  });

  // The text control writes a string where VIEW_DEFAULTS holds a number, so the
  // type check must not treat a valid cap as a mistyped value
  it('preserves an embedded height written as text', () => {
    const view = repairedGrid({ ...baseView, embeddedHeight: '300' });
    expect(view.embeddedHeight).toBe('300');
  });

  it('rounds a fractional embedded height in the record', () => {
    const view = repairedGrid({ ...baseView, embeddedHeight: '12.7' });
    expect(view.embeddedHeight).toBe('13');
  });

  // Canonicalised on write, so a padded value cannot linger. Done here rather
  // than on config change: Bases writes the text control on every keystroke, so
  // rewriting live config would clobber '0004' while it is still being typed
  // towards '400'.
  it.each([
    ['leading zeroes', '00044', '44'],
    ['surrounding whitespace', '  250  ', '250'],
  ])('canonicalises %s', (_label, raw, expected) => {
    const view = repairedGrid({ ...baseView, embeddedHeight: raw });
    expect(view.embeddedHeight).toBe(expected);
  });

  it.each([
    ['an empty field', ''],
    ['a typed zero', '0'],
    ['a numeric zero', 0],
    ['a negative', '-5'],
    ['free text', 'abc'],
  ])('strips %s', (_label, raw) => {
    const view = repairedGrid({ ...baseView, embeddedHeight: raw });
    expect('embeddedHeight' in view).toBe(false);
  });

  /** A view with no `newView` key has never been rendered, which is how planViewConfigRepair recognises a new one. */
  const newView = {};

  // Templates store the cap as a number, so injection writes the one type the
  // settings field cannot render — the sparse pass below it is what repairs that,
  // and only for a new view does the pair ever run together
  it('writes an injected template cap as the text the field can render', () => {
    const view = repairedGrid(newView, { embeddedHeight: 400 });
    expect(view.embeddedHeight).toBe('400');
  });

  it('leaves an existing view untouched by the template cap', () => {
    const view = repairedGrid(baseView, { embeddedHeight: 400 });
    expect('embeddedHeight' in view).toBe(false);
  });
});

// The default differs by layout (Grid 1, Masonry 2), so a view with nothing
// stored must carry over the value the previous layout showed rather than
// silently re-resolving to the new layout's own default on every switch.
describe('planViewConfigRepair — previousKind carries minimumColumns across a layout switch', () => {
  it("adds Masonry's default when switching from Masonry to Grid with nothing stored", () => {
    const result = applyPatch(
      baseView,
      planViewConfigRepair(baseView, 'grid', undefined, 'masonry')
    );
    expect(result.minimumColumns).toBe('two');
  });

  it("adds Grid's default when switching from Grid to Masonry with nothing stored", () => {
    const result = applyPatch(
      baseView,
      planViewConfigRepair(baseView, 'masonry', undefined, 'grid')
    );
    expect(result.minimumColumns).toBe('one');
  });

  // Distinguishes "carried over" from "own default" — Grid's own default is
  // 'one', so if the guard were missing the stored 'one' would be overwritten
  // by Masonry's carried-over 'two'.
  it('leaves an already-stored value alone', () => {
    const record = { ...baseView, minimumColumns: 'one' };
    const result = applyPatch(
      record,
      planViewConfigRepair(record, 'grid', undefined, 'masonry')
    );
    expect(result.minimumColumns).toBe('one');
  });

  it('adds nothing when the kind is unchanged', () => {
    const patch = planViewConfigRepair(baseView, 'grid', undefined, 'grid');
    expect(patch.has('minimumColumns')).toBe(false);
  });

  it('adds nothing with no previousKind', () => {
    const patch = planViewConfigRepair(baseView, 'grid');
    expect(patch.has('minimumColumns')).toBe(false);
  });
});

describe('readViewConfigRecord', () => {
  // The default stub carries no getAll — standing in for a build without it, where the repair must skip rather than guess from get().
  it('returns undefined when the config exposes no getAll', () => {
    const config = createBasesConfigStub({ newView: false, cardSize: 400 });

    expect(readViewConfigRecord(config as never)).toBeUndefined();
  });

  // A key only getAll() can see reaching the patch proves the record came from it.
  it('reads straight through getAll() when the config exposes one', () => {
    const config = {
      get: () => undefined,
      getAll: () => ({ stale: 1, newView: false }),
    };

    const record = readViewConfigRecord(config as never);
    const patch = planViewConfigRepair(record!, 'grid');

    expect([...patch]).toEqual([['stale', null]]);
  });
});
