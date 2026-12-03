/**
 * Mock implementation of Obsidian API for testing
 * Based on obsidian.d.ts from obsidianmd/obsidian-api
 */
import { vi } from 'vitest';

export class App {
  vault = new Vault();
  workspace = new Workspace();
  metadataCache = new MetadataCache();
  metadataTypeManager = new MetadataTypeManager();
  fileManager = new FileManager();
  // Undocumented: what an `html()` value's renderTo calls on the element it drew into
  fixFileLinks = vi.fn();
  renderContext = new RenderContext();
}

export class Vault {
  adapter = {
    exists: vi.fn().mockResolvedValue(true),
    read: vi.fn().mockResolvedValue(''),
    readBinary: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
  };

  read(file: TFile): Promise<string> {
    return Promise.resolve('');
  }

  cachedRead(file: TFile): Promise<string> {
    return Promise.resolve('');
  }

  /** Obsidian's own default for `focusNewTab` ("Always focus new tabs") is on. */
  getConfig(key: string): unknown {
    return key === 'focusNewTab' ? true : undefined;
  }

  async process(file: TFile, fn: (content: string) => string): Promise<string> {
    const content = await this.read(file);
    return fn(content);
  }

  getAbstractFileByPath(path: string): TAbstractFile | null {
    return null;
  }

  getFiles(): TFile[] {
    return [];
  }
}

export class Workspace {
  on(name: string, callback: (...args: any[]) => any): void {
    // Mock event registration
  }

  off(name: string, callback: (...args: any[]) => any): void {
    // Mock event removal
  }

  getMostRecentLeaf(): WorkspaceLeaf | null {
    return null;
  }

  iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => any): void {
    // Mock leaf iteration — tests stub this directly when needed
  }
}

export class WorkspaceLeaf {
  view: View = new View();

  getViewState(): { type: string; state: Record<string, unknown> } {
    return { type: '', state: {} };
  }
}

export class View {
  getViewType(): string {
    return '';
  }
}

export class MetadataCache {
  getFileCache(file: TFile): CachedMetadata | null {
    return null;
  }

  getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null {
    return null;
  }

  getBacklinksForFile(file: TFile): { data: Map<string, any[]> } | null {
    return { data: new Map() };
  }
}

export class MetadataTypeManager {
  getAllProperties(): Record<string, { name?: string; widget?: string }> {
    return {};
  }
}

export class FileManager {
  processFrontMatter(
    file: TFile,
    fn: (frontmatter: any) => void
  ): Promise<void> {
    return Promise.resolve();
  }
}

export abstract class TAbstractFile {
  vault!: Vault;
  path!: string;
  name!: string;
  parent!: TFolder | null;
}

export class TFile extends TAbstractFile {
  stat!: { ctime: number; mtime: number; size: number };
  basename!: string;
  extension!: string;
}

export class TFolder extends TAbstractFile {
  children!: TAbstractFile[];
  isRoot(): boolean {
    return !this.parent;
  }
}

export interface CachedMetadata {
  frontmatter?: Record<string, any>;
  links?: Array<{ link: string; displayText: string }>;
  embeds?: Array<{ link: string }>;
  tags?: Array<{ tag: string }>;
  headings?: Array<{ heading: string; level: number }>;
}

export class Component {
  _loaded = false;

  load(): void {
    this._loaded = true;
  }

  onload(): void {
    // Override in subclass
  }

  unload(): void {
    this._loaded = false;
  }

  onunload(): void {
    // Override in subclass
  }

  register(cb: () => any): void {
    // Mock registration
  }

  registerEvent(eventRef: any): void {
    // Mock event registration
  }

  registerDomEvent(el: HTMLElement, type: string, callback: any): void {
    // Mock DOM event registration
  }

  addChild(component: Component): Component {
    component.load();
    return component;
  }

  removeChild(component: Component): Component {
    component.unload();
    return component;
  }
}

export abstract class BasesView extends Component {
  abstract type: string;
  app!: App;
  config!: any;
  allProperties: any[] = [];
  data: any = { entries: [] };

  abstract onDataUpdated(): void;

  createFileForView(
    baseFileName: string,
    frontmatterProcessor?: (frontmatter: any) => void
  ): void {
    // Mock file creation
  }
}

export class Plugin extends Component {
  app!: App;
  manifest!: PluginManifest;

  addRibbonIcon(
    icon: string,
    title: string,
    callback: () => void
  ): HTMLElement {
    return document.createElement('div');
  }

  addCommand(command: Command): Command {
    return command;
  }

  registerView(type: string, viewCreator: (leaf: any) => any): void {
    // Mock view registration
  }

