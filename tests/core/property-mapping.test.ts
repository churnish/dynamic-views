import { vi } from 'vitest';
import { buildPropertyNameMaps } from '../../src/core/property-mapping';
import type { BasesViewConfig, BasesPropertyId } from 'obsidian';

describe('property-mapping', () => {
  describe('buildPropertyNameMaps', () => {
    function mockConfig(
      displayNames: Record<string, string>,
      order: string[] = []
    ): BasesViewConfig {
      return {
        getDisplayName: vi.fn((id: string) => displayNames[id] ?? ''),
        getOrder: vi.fn(() => order),
      } as unknown as BasesViewConfig;
    }

    it('should map display names to syntax names', () => {
      const config = mockConfig({
        'file.name': 'filename123',
        'note.prop123': 'display-name',
        'formula.Untitled': 'smile more',
      });
      const allProperties = [
        'file.name',
        'note.prop123',
        'formula.Untitled',
      ] as BasesPropertyId[];

      const { displayToSyntax } = buildPropertyNameMaps(config, allProperties);

      expect(displayToSyntax['filename123']).toBe('file.name');
      expect(displayToSyntax['display-name']).toBe('note.prop123');
      expect(displayToSyntax['smile more']).toBe('formula.Untitled');
    });

    it('should map syntax names to display names', () => {
      const config = mockConfig({
        'file.name': 'filename123',
        'formula.Untitled': 'smile more',
      });
      const allProperties = [
        'file.name',
        'formula.Untitled',
      ] as BasesPropertyId[];

      const { syntaxToDisplay } = buildPropertyNameMaps(config, allProperties);

      expect(syntaxToDisplay['file.name']).toBe('filename123');
      expect(syntaxToDisplay['formula.Untitled']).toBe('smile more');
    });

    it('should only map display names, not bare formula keys', () => {
      const config = mockConfig({
        'formula.Untitled': 'smile more',
      });
      const allProperties = ['formula.Untitled'] as BasesPropertyId[];

      const { displayToSyntax } = buildPropertyNameMaps(config, allProperties);

      // Display name maps; bare key doesn't (syntax format resolves via pass-through)
      expect(displayToSyntax['smile more']).toBe('formula.Untitled');
      expect(displayToSyntax['Untitled']).toBeUndefined();
    });

    it('should handle empty allProperties', () => {
      const config = mockConfig({});
      const { displayToSyntax, syntaxToDisplay } = buildPropertyNameMaps(
        config,
        []
      );
      expect(Object.keys(displayToSyntax)).toHaveLength(0);
      expect(Object.keys(syntaxToDisplay)).toHaveLength(0);
    });

    it('should skip properties with empty display name in both maps', () => {
      const config = mockConfig({ 'file.name': '' });
      const allProperties = ['file.name'] as BasesPropertyId[];

      const { displayToSyntax, syntaxToDisplay } = buildPropertyNameMaps(
        config,
        allProperties
      );

      expect(Object.keys(displayToSyntax)).toHaveLength(0);
      expect(Object.keys(syntaxToDisplay)).toHaveLength(0);
    });

    // The settings read that builds these runs on every data update, so the
    // point of one function over two is one display-name lookup per property.
    it('asks for each display name once, however many maps it fills', () => {
      const config = mockConfig({
        'file.name': 'filename123',
        'note.prop123': 'display-name',
      });
      const allProperties = ['file.name', 'note.prop123'] as BasesPropertyId[];

      buildPropertyNameMaps(config, allProperties);

      expect(config.getDisplayName).toHaveBeenCalledTimes(2);
    });

    it('maps a shown property that no note carries yet', () => {
      const config = mockConfig({ 'note.hello': 'display' }, ['note.hello']);

      const { displayToSyntax, syntaxToDisplay } = buildPropertyNameMaps(
        config,
        []
      );

      expect(syntaxToDisplay['note.hello']).toBe('display');
      expect(displayToSyntax['display']).toBe('note.hello');
    });

    it('asks once for a property both present and shown', () => {
      const config = mockConfig(
        { 'file.name': 'filename123', 'note.hello': 'display' },
        ['file.name', 'note.hello']
      );

      buildPropertyNameMaps(config, ['file.name'] as BasesPropertyId[]);

      expect(config.getDisplayName).toHaveBeenCalledTimes(2);
    });
  });
});
