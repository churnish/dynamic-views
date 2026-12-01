import {
  isTagProperty,
  isFileProperty,
  isFormulaProperty,
  isNoteProperty,
  isCreatedTimeProperty,
  isModifiedTimeProperty,
  isFileLinksProperty,
  isFileEmbedsProperty,
  isFileBacklinksProperty,
  resolveCreatedTimeProperty,
  resolveModifiedTimeProperty,
  shouldCollapseField,
  computeInvertPairs,
} from '../../src/core/property-helpers';

describe('property-helpers', () => {
  describe('isTagProperty', () => {
    it('returns true for tag properties', () => {
      expect(isTagProperty('tags')).toBe(true);
      expect(isTagProperty('note.tags')).toBe(true);
      expect(isTagProperty('file.tags')).toBe(true);
      expect(isTagProperty('file tags')).toBe(true);
    });

    it('returns false for non-tag properties', () => {
      expect(isTagProperty('title')).toBe(false);
      expect(isTagProperty('file.name')).toBe(false);
      expect(isTagProperty(undefined)).toBe(false);
    });
  });

  describe('isFileProperty', () => {
    it('returns true for file properties', () => {
      expect(isFileProperty('file.name')).toBe(true);
      expect(isFileProperty('file.path')).toBe(true);
      expect(isFileProperty('file tags')).toBe(true);
      expect(isFileProperty('FILE.NAME')).toBe(true);
    });

    it('returns false for non-file properties', () => {
      expect(isFileProperty('tags')).toBe(false);
      expect(isFileProperty('title')).toBe(false);
      expect(isFileProperty(undefined)).toBe(false);
    });
  });

  describe('isFormulaProperty', () => {
    it('returns true for formula properties', () => {
      expect(isFormulaProperty('formula.test')).toBe(true);
      expect(isFormulaProperty('formula.complex.name')).toBe(true);
    });

    it('returns false for non-formula properties', () => {
      expect(isFormulaProperty('tags')).toBe(false);
      expect(isFormulaProperty('file.name')).toBe(false);
      expect(isFormulaProperty(undefined)).toBe(false);
    });
  });

  describe('isNoteProperty', () => {
    it("returns true for the note's own properties, prefixed or bare", () => {
      expect(isNoteProperty('note.done')).toBe(true);
      expect(isNoteProperty('done')).toBe(true);
    });

    it('returns false for formulas and file properties, which a card cannot write', () => {
      expect(isNoteProperty('formula.done')).toBe(false);
      expect(isNoteProperty('file.name')).toBe(false);
      expect(isNoteProperty('file name')).toBe(false);
      expect(isNoteProperty('')).toBe(false);
      expect(isNoteProperty(undefined)).toBe(false);
    });
  });

  describe.each([
    {
      name: 'isCreatedTimeProperty',
      matches: isCreatedTimeProperty,
      own: ['file.ctime', 'created time'],
      other: ['file.mtime', 'modified time'],
    },
    {
      name: 'isModifiedTimeProperty',
      matches: isModifiedTimeProperty,
      own: ['file.mtime', 'modified time'],
      other: ['file.ctime', 'created time'],
    },
  ])('$name', ({ matches, own, other }) => {
    it("matches the file's own timestamp under both of its names, with or without a setting", () => {
      for (const propertyName of own) {
        expect(matches(propertyName)).toBe(true);
        expect(matches(propertyName, 'stamp')).toBe(true);
      }
    });

    it("never matches the other timestamp's names", () => {
      for (const propertyName of other) {
        expect(matches(propertyName)).toBe(false);
      }
    });

    it('matches the setting with or without the note. prefix', () => {
      expect(matches('stamp', 'stamp')).toBe(true);
      expect(matches('note.stamp', 'stamp')).toBe(true);
      expect(matches('stamp', 'note.stamp')).toBe(true);
      expect(matches('title', 'stamp')).toBe(false);
    });

    it('reads no setting when none is passed', () => {
      expect(matches('stamp')).toBe(false);
    });

    // An unset setting names no property: the same name-to-empty match isSameProperty would otherwise make for a bare `note.`
    it('lets an unset setting match nothing', () => {
      expect(matches('', '')).toBe(false);
      expect(matches('note.', '')).toBe(false);
    });
  });

  describe.each([
    {
      name: 'resolveCreatedTimeProperty',
      resolve: resolveCreatedTimeProperty,
      fileProperty: 'file.ctime',
    },
    {
      name: 'resolveModifiedTimeProperty',
      resolve: resolveModifiedTimeProperty,
      fileProperty: 'file.mtime',
    },
  ])('$name', ({ resolve, fileProperty }) => {
    it("resolves an empty setting to the file's own timestamp id", () => {
      expect(resolve('')).toBe(fileProperty);
    });

    // The settings tab trims only on close, so spaces typed into the field reach the views first
    it('reads a setting holding only spaces as empty', () => {
      expect(resolve('   ')).toBe(fileProperty);
    });

    it('resolves a filled setting to the property it names, trimmed', () => {
      expect(resolve('stamp')).toBe('stamp');
      expect(resolve(' note.stamp ')).toBe('note.stamp');
    });
  });

  describe.each([
    {
      name: 'isFileLinksProperty',
      matches: isFileLinksProperty,
      names: ['file.links', 'file links'],
    },
    {
      name: 'isFileEmbedsProperty',
      matches: isFileEmbedsProperty,
      names: ['file.embeds', 'file embeds'],
    },
    {
      name: 'isFileBacklinksProperty',
      matches: isFileBacklinksProperty,
      names: ['file.backlinks', 'file backlinks'],
    },
  ])('$name', ({ matches, names }) => {
    it('matches the property id and its display name', () => {
      for (const propertyName of names) {
        expect(matches(propertyName)).toBe(true);
      }
    });

    it('matches neither a note property of the same name nor another file list', () => {
      const bare = names[0].slice('file.'.length);
      expect(matches(bare)).toBe(false);
      expect(matches(`note.${bare}`)).toBe(false);
      const others = [
        'file.links',
        'file.embeds',
        'file.backlinks',
        'file.tags',
      ].filter((id) => id !== names[0]);
      for (const id of others) {
        expect(matches(id)).toBe(false);
      }
    });
  });

  describe('shouldCollapseField', () => {
    // Empty string tests
    it("collapses empty string with hideEmptyMode='all'", () => {
      expect(shouldCollapseField('', 'title', false, 'all', 'inline')).toBe(
        true
      );
    });

    it("does not collapse empty string with hideEmptyMode='show'", () => {
      expect(shouldCollapseField('', 'title', false, 'show', 'inline')).toBe(
        false
      );
    });

    it("collapses empty string with hideEmptyMode='names-hidden' when names hidden", () => {
      expect(
        shouldCollapseField('', 'title', false, 'names-hidden', 'hide')
      ).toBe(true);
    });

    it("does not collapse empty string with hideEmptyMode='names-hidden' when names visible", () => {
      expect(
        shouldCollapseField('', 'title', false, 'names-hidden', 'inline')
      ).toBe(false);
    });

    // Null note property (missing) tests
    it('collapses null note property with hideMissing=true', () => {
      expect(shouldCollapseField(null, 'title', true, 'show', 'inline')).toBe(
        true
      );
    });

    it("collapses null note property with hideMissing=false but hideEmptyMode='all'", () => {
      expect(shouldCollapseField(null, 'title', false, 'all', 'inline')).toBe(
        true
      );
    });

    it("does not collapse null note property with hideMissing=false and hideEmptyMode='show'", () => {
      expect(shouldCollapseField(null, 'title', false, 'show', 'inline')).toBe(
        false
      );
    });

    // Null file property tests (file props can't be "missing", only empty)
    it("collapses null file property with hideEmptyMode='all'", () => {
      expect(
        shouldCollapseField(null, 'file.name', true, 'all', 'inline')
      ).toBe(true);
    });

    it("does not collapse null file property with hideEmptyMode='show'", () => {
      expect(
        shouldCollapseField(null, 'file.name', true, 'show', 'inline')
      ).toBe(false);
    });

    // Null formula property tests
    it("collapses null formula property with hideEmptyMode='all'", () => {
      expect(
        shouldCollapseField(null, 'formula.test', true, 'all', 'inline')
      ).toBe(true);
    });

    it("does not collapse null formula property with hideEmptyMode='show'", () => {
      expect(
        shouldCollapseField(null, 'formula.test', true, 'show', 'inline')
      ).toBe(false);
    });

    // Null tag property tests
    it("collapses null tag property with hideEmptyMode='all'", () => {
      expect(shouldCollapseField(null, 'tags', true, 'all', 'inline')).toBe(
        true
      );
    });

    it("does not collapse null tag property with hideEmptyMode='show'", () => {
      expect(shouldCollapseField(null, 'tags', true, 'show', 'inline')).toBe(
        false
      );
    });

    // Non-empty value tests
    it('does not collapse non-empty values', () => {
      expect(shouldCollapseField('value', 'title', true, 'all', 'inline')).toBe(
        false
      );
      expect(
        shouldCollapseField('value', 'file.name', true, 'all', 'inline')
      ).toBe(false);
      expect(shouldCollapseField('#tag', 'tags', true, 'all', 'inline')).toBe(
        false
      );
    });
  });

  describe('computeInvertPairs', () => {
    const pairsOf = (map: Map<number, number>) => [...map.entries()];

    it('pairs an inverted property up with the one before it', () => {
      expect(pairsOf(computeInvertPairs(['a', 'b'], new Set(['b'])))).toEqual([
        [0, 1],
      ]);
    });

    // A cut (the text preview property, the title) ends one pairing run and starts the next
    it('pairs the first property after a cut down, never up across it', () => {
      const list = ['a', 'b', 'c'];
      expect(pairsOf(computeInvertPairs(list, new Set(['b'])))).toEqual([
        [0, 1],
      ]);
      expect(pairsOf(computeInvertPairs(list, new Set(['b']), [1]))).toEqual([
        [1, 2],
      ]);
    });

    it('leaves the last property before a cut unpaired when nothing follows it in its run', () => {
      const list = ['a', 'b', 'c'];
      expect(pairsOf(computeInvertPairs(list, new Set(['b']), [2]))).toEqual([
        [0, 1],
      ]);
      expect(pairsOf(computeInvertPairs(list, new Set(['c']), [2]))).toEqual(
        []
      );
    });

    it('changes nothing with no cut', () => {
      const list = ['a', 'b', 'c', 'd'];
      const invert = new Set(['b', 'c']);
      expect(computeInvertPairs(list, invert, [])).toEqual(
        computeInvertPairs(list, invert)
      );
    });

    it('changes nothing with a cut at 0 or at the end of the list', () => {
      const list = ['a', 'b', 'c', 'd'];
      const invert = new Set(['b', 'd']);
      const uncut = computeInvertPairs(list, invert);
      expect(computeInvertPairs(list, invert, [0])).toEqual(uncut);
      expect(computeInvertPairs(list, invert, [list.length])).toEqual(uncut);
    });

    it('never pairs across either of two cuts', () => {
      const list = ['a', 'b', 'c', 'd', 'e', 'f'];
      const cuts = [1, 4];
      const pairs = computeInvertPairs(list, new Set(list), cuts);
      expect(pairsOf(pairs)).toEqual([
        [1, 2],
        [4, 5],
      ]);
      for (const [left, right] of pairs) {
        for (const cut of cuts) {
          expect(left < cut && cut <= right).toBe(false);
        }
      }
    });
  });
});
