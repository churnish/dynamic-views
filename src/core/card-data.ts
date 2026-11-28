import type { GlyphText } from '../utils/emoji-value';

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
  /** Text the image property resolved to: any plain text that is not a link or URL (`🎉 🔥`, `★ Favorite`, `Favorite`), kept whole — mutually exclusive with `imageUrl`, `imageColor`, `imageIcon` and `imageHtml`. Glyphs glued to a ZWJ are in emoji presentation. */
  imageEmoji?: string;
  /** Raw HTML of the `html()` value the image property resolved to, trimmed — mutually exclusive with `imageUrl`, `imageColor`, `imageIcon` and `imageEmoji`. Holds text once its media is dropped. */
  imageHtml?: string;
  /** Registered icon id the Icon property resolved to — mutually exclusive with `iconText`, `iconImage`, `iconSwatch` and `iconHtml`. Absent when no property is set, or when its value names no icon. */
  icon?: string;
  /** The Icon property's value when it is any plain text that is not a link or URL: the whole text (`★★★`, `🎉 🔥`, `★ Favorite`, `Favorite`) and its first glyph — mutually exclusive with `icon`, `iconImage`, `iconSwatch` and `iconHtml`. Kept whole because which draws depends on where the glyph lands: Top and Title draw the whole text, Left only the first glyph, so the renderer chooses at each draw. */
  iconText?: GlyphText;
  /** Image the Icon property named, as a URL or vault link path, resolved to a src at each draw — mutually exclusive with `icon`, `iconText`, `iconSwatch` and `iconHtml`. */
  iconImage?: string;
  /** CSS color the Icon property resolved to, drawn as a filled circle in the icon slot — mutually exclusive with `icon`, `iconText`, `iconImage` and `iconHtml`. */
  iconSwatch?: string;
  /** Raw HTML of the `html()` value the Icon property resolved to, trimmed — mutually exclusive with `icon`, `iconText`, `iconImage` and `iconSwatch`. Holds text once its media is dropped. */
  iconHtml?: string;
  /** Per-card colour overrides, keyed by the CSS variable each one is written to. Absent when no colour dropdown is in property mode, or when no property held a colour. */
  colorOverrides?: Partial<Record<string, string>>;
  urlValue?: string | null;
  hasValidUrl?: boolean;
  properties: Array<{ name: string; value: unknown; isDate?: boolean }>;
}
