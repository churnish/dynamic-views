import { App, Menu, Notice, TFile } from 'obsidian';

// The built-in Bases views' menu section order; '' holds items that name no section (most plugins' items).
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

/** The menu for this event, with the built-in Bases views' section order. */
function createOrderedMenu(e: MouseEvent): Menu {
  e.stopPropagation();
  return Menu.forEvent(e).addSections(MENU_SECTIONS);
}

/** Shows a card's file menu at the event. Its items, their order and the phone file name label match the file menu of Obsidian's built-in Bases views, in native menus (Native interface on) and HTML menus alike; each deliberate difference is commented where it is made. */
export function showFileContextMenu(
  e: MouseEvent,
  app: App,
  file: TFile,
  url?: string
): void {
  const menu = createOrderedMenu(e);
  // Difference: a URL target merges native's URL actions into the file menu. Added first so they lead their sections, where a link's own actions sit.
  if (url) app.workspace.handleExternalLinkContextMenu(menu, url);
  // Also folds the file's copy actions into the "Copy path" submenu, as it does in every file menu
  app.workspace.handleLinkContextMenu(menu, file.path, '');
  menu.addItem((item) =>
    item
      .setSection('danger')
      .setTitle('Delete file')
      .setIcon('lucide-trash-2')
      .setWarning(true)
      .onClick(async () => {
        try {
          await app.fileManager.promptForDeletion(file);
        } catch {
          new Notice('Failed to delete file');
        }
      })
  );
}

/** Shows the menu for a link in a property value: the linked file's own actions without Delete file, and for an unresolved link only the offer to create the file. */
export function showLinkContextMenu(
  e: MouseEvent,
  app: App,
  linktext: string
): void {
  // Difference: the built-in Cards view lets a property link's right-click reach the card, so its menu also carries the card's own file menu (a second "Open in new tab", the card's "Delete file"); stopping the event here keeps only the link's menu.
  app.workspace.handleLinkContextMenu(createOrderedMenu(e), linktext, '');
}
