import { vi, describe, it, expect } from 'vitest';

// A spy rather than the shared mock: the memo is only observable through the
// call count, and every other assertion here works the same either way.
const { getIconIds, getIcon } = vi.hoisted(() => {
  const ids = ['lucide-mails', 'lucide-star', 'plugin-registered-icon'];
  // Models the one thing that matters about the real getIcon: it resolves
  // Obsidian's legacy alias map after the id list misses, so it says yes to
  // names getIconIds() never returns.
  const aliases = ['gear', 'trash', 'pencil'];
  return {
    getIconIds: vi.fn(() => ids),
    getIcon: vi.fn((id: string) =>
      ids.includes(id) || ids.includes(`lucide-${id}`) || aliases.includes(id)
        ? {}
        : null
    ),
  };
});
vi.mock('obsidian', () => ({ getIconIds, getIcon }));

import { resolveLucideIconName } from '../../src/utils/icon-name';

describe('resolveLucideIconName', () => {
  it('accepts a bare Lucide name and returns the prefixed id', () => {
    expect(resolveLucideIconName('mails')).toBe('lucide-mails');
  });

  it('accepts the prefixed form unchanged', () => {
    expect(resolveLucideIconName('lucide-mails')).toBe('lucide-mails');
  });

  it('accepts a prefix-less plugin-registered id', () => {
    expect(resolveLucideIconName('plugin-registered-icon')).toBe(
      'plugin-registered-icon'
    );
  });

  // Exactly one prefix is ever added, so the doubled form has nothing to match.
  it('rejects a doubled prefix', () => {
    expect(resolveLucideIconName('lucide-lucide-mails')).toBeNull();
  });

  it('rejects an unknown name', () => {
    expect(resolveLucideIconName('not-an-icon')).toBeNull();
  });

  // Legacy Lucide aliases still render through setIcon but are absent from
  // getIconIds(), and validating them would need a second source of truth.
  it('rejects a name absent from the registry', () => {
    expect(resolveLucideIconName('mail')).toBeNull();
  });

  it('rejects mixed case', () => {
    expect(resolveLucideIconName('Mails')).toBeNull();
    expect(resolveLucideIconName('LUCIDE-MAILS')).toBeNull();
  });

  it('trims surrounding whitespace', () => {
    expect(resolveLucideIconName('  mails\n')).toBe('lucide-mails');
    expect(resolveLucideIconName(' lucide-star ')).toBe('lucide-star');
  });

  it('rejects empty and whitespace-only values', () => {
    expect(resolveLucideIconName('')).toBeNull();
    expect(resolveLucideIconName('   ')).toBeNull();
  });

  it.each([[null], [undefined], [42], [{}], [['mails']], [true]])(
    'rejects the non-string %s',
    (value) => {
      expect(resolveLucideIconName(value)).toBeNull();
    }
  );

  // The spy is never cleared, so this counts every lookup in the file: one
  // build total, whatever order the cases run in.
  it('builds the registry once across every lookup in this file', () => {
    resolveLucideIconName('mails');
    resolveLucideIconName('lucide-star');
    resolveLucideIconName('nope');
    expect(getIconIds).toHaveBeenCalledTimes(1);
  });
});

describe('resolveLucideIconName — legacy aliases', () => {
  it('accepts an alias getIconIds() does not list', () => {
    expect(resolveLucideIconName('gear')).toBe('gear');
    expect(resolveLucideIconName('trash')).toBe('trash');
  });

  it('returns the alias as written rather than the icon it maps to', () => {
    expect(resolveLucideIconName('pencil')).toBe('pencil');
  });

  it('still rejects a name nothing can draw', () => {
    expect(resolveLucideIconName('not-an-icon-at-all')).toBeNull();
  });

  it('does not consult getIcon for values that cannot be an id', () => {
    expect(resolveLucideIconName('Some prose here')).toBeNull();
    expect(resolveLucideIconName('photo.png')).toBeNull();
    expect(resolveLucideIconName('#e63946')).toBeNull();
    expect(resolveLucideIconName('UPPER')).toBeNull();
  });
});