  registerMarkdownCodeBlockProcessor(language: string, handler: any): void {
    // Mock code block processor
  }

  loadData(): Promise<any> {
    return Promise.resolve({});
  }

  saveData(data: any): Promise<void> {
    return Promise.resolve();
  }
}

export class SettingTab {
  app!: App;
  containerEl: HTMLElement = document.createElement('div');
  icon = '';
  settingItems: any[] = [];

  getSettingDefinitions(): any[] {
    return [];
  }

  /** Re-evaluates `visible`/`disabled` predicates against existing DOM */
  refreshDomState(): void {
    // Mock predicate refresh
  }

  /** Rebuilds rows from a fresh getSettingDefinitions() call */
  update(): void {
    // Mock definition rebuild
  }

  display(): void {
    // Mock render
  }

  hide(): void {
    // Mock teardown
  }

  getControlValue(key: string): unknown {
    return undefined;
  }

  setControlValue(key: string, value: unknown): void | Promise<void> {
    // Mock write path
  }
}

export class PluginSettingTab extends SettingTab {
  plugin: Plugin;

  constructor(app: App, plugin: Plugin) {
    super();
    this.app = app;
    this.plugin = plugin;
  }
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  minAppVersion: string;
  description: string;
  author: string;
  authorUrl?: string;
  isDesktopOnly?: boolean;
}

export interface Command {
  id: string;
  name: string;
  callback?: () => void;
  checkCallback?: (checking: boolean) => boolean | void;
  hotkeys?: Hotkey[];
}

export interface Hotkey {
  modifiers: string[];
  key: string;
}

// Mock Notice
//
// Messages accumulate here rather than going to the console: version-bump.mjs runs eslint with `no-console` as an error over the whole repo as a release gate, so a console.log in this file would fail `npm run preversion`.
// The log is module-level rather than an instance field because a test cannot read one. `import { Notice } from 'obsidian'` is aliased to this file only at runtime by vitest, while tsc resolves it to the real obsidian.d.ts, whose Notice declares noticeEl/containerEl/messageEl and no message. Importing this log by relative path types correctly and resolves to the same module instance.
export const noticeLog: string[] = [];

export function resetNoticeLog(): void {
  noticeLog.length = 0;
}

export class Notice {
  constructor(message: string, timeout?: number) {
    noticeLog.push(message);
  }
}

// Mock requestUrl
export function requestUrl(request: string | { url: string }): Promise<any> {
  return Promise.resolve({
    status: 200,
    text: '',
    json: {},
    arrayBuffer: new ArrayBuffer(0),
  });
}

// Mock normalizePath
export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/');
}

