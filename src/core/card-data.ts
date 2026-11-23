/** Per-card cleanup handle for individual card teardown (virtual scrolling) */
export interface CardHandle {
  el: HTMLElement;
  cleanup: () => void;
}

/** Normalized card data structure (framework-agnostic) */
export interface CardData {
  path: string;
  name: string;
  title: string;
  tags: string[]; // tags in YAML + note body (file.tags property)
  yamlTags: string[]; // YAML tags only (tags property)
  ctime: number; // milliseconds
  mtime: number; // milliseconds
  folderPath: string;
  textPreview?: string;
  subtitle?: string;
  /** Subtitle value is a formatted date — mirrors the per-property `isDate` flag below */
  subtitleIsDate?: boolean;
  imageUrl?: string | string[];
  /** CSS colour the image property resolved to — mutually exclusive with `imageUrl`. */
  imageColor?: string;
  /** Registered icon id the image property resolved to — mutually exclusive with `imageUrl` and `imageColor`. */
  imageIcon?: string;
  /** Emoji the image property resolved to — mutually exclusive with `imageUrl`, `imageColor` and `imageIcon`. Normalised to emoji presentation. */
  imageEmoji?: string;
  /** Registered icon id the Icon property resolved to — mutually exclusive with `emoji` and `iconImage`. Absent when no property is set, or when its value names no icon. */
  icon?: string;
  /** Emoji the Icon property resolved to — mutually exclusive with `icon` and `iconImage`. Drawn as calibrated svg glyphs in the icon slot. */
  emoji?: string;
  /** Image the Icon property named, as a URL or vault link path, resolved to a src at each draw — mutually exclusive with `icon` and `emoji`. */
  iconImage?: string;
  /** Per-card colour overrides, keyed by the CSS variable each one is written to. Absent when no colour dropdown is in property mode, or when no property held a colour. */
  colorOverrides?: Partial<Record<string, string>>;
  urlValue?: string | null;
  hasValidUrl?: boolean;
  properties: Array<{ name: string; value: unknown; isDate?: boolean }>;
}
