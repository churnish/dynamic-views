import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TFile } from 'obsidian';
import {
  showFileContextMenu,
  showLinkContextMenu,
} from '../../src/core/context-menu';
// Imported by path, not from 'obsidian' — tsc types that specifier from the real obsidian.d.ts, which has no notice log. Same module instance either way.
import { noticeLog, resetNoticeLog } from '../__mocks__/obsidian';

const { FakeMenu } = vi.hoisted(() => {
  /** Records what the menu code sets on an item. */
  class FakeMenuItem {
    section?: string;
    title?: string;
    icon?: string;
    warning = false;
    click?: () => unknown;
    setSection(section: string): this {
      this.section = section;
      return this;
    }
    setTitle(title: string): this {
      this.title = title;
      return this;
    }
    setIcon(icon: string): this {
      this.icon = icon;
      return this;
    }
    setWarning(warning: boolean): this {
      this.warning = warning;
      return this;
    }
    onClick(callback: () => unknown): this {
      this.click = callback;
      return this;
    }
  }

  /** Records the section and item calls the menu code makes; `forEvent` hands out a fresh one per event, as the real menu does. */
  class FakeMenu {
    static last: FakeMenu | null = null;
    static forEvent(): FakeMenu {
      FakeMenu.last = new FakeMenu();
      return FakeMenu.last;
    }
    addSections = vi.fn((_sections: string[]) => this);
    items: FakeMenuItem[] = [];
    addItem = vi.fn((callback: (item: FakeMenuItem) => unknown) => {
      const item = new FakeMenuItem();
      this.items.push(item);
      callback(item);
      return this;
    });
  }

  return { FakeMenu };
});

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  Menu: FakeMenu,
}));

const MENU_SECTIONS = [
  'title',
  'open',
  'action-primary',
  'action',
  'info',
  'info.copy',
  'view',
  'system',
  '',
  'danger',
];

const file = Object.assign(new TFile(), { path: 'Folder/Note.md' });

function makeApp() {
  return {
    workspace: {
      handleLinkContextMenu: vi.fn(),
      handleExternalLinkContextMenu: vi.fn(),
    },
    fileManager: { promptForDeletion: vi.fn(() => Promise.resolve(true)) },
  };
}

function makeEvent(): MouseEvent {
  const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  vi.spyOn(e, 'stopPropagation');
  return e;
}

function lastMenu(): InstanceType<typeof FakeMenu> {
  if (!FakeMenu.last) throw new Error('no menu was created');
  return FakeMenu.last;
}

beforeEach(() => {
  FakeMenu.last = null;
  resetNoticeLog();
});

describe('showFileContextMenu', () => {
  it('declares the built-in Bases views section order', () => {
    const e = makeEvent();
    showFileContextMenu(e, makeApp() as never, file);

    expect(lastMenu().addSections).toHaveBeenCalledWith(MENU_SECTIONS);
    expect(e.stopPropagation).toHaveBeenCalled();
  });

  it("hands the file's path to native's link menu and skips the URL actions without a URL", () => {
    const app = makeApp();
    showFileContextMenu(makeEvent(), app as never, file);

    expect(app.workspace.handleLinkContextMenu).toHaveBeenCalledWith(
      lastMenu(),
      file.path,
      ''
    );
    expect(app.workspace.handleExternalLinkContextMenu).not.toHaveBeenCalled();
  });

  it("adds native's URL actions before the file's link actions for a URL target", () => {
    const app = makeApp();
    const url = 'https://example.com/page';
    showFileContextMenu(makeEvent(), app as never, file, url);

    const external = app.workspace.handleExternalLinkContextMenu;
    const link = app.workspace.handleLinkContextMenu;
    expect(external).toHaveBeenCalledWith(lastMenu(), url);
    expect(external.mock.invocationCallOrder[0]).toBeLessThan(
      link.mock.invocationCallOrder[0]
    );
  });

  it('ends with a warning Delete file item in the danger section that prompts for deletion', async () => {
    const app = makeApp();
    showFileContextMenu(makeEvent(), app as never, file);

    const item = lastMenu().items.at(-1);
    expect(item).toMatchObject({
      section: 'danger',
      title: 'Delete file',
      warning: true,
    });
    await item?.click?.();
    expect(app.fileManager.promptForDeletion).toHaveBeenCalledWith(file);
    expect(noticeLog).toEqual([]);
  });

  it('shows a notice when the deletion fails', async () => {
    const app = makeApp();
    app.fileManager.promptForDeletion.mockRejectedValueOnce(new Error('boom'));
    showFileContextMenu(makeEvent(), app as never, file);

    await lastMenu().items.at(-1)?.click?.();
    expect(noticeLog).toEqual(['Failed to delete file']);
  });
});

describe('showLinkContextMenu', () => {
  it("declares the same section order and leaves the items to native's link menu", () => {
    const app = makeApp();
    const e = makeEvent();
    showLinkContextMenu(e, app as never, 'Linked Note');

    const menu = lastMenu();
    expect(menu.addSections).toHaveBeenCalledWith(MENU_SECTIONS);
    expect(app.workspace.handleLinkContextMenu).toHaveBeenCalledWith(
      menu,
      'Linked Note',
      ''
    );
    expect(menu.addItem).not.toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalled();
  });
});