// Mock getLinkpath — strips a #heading or ^block subpath, as Obsidian's own does
export function getLinkpath(linktext: string): string {
  const match = /[#^]/.exec(linktext);
  return match ? linktext.slice(0, match.index) : linktext;
}

// Mock setIcon
export function setIcon(parent: HTMLElement, iconId: string): void {
  parent.setAttribute('data-icon', iconId);
}

// Mock getIconIds — mirrors the real shape: Lucide names carry the prefix,
// plugin-registered ones do not.
export function getIconIds(): string[] {
  return [
    'lucide-mails',
    'lucide-star',
    'lucide-file',
    'lucide-image',
    // One of the two names that are both a Lucide icon and a CSS color keyword
    'lucide-wheat',
    'plugin-registered-icon',
  ];
}

// Mock Scope — handlers are stored so a test can invoke them directly, since
// nothing here reproduces Obsidian's keymap dispatch.
export class Scope {
  parent: Scope | undefined;
  handlers: Array<(e: KeyboardEvent, ctx?: unknown) => unknown> = [];

  constructor(parent?: Scope) {
    this.parent = parent;
  }

  register(
    _modifiers: string[] | null,
    _key: string | null,
    func: (e: KeyboardEvent, ctx?: unknown) => unknown
  ): unknown {
    this.handlers.push(func);
    return func;
  }

  unregister(): void {}
}

// Mock PopoverSuggest — `open` and `close` are plain no-ops on the prototype, spy-able via `PopoverSuggest.prototype` since callers hold no reference to the entry instance. The real pair also pushes and pops a keymap scope and a history entry; these must never touch `app.keymap` on their own, because the image viewer tests take its scope to be the last `pushScope` call, which a pushing mock would displace.
export abstract class PopoverSuggest<T> {
  app: App;
  scope: Scope;

  constructor(app: App, scope?: Scope) {
    this.app = app;
    this.scope = new Scope(scope);
  }

  open(): void {
    // Real PopoverSuggest attaches DOM and pushes a keymap scope; this mock does neither
  }

  close(): void {
    // Real PopoverSuggest detaches DOM and pops its keymap scope; this mock does neither
  }

  abstract renderSuggestion(value: T, el: HTMLElement): void;
  abstract selectSuggestion(value: T, evt: MouseEvent | KeyboardEvent): void;
}

// Mock YAML helpers — use JSON for test simplicity
export function parseYaml(content: string): unknown {
  return JSON.parse(content);
}

export function stringifyYaml(obj: unknown): string {
  return JSON.stringify(obj);
}

// Mock moment (Obsidian re-exports moment.js)
export const moment = (ts: number) => ({
  format: (fmt: string) => `${ts}-${fmt}`,
});

// Mock Platform
export const Platform = {
  isMobile: false,
  isDesktop: true,
  isDesktopApp: true,
  isMobileApp: false,
  isIosApp: false,
  isAndroidApp: false,
  isPhone: false,
  isTablet: false,
  isMacOS: false,
  isWin: false,
  isLinux: false,
  isSafari: false,
};

// Mock Keymap — mirrors Obsidian's Keymap.isModEvent: middle-click or Mod alone
// is 'tab', Mod+Alt is 'split', Mod+Alt+Shift is 'window'. Mod is metaKey on
// macOS, ctrlKey elsewhere, keyed off the mutable Platform.isMacOS above.
export class Keymap {
  static isModEvent(
    evt?: MouseEvent | KeyboardEvent | TouchEvent | PointerEvent | null
  ): 'tab' | 'split' | 'window' | boolean {
    if (!evt) return false;
    const mouseEvt = evt as MouseEvent;
    if (mouseEvt.button === 1) return 'tab';
    const isMod = Platform.isMacOS ? mouseEvt.metaKey : mouseEvt.ctrlKey;
    if (!isMod) return false;
    if (!mouseEvt.altKey) return 'tab';
    return mouseEvt.shiftKey ? 'window' : 'split';
  }
}

// Mock getIcon — models the one behavior resolveLucideIconName depends on that
// getIconIds() cannot express: the real getIcon also draws Obsidian's legacy
// aliases, names no list returns.
const MOCK_ICON_ALIASES = ['gear', 'trash', 'pencil'];

export function getIcon(iconId: string): object | null {
  const ids = getIconIds();
  if (ids.includes(iconId) || ids.includes(`lucide-${iconId}`)) return {};
  return MOCK_ICON_ALIASES.includes(iconId) ? {} : null;
}

// Mock Bases values — the real ones hold their raw value on an undeclared `data`, which is all the inline value marker reads
export class StringValue {
  data: string;

  constructor(data: string) {
    this.data = data;
  }

  toString(): string {
    return this.data;
  }
}

export class ImageValue extends StringValue {}

export class IconValue extends StringValue {}

export class HTMLValue extends StringValue {}

export class LinkValue extends StringValue {}

export class UrlValue extends StringValue {
  // Draws as Obsidian draws a URL value without a display: an external link captioned with its address
  renderTo(el: HTMLElement, _ctx: RenderContext): void {
    el.createEl('a', {
      cls: 'external-link',
      href: this.data,
      text: this.data,
    });
  }
}

// Mock list value — `get()` returns the item at the index, as the real one returns the value it converts a raw item to
export class ListValue {
  data: unknown[];

  constructor(data: unknown[]) {
    this.data = data;
  }

  length(): number {
    return this.data.length;
  }

  get(index: number): unknown {
    return this.data[index];
  }
}

export class RenderContext {
  hoverPopover = null;
}

// Stand-in for Obsidian's sanitizer: parses into a fragment owned by the main document, as the real one imports into it, and drops `script` and `on*` attributes — enough for a suite to tell sanitized output from raw markup
export function sanitizeHTMLToDom(html: string): DocumentFragment {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const fragment = document.createDocumentFragment();
  for (const node of Array.from(parsed.body.childNodes)) {
    fragment.append(document.importNode(node, true));
  }
  for (const script of Array.from(fragment.querySelectorAll('script'))) {
    script.remove();
  }
  for (const el of Array.from(fragment.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return fragment;
}

// Mock of the static equality test only — same identity-then-same-class-then-data shape as Obsidian's, with `data` standing in for each class's own equals()
export abstract class Value {
  static equals(
    a: { data?: unknown } | null,
    b: { data?: unknown } | null
  ): boolean {
    return (
      a === b ||
      (!!a && !!b && a.constructor === b.constructor && a.data === b.data)
    );
  }
}
