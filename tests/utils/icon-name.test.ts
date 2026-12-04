import { vi, describe, it, expect } from 'vitest';

// A spy rather than the shared mock: the memo is only observable through the
// call count, and every other assertion here works the same either way.
const { getIconIds, getIcon } = vi.hoisted(() => {
  const ids = ['lucide-mails', 'lucide-star', 'plugin-registered-icon'];
  // Models the one thing that matters about the real getIcon: it also draws
  // Obsidian's legacy aliases, so it says yes to names getIconIds() never
  // returns.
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

  // A fresh copy of the module, so its memo starts empty whatever the cases before it looked up, and the spy's history holds only this case's calls, since Vitest clears it before each test.
  it('builds the registry once across lookups', async () => {
    vi.resetModules();
    const fresh = await import('../../src/utils/icon-name');

    fresh.resolveLucideIconName('mails');
    fresh.resolveLucideIconName('lucide-star');
    fresh.resolveLucideIconName('nope');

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
    expect(getIcon).not.toHaveBeenCalled();
  });
});
