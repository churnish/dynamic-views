# dynamic-views

- **Help page text needs the user's approval**: Never change the text of a page in `help/content/` until the user has approved that exact wording: propose it in chat and wait, and forbid `help/content/` edits in every subagent brief. A change that adds, renames, removes or changes a plugin or view setting still gets its help page update proposed with it, so every setting stays documented (see [help/AGENTS.md](help/AGENTS.md)).
- **Obsidian style guide for all user-facing text**: Setting names and descriptions, option labels, notices, menu items, command names, the README and Dynamic Views Help all follow Obsidian's style guide, `official/obsidian-help/en/Contributing to Obsidian/Style guide.md` in the /ob-ref tree.
- **Error surfacing**: `new Notice()` ONLY for user-initiated action failures and confirmations. Internal and background failures MUST use `console.error`/`console.warn` — NEVER surface notices for operations the user did NOT trigger.
- **`--size-*` over `px`**: Use Obsidian's `--size-*` CSS variables (e.g., `var(--size-2-2)`) instead of hardcoded pixel values whenever a matching token exists.
- **No `:has()` in card selectors**: NEVER use `:has()` on elements inside `.dynamic-views` that exist in quantity (cards, properties, covers, previews) or re-evaluate on interaction. `:has()` causes upward style invalidation — with N cards × M properties, a single class toggle triggers O(N×M) recalculation. Use render-time CSS classes instead (e.g., `.has-name`, `.has-poster`).

## Terminology

- **Plugin name**: NEVER abbreviate the plugin name to 'DV' in the codebase, stylesheet, or any user-facing text. ALWAYS use the full name 'Dynamic Views'. The 'DV' shorthand is acceptable in fleeting chat contexts ONLY.
- **Docs vs help pages**: In chat, say `docs/` and `help/`. In files, 'docs' means the developer documentation in `docs/`, and Dynamic Views Help (`help/content/`) is 'help pages' — NEVER bare 'docs'.
- **Prefix**: NEVER use the `dv-` prefix as a shorthand for Dynamic Views. ONLY use the full `dynamic-views-` prefix in ALL contexts.
- **View names**: ALWAYS capitalize plugin view names: 'Grid', 'Masonry' NOT 'grid', 'masonry'. Do NOT capitalize when referring to the layout itself rather than the view as a whole.
- **Card views**: NEVER use the term 'card view' (singular). Use 'Grid' or 'Masonry' instead. To refer to both collectively, use 'card views' (plural).
- **Image viewer**: ALWAYS write 'image viewer' ('img viewer' in chat) — NEVER bare 'viewer' or 'lightbox'. Obsidian's own is the 'native image viewer'. Identifiers and quoted native names (`viewerScope`, `.lightbox`, `--lightbox-background`) are exempt.
- **Standalone, embedded and code block bases**: A base opened from its `.base` file in a tab of its own is a 'standalone base'. One placed in a note with `![[File.base]]` is an 'embedded base' (an 'embed'), and one written into a note as a ` ```base ` code block is a 'code block base'. To cover both of the last two, say 'in a note' or name both — NEVER 'embedded' alone. NEVER call a standalone base 'full-tab' or a 'Bases tab'.
- **Avoid 'base'**: NEVER use 'base' to mean 'default' in comments, docs, file names, function/class/variable names, or any user-facing text — ambiguous with Obsidian's Bases core plugin. Use synonyms like 'standard', 'core', and 'initial' instead.
- **Slide vs scrub**: In multi-image navigation, 'scrub' means the pointer's position across the image picks the frame, and 'slide' means one animated step to the next frame. 'Slide' and 'Scrub' capitalized name the modes of the desktop-only 'Cover navigation mode' setting (`coverNavigationMode`, default Scrub). With a pointer, thumbnails and Scrub covers scrub, and Slide covers slide (arrows, wheel); a touch swipe always slides, on every surface — on mobile, covers ignore the setting and behave like thumbnails. 'Swipe' is the touch gesture; NEVER pair it as 'swipe/slide'. Naming both behaviors: user-facing copy says 'flip' ('slide' or 'scrub' for one); code, comments, docs, tests and chat NEVER say 'flip', only 'scrubbing', 'sliding', or 'scrubbing/sliding' for both. Motion descriptions elsewhere (full screen bar slide, slide-in animations) are unaffected.
- **Text preview**: When referring to the Markdown-stripped text shown on cards, ALWAYS use 'text preview' NOT 'preview'. Use 'previews' (plural) ONLY when referring to both text preview and thumbnail image format collectively.
- **Properties**: In user-facing text, use 'properties' (NOT 'frontmatter', 'front-matter', or 'YAML') when referring to YAML metadata at the top of Markdown files. 'Frontmatter' and 'YAML' are acceptable in code, comments, docs, and tests.
- **Markdown**: 'Markdown' is a proper noun and MUST be capitalized.
- **Pane vs viewport**: Use 'pane' when referring to the scroll container's visible dimensions (`scrollEl.clientHeight`/`clientWidth`). Reserve 'viewport' for the full app window (`window.innerHeight`/`innerWidth`).
- **WebKit over iOS/iPadOS**: In comments, identifiers, docs, and chat, use 'WebKit' when code targets both iOS and iPadOS (both use WKWebView). Use 'iOS' or 'iPadOS' ONLY when targeting one platform specifically. `Platform.isIosApp` and other external Obsidian API names are exemptions. NEVER use 'WebKit' in user-facing text (README, Dynamic Views Help, settings, notices) — use 'iOS' and 'iPadOS' instead.

## Popout window safety

See [docs/patterns/popout-window-safety.md](docs/patterns/popout-window-safety.md) for the full rules (prohibited bare globals, `getOwnerWindow(el)` / `el.ownerDocument` derivation, `getAllDocuments()` for work spanning every window, safe exceptions). See `odkb/electron-popout-quirks.md` for the underlying Electron quirks.

## Navigation

| Doc | Read before |
|---|---|
| **@docs/overview.md** | First time working on this codebase, or need a high-level understanding of the plugin architecture and systems. |
| **@docs/principles.md** | Making trade-off decisions — what the plugin prioritizes and why. |
| **[docs/README.md](docs/README.md)** | Starting work on any system: it lists every arch, pattern and dev doc with its read-before trigger, and none of them loads on its own. ALWAYS update it when adding, removing, or renaming a doc. |
| **[project-structure.md](docs/project-structure.md)** | Finding the file that owns a module, style or test, before searching the tree for it. ALWAYS update it when adding, removing, or renaming a source, test, or doc file. |
| **[view-navigation.md](docs/patterns/view-navigation.md)** | Probing, querying, or targeting Dynamic Views elements via CDP, WebKit Inspector, or DOM queries — correct selectors, DOM hierarchy, and platform-specific probing patterns. |
| **[view-configuration.md](docs/patterns/view-configuration.md)** | Configuring per-view settings for Bases — setting keys, defaults, ranges, templates, and workflows. |
| **@docs/obsidian-guidelines/additional.md** | Working on plugin code, submissions, or review compliance. |

