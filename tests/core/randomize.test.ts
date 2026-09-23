import { vi } from 'vitest';
import type { Mock } from 'vitest';
import {
  shuffleArray,
  getActiveBasesView,
  openRandomFile,
  toggleShuffleActiveView,
} from '../../src/core/randomize';
import { App, TFile } from 'obsidian';
// Imported by path, not from 'obsidian' — tsc types that specifier from the real
// obsidian.d.ts, which has no notice log. Same module instance either way.
import { noticeLog, resetNoticeLog } from '../__mocks__/obsidian';

const NO_VISIBLE_BASE = 'No visible base';

describe('randomize', () => {
  describe('shuffleArray', () => {
    it('should shuffle array to produce different order', () => {
      const original = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const shuffled = shuffleArray([...original]);

      // Array should be same length
      expect(shuffled.length).toBe(original.length);

      // Should contain same elements
      expect(shuffled.sort()).toEqual(original.sort());

      // Very unlikely to be in same order (probability 1/3628800)
      // Run multiple times to ensure randomness
      let allSame = true;
      for (let i = 0; i < 10; i++) {
        const test = shuffleArray([...original]);
        if (JSON.stringify(test) !== JSON.stringify(original)) {
          allSame = false;
          break;
        }
      }
      expect(allSame).toBe(false);
    });

    it('should not lose any elements', () => {
      const original = ['a', 'b', 'c', 'd', 'e'];
      const shuffled = shuffleArray([...original]);

      original.forEach((item) => {
        expect(shuffled).toContain(item);
      });
    });

    it('should preserve array length', () => {
      const arrays = [
        [],
        [1],
        [1, 2],
        [1, 2, 3, 4, 5],
        Array(100)
          .fill(0)
          .map((_, i) => i),
      ];

      arrays.forEach((arr) => {
        const shuffled = shuffleArray([...arr]);
        expect(shuffled.length).toBe(arr.length);
      });
    });

    it('should handle empty arrays', () => {
      const result = shuffleArray([]);
      expect(result).toEqual([]);
    });

    it('should handle single-element arrays', () => {
      const result = shuffleArray([42]);
      expect(result).toEqual([42]);
    });

    it('should handle two-element arrays', () => {
      const original = [1, 2];
      const results = new Set();

      // Run multiple times - should see both [1,2] and [2,1]
      for (let i = 0; i < 50; i++) {
        const shuffled = shuffleArray([...original]);
        results.add(JSON.stringify(shuffled));
      }

      // Should have seen both permutations
      expect(results.size).toBeGreaterThan(1);
    });

    it('should shuffle in place (mutate original array)', () => {
      const original = [1, 2, 3, 4, 5];
      const reference = original;
      const result = shuffleArray(original);

      // Should return the same array reference
      expect(result).toBe(reference);
    });

    it('should work with different data types', () => {
      const strings = shuffleArray(['a', 'b', 'c', 'd']);
      expect(strings.length).toBe(4);

      const objects = shuffleArray([{ id: 1 }, { id: 2 }, { id: 3 }]);
      expect(objects.length).toBe(3);

      const mixed = shuffleArray([1, 'two', { three: 3 }, null, undefined]);
      expect(mixed.length).toBe(5);
    });

    it('should use Fisher-Yates algorithm (uniform distribution)', () => {
      // Test that all positions get shuffled
      const original = [1, 2, 3];
      const positionCounts = [
        { 1: 0, 2: 0, 3: 0 },
        { 1: 0, 2: 0, 3: 0 },
        { 1: 0, 2: 0, 3: 0 },
      ];

      // Run many shuffles
      for (let i = 0; i < 300; i++) {
        const shuffled = shuffleArray([...original]);
        shuffled.forEach((value, index) => {
          positionCounts[index][value]++;
        });
      }

      // Each element should appear in each position roughly equally
      // With 300 runs, expect each to appear ~100 times (+/- 50)
      positionCounts.forEach((counts) => {
        Object.values(counts).forEach((count) => {
          expect(count).toBeGreaterThan(50);
          expect(count).toBeLessThan(150);
        });
      });
    });
  });

  describe('getActiveBasesView', () => {
    let mockApp: App;

    beforeEach(() => {
      mockApp = new App();
    });

    it('should return null when no active leaf', () => {
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(null);
      const result = getActiveBasesView(mockApp);
      expect(result).toBeNull();
    });

    it('should return null when active view is not a Bases view', () => {
      const mockLeaf = {
        view: {
          getViewType: () => 'markdown',
        },
        getViewState: () => ({ type: 'markdown', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      const result = getActiveBasesView(mockApp);
      expect(result).toBeNull();
    });

    it('should return Dynamic Views Grid view data', () => {
      const mockData = {
        data: [{ file: { path: 'test.md' } }],
      };

      const mockView = {
        type: 'dynamic-views-grid',
        data: mockData,
        onDataUpdated: vi.fn(),
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: {
            view: mockView,
          },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      const result = getActiveBasesView(mockApp);
      expect(result).toBe(mockView);
      expect(result?.type).toBe('dynamic-views-grid');
    });

    it('should return Dynamic Views Masonry view data', () => {
      const mockView = {
        type: 'dynamic-views-masonry',
        data: { data: [] },
        onDataUpdated: vi.fn(),
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: {
            view: mockView,
          },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      const result = getActiveBasesView(mockApp);
      expect(result).toBe(mockView);
      expect(result?.type).toBe('dynamic-views-masonry');
    });

    it('should handle standard Bases views', () => {
      const mockOnDataUpdated = vi.fn();
      const mockView = {
        type: 'table',
        data: { data: [{ file: { path: 'test.md' } }] },
        onDataUpdated: mockOnDataUpdated,
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: {
            view: mockView,
          },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      const result = getActiveBasesView(mockApp);
      expect(result?.type).toBe('table');
      expect(result?.data).toBe(mockView.data);
    });
  });

  describe('openRandomFile', () => {
    let mockApp: App;

    beforeEach(() => {
      mockApp = new App();
      mockApp.workspace.openLinkText = vi.fn().mockResolvedValue(undefined);
      resetNoticeLog();
    });

    it('should show notice when no active Bases view', async () => {
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(null);
      await openRandomFile(mockApp, null, false);
      expect(noticeLog).toEqual([NO_VISIBLE_BASE]);
    });

    it('should return early when no entries', async () => {
      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: [] },
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      await openRandomFile(mockApp, null, false);
      expect(mockApp.workspace.openLinkText).not.toHaveBeenCalled();
    });

    it('should open random file from entries', async () => {
      const mockEntries = [
        { file: { path: 'file1.md' } },
        { file: { path: 'file2.md' } },
        { file: { path: 'file3.md' } },
      ];

      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      await openRandomFile(mockApp, null, false);

      expect(mockApp.workspace.openLinkText).toHaveBeenCalledTimes(1);
      const calledPath = (mockApp.workspace.openLinkText as Mock).mock
        .calls[0][0];
      expect(['file1.md', 'file2.md', 'file3.md']).toContain(calledPath);
    });

    it('opens a new tab in the base own tab group when the setting is on', async () => {
      const mockEntries = [{ file: { path: 'file.md' } }];
      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
      };
      const openFile = vi.fn();
      const parent = { children: [] as unknown[] };
      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
        parent,
      };
      parent.children.push(mockLeaf);
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);
      mockApp.vault.getAbstractFileByPath = vi
        .fn()
        .mockReturnValue(new TFile());
      mockApp.workspace.createLeafInParent = vi
        .fn()
        .mockReturnValue({ openFile });
      mockApp.workspace.revealLeaf = vi.fn();

      await openRandomFile(mockApp, null, true);

      expect(mockApp.workspace.createLeafInParent).toHaveBeenCalledWith(
        parent,
        1
      );
      expect(openFile).toHaveBeenCalledTimes(1);
      expect(mockApp.workspace.openLinkText).not.toHaveBeenCalled();
    });

    it('falls back to openLinkText when the source leaf cannot be resolved to a file', async () => {
      const mockEntries = [{ file: { path: 'file.md' } }];
      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
      };
      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);
      mockApp.vault.getAbstractFileByPath = vi.fn().mockReturnValue(null);

      await openRandomFile(mockApp, null, true);

      expect(mockApp.workspace.openLinkText).toHaveBeenCalledWith(
        'file.md',
        '',
        false,
        undefined
      );
    });

    it('should handle entries without files', async () => {
      const mockEntries = [{ file: null }];
      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      await openRandomFile(mockApp, null, false);
      expect(mockApp.workspace.openLinkText).not.toHaveBeenCalled();
    });

    it('falls back to the first visible base when the most recent leaf is not a base', async () => {
      const mockEntries = [{ file: { path: 'file.md' } }];
      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
      };
      const nonBasesLeaf = { view: { getViewType: () => 'markdown' } };
      const basesLeaf = {
        view: { getViewType: () => 'bases', controller: { view: mockView } },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi
        .fn()
        .mockReturnValue(nonBasesLeaf);
      mockApp.workspace.iterateAllLeaves = vi.fn((cb) => {
        [nonBasesLeaf, basesLeaf].forEach((l) => cb(l));
      });

      await openRandomFile(mockApp, null, false);

      expect(mockApp.workspace.openLinkText).toHaveBeenCalledWith(
        'file.md',
        '',
        false,
        undefined
      );
    });

    it('skips a hidden base while searching for a visible source', async () => {
      const nonBasesLeaf = { view: { getViewType: () => 'markdown' } };
      const hiddenBasesLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: {
            view: {
              type: 'dynamic-views-grid',
              data: { data: [{ file: { path: 'hidden.md' } }] },
            },
          },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
        isVisible: () => false,
      };
      const visibleBasesLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: {
            view: {
              type: 'dynamic-views-grid',
              data: { data: [{ file: { path: 'visible.md' } }] },
            },
          },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi
        .fn()
        .mockReturnValue(nonBasesLeaf);
      mockApp.workspace.iterateAllLeaves = vi.fn((cb) => {
        [hiddenBasesLeaf, visibleBasesLeaf].forEach((l) => cb(l));
      });

      await openRandomFile(mockApp, null, false);

      expect(mockApp.workspace.openLinkText).toHaveBeenCalledWith(
        'visible.md',
        '',
        false,
        undefined
      );
    });

    it('forces the counterpart pane when the source base is pinned, even with the setting on', async () => {
      const mockEntries = [{ file: { path: 'file.md' } }];
      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
      };
      const mockLeaf = {
        view: { getViewType: () => 'bases', controller: { view: mockView } },
        getViewState: () => ({ type: 'bases', state: {}, pinned: true }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      await openRandomFile(mockApp, null, true);

      expect(mockApp.workspace.openLinkText).toHaveBeenCalledWith(
        'file.md',
        '',
        false,
        undefined
      );
    });

    // Composes the fallback-to-visible-base lookup with the pinned-source
    // downgrade. The pin wins even when the base was found only by visibility and
    // never held focus, so the file can replace whatever the user was reading in
    // the counterpart pane — decided deliberately over gating on focus.
    it('downgrades to the same pane when the fallback-found visible base is pinned', async () => {
      const mockEntries = [{ file: { path: 'file.md' } }];
      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
      };
      const nonBasesLeaf = { view: { getViewType: () => 'markdown' } };
      const basesLeaf = {
        view: { getViewType: () => 'bases', controller: { view: mockView } },
        getViewState: () => ({ type: 'bases', state: {}, pinned: true }),
      };
      mockApp.workspace.getMostRecentLeaf = vi
        .fn()
        .mockReturnValue(nonBasesLeaf);
      mockApp.workspace.iterateAllLeaves = vi.fn((cb) => {
        [nonBasesLeaf, basesLeaf].forEach((l) => cb(l));
      });

      await openRandomFile(mockApp, null, true);

      expect(mockApp.workspace.openLinkText).toHaveBeenCalledWith(
        'file.md',
        '',
        false,
        undefined
      );
    });

    // A base's query can return `.base` files, and the pane that receives one is
    // usually the focused pane — which would make the command's own output the
    // source for the next press, silently switching which query is sampled.
    it('skips a focused base that is showing the file it just opened', async () => {
      const sourceView = {
        type: 'dynamic-views-grid',
        data: { data: [{ file: { path: 'Sub/Other.base' } }] },
      };
      const sourceLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: sourceView },
          file: { path: 'Source.base' },
        },
        getViewState: () => ({ type: 'bases', state: {}, pinned: true }),
      };
      // The counterpart pane after it received `Sub/Other.base`: focused, and a
      // Bases leaf in its own right.
      const outputLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: {
            view: {
              type: 'dynamic-views-grid',
              data: { data: [{ file: { path: 'never-picked.md' } }] },
            },
          },
          file: { path: 'Sub/Other.base' },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(sourceLeaf);
      mockApp.workspace.iterateAllLeaves = vi.fn((cb) => {
        [outputLeaf, sourceLeaf].forEach((l) => cb(l));
      });

      await openRandomFile(mockApp, null, false);
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(outputLeaf);
      await openRandomFile(mockApp, null, false);

      expect(mockApp.workspace.openLinkText).toHaveBeenCalledTimes(2);
      expect(mockApp.workspace.openLinkText).toHaveBeenLastCalledWith(
        'Sub/Other.base',
        '',
        false,
        undefined
      );
    });

    it('still acts on a base it opened when nothing else is available', async () => {
      const onlyLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: {
            view: {
              type: 'dynamic-views-grid',
              data: { data: [{ file: { path: 'Solo.base' } }] },
            },
          },
          file: { path: 'Solo.base' },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(onlyLeaf);
      mockApp.workspace.iterateAllLeaves = vi.fn((cb) => cb(onlyLeaf));

      await openRandomFile(mockApp, null, false);
      await openRandomFile(mockApp, null, false);

      expect(noticeLog).toEqual([]);
      expect(mockApp.workspace.openLinkText).toHaveBeenCalledTimes(2);
    });
  });

  describe('toggleShuffleActiveView', () => {
    let mockApp: App;

    beforeEach(() => {
      mockApp = new App();
      resetNoticeLog();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('should show notice when no active Bases view', () => {
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(null);
      toggleShuffleActiveView(mockApp);
      expect(noticeLog).toEqual([NO_VISIBLE_BASE]);
    });

    it('should toggle shuffle on Dynamic Views Grid view', () => {
      const mockOnDataUpdated = vi.fn();
      const mockEntries = [
        { file: { path: 'a.md' } },
        { file: { path: 'b.md' } },
        { file: { path: 'c.md' } },
      ];

      const mockView = {
        type: 'dynamic-views-grid',
        data: { data: mockEntries },
        onDataUpdated: mockOnDataUpdated,
        isShuffled: false,
        shuffledOrder: [],
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      toggleShuffleActiveView(mockApp);

      expect(mockView.isShuffled).toBe(true);
      expect(mockView.shuffledOrder.length).toBe(3);
      // Files, not paths — the shuffle survives a rename
      expect(new Set(mockView.shuffledOrder)).toEqual(
        new Set(mockEntries.map((e) => e.file))
      );
      expect(mockOnDataUpdated).toHaveBeenCalled();
    });

    it('should reshuffle when toggling on already shuffled view', () => {
      const mockOnDataUpdated = vi.fn();
      const existingFile = { path: 'a.md' };
      const mockView = {
        type: 'dynamic-views-masonry',
        data: { data: [{ file: { path: 'a.md' } }] },
        onDataUpdated: mockOnDataUpdated,
        isShuffled: true,
        shuffledOrder: [existingFile],
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      toggleShuffleActiveView(mockApp);

      // Always reshuffles - original sort restores on view reopen
      expect(mockView.isShuffled).toBe(true);
      expect(mockView.shuffledOrder).toHaveLength(1);
      expect(mockOnDataUpdated).toHaveBeenCalled();
    });

    it('should shuffle standard Bases views once', () => {
      const mockOnDataUpdated = vi.fn();
      const mockEntries = [
        { file: { path: 'a.md' } },
        { file: { path: 'b.md' } },
        { file: { path: 'c.md' } },
      ];

      const mockView = {
        type: 'table',
        data: { data: mockEntries },
        onDataUpdated: mockOnDataUpdated,
      };

      const mockLeaf = {
        view: {
          getViewType: () => 'bases',
          controller: { view: mockView },
        },
        getViewState: () => ({ type: 'bases', state: {} }),
      };
      mockApp.workspace.getMostRecentLeaf = vi.fn().mockReturnValue(mockLeaf);

      toggleShuffleActiveView(mockApp);

      // Entries should be shuffled in place
      expect(mockEntries.length).toBe(3);
      expect(mockOnDataUpdated).toHaveBeenCalled();
    });
  });
});
