import {
  applyViewConfigPatch,
  planViewConfigRepair,
  readViewConfigRecord,
  RETIRED_VIEW_KEYS,
} from '../../src/bases/view-config-repair';
import { VIEW_DEFAULTS } from '../../src/constants';
import { createBasesConfigStub } from '../helpers/bases-config';
import type { SettingsTemplate } from '../../src/types';

// Every key VIEW_DEFAULTS has shipped with, frozen by hand: removing one from VIEW_DEFAULTS fails the guard below until RETIRED_VIEW_KEYS lists it, and a new VIEW_DEFAULTS key fails it until it is added here. A key renamed to match its setting name is listed by its new name only, so its old copies stay unretired, by decision
const SHIPPED_VIEW_KEYS: readonly string[] = [
  'cardBackgroundColor',
  'cardBackgroundColorProperty',
  'cardBorderColor',
  'cardBorderColorProperty',
  'cardBorderThickness',
  'cardCustomBackgroundColor',
  'cardGap',
  'cardShadowColor',
  'cardShadowColorProperty',
  'cardShadowDepth',
  'cardShadowDepthHover',
  'cardSize',
  'cssClasses',
  'customBorderColor',
  'customPropertyNameColor',
  'customPropertyValueColor',
  'customShadowColor',
  'embeddedHeight',
  'iconColor',
  'iconColorProperty',
  'iconCustomColor',
  'iconPosition',
  'iconProperty',
  'imageDisplayMode',
  'imageFit',
  'imageFormat',
  'imagePosition',
  'imageProperty',
  'imageRatio',
  'imageSize',
  'interactToShowDetails',
  'invertPairingForProperty',
  'invertPropertyPosition',
  'minimumColumns',
  'propertyNameColor',
  'propertyNameColorProperty',
  'propertyNames',
  'propertyValueColor',
  'propertyValueColorProperty',
  'rightSidePropertyPosition',
  'showFileImages',
  'showNoteContentIfPropertyUnavailable',
  'showPropertiesAbove',
  'showPropertiesSideBySide',
  'showShadowOnHoverOnly',
  'subtitleColor',
  'subtitleColorProperty',
  'subtitleCustomColor',
  'subtitleLines',
  'subtitlePosition',
  'subtitleProperty',
  'textPreviewColor',
  'textPreviewColorProperty',
  'textPreviewCustomColor',
  'textPreviewLines',
  'textPreviewProperty',
  'tint',
  'titleColor',
  'titleColorProperty',
  'titleCustomColor',
  'titleLines',
  'titleProperty',
  'urlProperty',
  'viewBackgroundColor',
  'viewCustomBackgroundColor',
];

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
  it('removes keys an earlier version of this plugin wrote', () => {
    const result = repairedGrid({
      ...baseView,
      cardSize: 400,
      listMarker: 'bullet',
      propertyDisplay3: 'note.tags',
      __templateSetAt: 1700000000000,
    });

    expect(result).not.toHaveProperty('listMarker');
    expect(result).not.toHaveProperty('propertyDisplay3');
    expect(result).not.toHaveProperty('__templateSetAt');
    expect(result.cardSize).toBe(400);
  });

  // The record is shared with every other view type a layout switch passes
  // through, so a key this plugin never wrote is another plugin's data.
  // Obsidian's Maps view stores these ten; the last is a made-up plugin's.
  it('leaves keys it does not own untouched, with an empty patch', () => {
    const record = {
      ...baseView,
      center: '[51.5, -0.1]',
      defaultZoom: 12,
      mapHeight: 400,
      mapTiles: 'https://tiles.example/{z}/{x}/{y}.png',
      mapTilesDark: 'https://tiles.example/dark/{z}/{x}/{y}.png',
      minZoom: 2,
      maxZoom: 18,
      coordinates: 'note.location',
      markerIcon: 'note.icon',
      markerColor: 'note.color',
      someOtherPluginSetting: { nested: true },
    };

    expect(planViewConfigRepair(record, 'grid').size).toBe(0);
  });

  // A retired name back in VIEW_DEFAULTS would delete the live setting on every
  // repair; a native key or a live marker in the list would reset a core view's
  // setting, or re-initialize the view, on every layout switch.
  // RETIRED_VIEW_KEYS is a denylist, so a key dropped from VIEW_DEFAULTS without an entry there lingers in every .base file that stored it
  it('retires every shipped view key VIEW_DEFAULTS no longer holds', () => {
    const live = new Set(Object.keys(VIEW_DEFAULTS));
    const unretired = SHIPPED_VIEW_KEYS.filter(
      (key) => !live.has(key) && !RETIRED_VIEW_KEYS.has(key)
    );
    expect(unretired).toEqual([]);
  });

  it('records every VIEW_DEFAULTS key as shipped', () => {
    const shipped = new Set(SHIPPED_VIEW_KEYS);
    expect(
      Object.keys(VIEW_DEFAULTS).filter((key) => !shipped.has(key))
    ).toEqual([]);
  });

  it('lists no key the plugin, a live marker or a core view still uses', () => {
    const inUse = [
      ...Object.keys(VIEW_DEFAULTS),
      'newView',
      'saveAsDefaultSettings',
      'columnSize',
      'rowHeight',
      'image',
      'imageAspectRatio',
      'markers',
      'indentProperties',
      'separator',
      'hideEmptyGroups',
      'groupOrder',
      'columnWidth',
    ];
    expect(inUse.filter((key) => RETIRED_VIEW_KEYS.has(key))).toEqual([]);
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

  // Both left VIEW_DEFAULTS, so RETIRED_VIEW_KEYS lists them and the generic
  // filter strips them with every other key an earlier version wrote.
  it('strips the retired display toggles', () => {
    const result = repairedGrid({
      ...baseView,
      displayFirstAsTitle: true,
      displaySecondAsSubtitle: true,
    });

    expect(result).not.toHaveProperty('displayFirstAsTitle');
    expect(result).not.toHaveProperty('displaySecondAsSubtitle');
  });

  // Neither key ever had a reader: the properties-above toggle and its per-property invert list always resolved to their defaults
  it('strips the retired property layout keys', () => {
    const result = repairedGrid({
      ...baseView,
      showPropertiesAbove: true,
      invertPropertyPosition: 'status',
    });

    expect(result).not.toHaveProperty('showPropertiesAbove');
    expect(result).not.toHaveProperty('invertPropertyPosition');
  });

  it('deletes values with the wrong type', () => {
    const result = repairedGrid({
      ...baseView,
      imageSize: 'compact', // string instead of number
      cardSize: 400,
    });

    expect(result).not.toHaveProperty('imageSize');
    expect(result.cardSize).toBe(400);
  });

  // The reset reads VIEW_DEFAULTS directly, not the head of the option list —
  // titleColor's list leads with 'faint' while its default is 'normal', so a
  // head-of-list reset would silently repaint every invalid color. The template
  // names titleColor, so the sparse pass keeps the reset value rather than
  // stripping it as default-equal, which is what makes the reset observable here.
  it('resets an invalid enum value to the default', () => {
    const result = repairedGrid(
      { ...baseView, titleColor: 'bogus' },
      { titleColor: 'accent' }
    );

    expect(result.titleColor).toBe('normal');
  });

  // The propertyNames default is now 'inline', in VIEW_DEFAULTS directly —
  // an invalid value resets to it like any other enum, then the sparse pass
  // drops the now-default-equal key exactly as it would for any other field.
  it('drops an invalid propertyNames, which resolves to the default', () => {
    const result = repairedGrid({
      ...baseView,
      propertyNames: 'invalid-mode',
    });

    expect(result.propertyNames).toBeUndefined();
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

  // The invalid value resets to column, the default, which the sparse pass then strips
  it('drops an invalid rightSidePropertyPosition', () => {
    const result = repairedGrid({
      ...baseView,
      rightSidePropertyPosition: 'center',
    });

    expect(result).not.toHaveProperty('rightSidePropertyPosition');
  });

  it.each(['left', 'right'])(
    'keeps a stored rightSidePropertyPosition of %s',
    (rightSidePropertyPosition) => {
      const result = repairedGrid({ ...baseView, rightSidePropertyPosition });

      expect(result.rightSidePropertyPosition).toBe(rightSidePropertyPosition);
    }
  );

  it('removes keys matching VIEW_DEFAULTS (sparse cleanup)', () => {
    const result = repairedGrid({
      ...baseView,
      titleLines: 2, // matches VIEW_DEFAULTS
      imageFormat: 'cover', // doesn't match
    });

    expect(result).not.toHaveProperty('titleLines');
    expect(result.imageFormat).toBe('cover');
  });

  // 'inline' is the plain VIEW_DEFAULTS default now, so 'hide' is a genuine
  // non-default choice and survives sparse cleanup like any other key;
  // titleLines: 2 still matches its own default and is still removed.
  it('preserves a non-default propertyNames while removing a default-equal key', () => {
    const result = repairedGrid({
      ...baseView,
      propertyNames: 'hide',
      titleLines: 2,
    });

    expect(result.propertyNames).toBe('hide');
    expect(result).not.toHaveProperty('titleLines');
  });

  it('drops propertyNames when it matches the default (inline)', () => {
    const result = repairedGrid({
      ...baseView,
      propertyNames: 'inline',
    });

    expect(result).not.toHaveProperty('propertyNames');
  });

  it('preserves a non-default minimumColumns value', () => {
    const result = repairedGrid({
      ...baseView,
      minimumColumns: 'two',
    });

    // Grid's own default is 'one', so the non-default 'two' survives sparse cleanup
    expect(result.minimumColumns).toBe('two');
  });

  // Native Cards sizes cards at 200 and reads the same key, so a 300 dropped here would come back as Cards' own default after a switch back.
  it('keeps default-equal values of keys native layouts share', () => {
    const record = { ...baseView, cardSize: 300, imageFit: 'crop' };

    expect(planViewConfigRepair(record, 'grid').size).toBe(0);
  });

  it('leaves a legacy ctime in place', () => {
    const record = { ...baseView, ctime: 1700000000000 };

    expect(planViewConfigRepair(record, 'grid').size).toBe(0);
  });

  it('produces an empty patch when nothing needs repair', () => {
    const record = { ...baseView, imageFormat: 'cover' };

    const patch = planViewConfigRepair(record, 'grid');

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
        titleLines: 2, // matches VIEW_DEFAULTS, NOT in template
        imageFormat: 'thumbnail', // matches VIEW_DEFAULTS, IS in template
      },
      { imageFormat: 'poster' }
    );

    expect(result).not.toHaveProperty('titleLines'); // stripped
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

  // The seed tests key PRESENCE, not the value: a picker clears by assigning
  // undefined, which the save drops — so a stored '' never came from a picker,
  // and a view that carries one is left titleless. The key then goes too — ''
  // matches VIEW_DEFAULTS.titleProperty, so the sparse pass drops it. Absent
  // resolves to '' at read time, the same outcome.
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

    const secondPatch = planViewConfigRepair(first, 'grid');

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
    // Kept: `id` is a name another plugin's view could use for its own data
    expect(result.id).toBe('abc123 Legacy');
    expect(result).not.toHaveProperty('imageFormat');
    expect(result.cardSize).toBe(500);
    expect(result).not.toHaveProperty('titleProperty');
  });

  // The absent imageFormat is this view's own default, dropped by sparse storage, not a gap: without the mapping, gap-fill would stamp the template's poster over it and the seed would put back the title its user cleared.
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
      'grid'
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
      'grid'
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
  // dropped as a retired key, since the phone gap is no longer a setting.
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

  // A hand-edited file, or a template injected before the injection converted
  // it, holds the bare number. Bases' dropdown displays only its own strings, so
  // the repair rewrites the number rather than deleting a value it can read.
  it.each([
    [1, 'one'],
    [2, 'two'],
  ])('rewrites a numeric %j to %j', (stored, expected) => {
    const patch = planViewConfigRepair(
      { ...baseView, minimumColumns: stored },
      'grid'
    );
    expect([...patch]).toEqual([['minimumColumns', expected]]);
  });
});

