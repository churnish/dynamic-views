import { ListValue, UrlValue, type RenderContext } from 'obsidian';

/** The address Frontmatter Markdown Links 3.1.2 puts on a URL value's `data` in place of a Markdown link to a web page, numbered per read. */
export function placeholderAddress(id: number): string {
  return `https://EXTERNAL_LINK_PREFIX.com/${id}`;
}

/** A URL value as Frontmatter Markdown Links leaves one: its `data` holds a placeholder address, and only its first drawing carries the real address and caption, later ones the placeholder (measured with 3.1.2). */
export class PlaceholderUrlValue extends UrlValue {
  private drawn = false;

  constructor(
    placeholder: string,
    private readonly realUrl: string,
    private readonly realCaption: string
  ) {
    super(placeholder);
  }

  renderTo(el: HTMLElement, ctx: RenderContext): void {
    if (this.drawn) {
      super.renderTo(el, ctx);
      return;
    }
    this.drawn = true;
    el.createEl('a', {
      cls: 'external-link',
      href: this.realUrl,
      text: this.realCaption,
    });
  }
}

/** A note's list as Bases hands it over with Frontmatter Markdown Links enabled: raw placeholder addresses, which the list's `get()` converts to placeholder URL values. */
export function placeholderList(
  links: ReadonlyArray<{ url: string; caption: string }>,
  firstId = 1
): ListValue {
  const addresses = links.map((_, index) =>
    placeholderAddress(firstId + index)
  );
  const values = links.map(
    ({ url, caption }, index) =>
      new PlaceholderUrlValue(addresses[index], url, caption)
  );
  const list = new ListValue([...addresses]);
  list.get = (index: number) => values[index];
  return list;
}