// Every key here belongs to Obsidian's own Table, Cards, List or Kanban view
// types, so a Dynamic Views view carrying one (left behind by a layout switch)
// must pass it through rather than strip it — RETIRED_VIEW_KEYS never lists one.
describe('planViewConfigRepair — native per-view keys from other Bases view types', () => {
  it.each([
    ['columnSize', { 'note.title': 120 }], // Table
    ['rowHeight', 'tall'], // Table
    ['cardSize', 500], // Cards — also a Dynamic Views key
    ['image', 'note.cover'], // Cards, Kanban
    ['imageFit', 'contain'], // Cards, Kanban — also a Dynamic Views key
    ['imageAspectRatio', 1.5], // Cards, Kanban
    ['markers', 'number'], // List
    ['indentProperties', true], // List
    ['separator', ' - '], // List
    ['hideEmptyGroups', true], // Kanban
    ['groupOrder', ['a', 'b']], // Kanban
    ['columnWidth', 320], // Kanban
  ])('leaves %s untouched on a round trip (empty patch)', (key, value) => {
    const record = { ...baseView, [key]: value };
    const patch = planViewConfigRepair(record, 'grid');
    expect(patch.size).toBe(0);
  });
});

describe('planViewConfigRepair — color keys', () => {
  // An invalid enum is reset to the field's default, so the sparse pass then
  // drops the key entirely — its absence is the reset.
  it('resets an invalid color enum to the default and drops it as sparse', () => {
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

  it('preserves a valid non-default color enum', () => {
    const view = repairedGrid({
      ...baseView,
      titleColor: 'purple',
      cardShadowDepth: 'soft',
    });

    expect(view.titleColor).toBe('purple');
    expect(view.cardShadowDepth).toBe('soft');
  });

  it('strips a color equal to its default', () => {
    const view = repairedGrid({
      ...baseView,
      titleColor: 'normal',
      cardShadowDepth: 'none',
    });

    expect('titleColor' in view).toBe(false);
    expect('cardShadowDepth' in view).toBe(false);
  });

  it('deletes a non-string color value via the type check', () => {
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
    ['a px unit', '600px', '600'],
  ])('canonicalises %s', (_label, raw, expected) => {
    const view = repairedGrid({ ...baseView, embeddedHeight: raw });
    expect(view.embeddedHeight).toBe(expected);
  });

  it.each([
    ['the default as text', '800'],
    ['the default as a number', 800],
    ['the default with a unit', '800px'],
  ])('strips %s', (_label, raw) => {
    const view = repairedGrid({ ...baseView, embeddedHeight: raw });
    expect('embeddedHeight' in view).toBe(false);
  });

  // A deleted key reads as the 800 default, so a cleared field must persist as the stored no-cap value rather than snap back to a cap
  it.each([
    ['an empty field', ''],
    ['a typed zero', '0'],
    ['a numeric zero', 0],
    ['a negative', '-5'],
    ['free text', 'abc'],
  ])('keeps %s as an uncapped empty field', (_label, raw) => {
    const view = repairedGrid({ ...baseView, embeddedHeight: raw });
    expect(view.embeddedHeight).toBe('');
  });

  // Neither the text control nor a template can hold one, and the reader resolves it to the default cap
  it.each([
    ['a null', null],
    ['a list', ['300']],
  ])('deletes %s', (_label, raw) => {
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

  it("writes an injected template's no cap as an empty field", () => {
    const view = repairedGrid(newView, { embeddedHeight: 0 });
    expect(view.embeddedHeight).toBe('');
  });

  it('leaves an existing view untouched by the template cap', () => {
    const view = repairedGrid(baseView, { embeddedHeight: 400 });
    expect('embeddedHeight' in view).toBe(false);
  });

  // The template shadows the default, so a default-equal value is a deliberate choice that must survive, in the form the field renders
  it('keeps and canonicalises a default-equal cap the template shadows', () => {
    const view = repairedGrid(
      { ...baseView, embeddedHeight: '800px' },
      { embeddedHeight: 0 }
    );
    expect(view.embeddedHeight).toBe('800');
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

  // One rule with the settings menu, which can only ask get() and so reads a
  // present but undefined key as unset — the repair carries over into it too.
  it('carries over into a present but undefined value', () => {
    const record = { ...baseView, minimumColumns: undefined };
    const patch = planViewConfigRepair(record, 'grid', undefined, 'masonry');
    expect(patch.get('minimumColumns')).toBe('two');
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
      getAll: () => ({ cardGapPhone: 6, newView: false }),
    };

    const record = readViewConfigRecord(config as never);
    const patch = planViewConfigRepair(record!, 'grid');

    expect([...patch]).toEqual([['cardGapPhone', null]]);
  });
});
