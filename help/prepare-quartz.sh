#!/usr/bin/env bash
# Prepares a Quartz checkout to build Dynamic Views Help; help.yml runs it in CI, and it is run by hand before a local preview.
# Usage: bash help/prepare-quartz.sh <path to Quartz checkout, after npm ci>
set -euo pipefail

quartz_dir="$1"
help_dir="$(cd "$(dirname "$0")" && pwd)"
plugins_dir="$quartz_dir/node_modules/@quartz-community"

# Quartz reads custom styles only from its own quartz/styles/custom.scss; plain CSS is valid SCSS.
cp "$help_dir/custom.css" "$quartz_dir/quartz/styles/custom.scss"

# Interface text uses Obsidian Help's wording. The plugins hardcode these strings per locale with no option to change them, so they are rewritten in the installed plugin code.
# Fails the build when a string is missing, so a Quartz upgrade that moves or rewords one is caught here instead of silently reverting the text.
replace_string() {
  local file="$1" key="$2" from="$3" to="$4"
  if grep -qF "$key: \"$from\"" "$file"; then
    # perl rather than sed: in-place editing without a backup file works the same on macOS and Linux.
    FROM="$key: \"$from\"" TO="$key: \"$to\"" perl -pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$file"
  elif ! grep -qF "$key: \"$to\"" "$file"; then
    echo "prepare-quartz: '$key: \"$from\"' not found in $file; update this script for the new Quartz version." >&2
    exit 1
  fi
}

# Same, for an exact one-line text that is not a `key: "value"` pair, such as a string the plugin's own browser script writes. Checks for the replacement first, so a replacement that keeps the original text inside it (an insertion) is not applied twice.
replace_text() {
  local file="$1" from="$2" to="$3"
  if grep -qF "$to" "$file"; then
    return
  elif grep -qF "$from" "$file"; then
    FROM="$from" TO="$to" perl -pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$file"
  else
    echo "prepare-quartz: '$from' not found in $file; update this script for the new Quartz version." >&2
    exit 1
  fi
}

# The 404 page's title, which only its browser tab shows ("Not found - Dynamic Views Help"), in sentence case like Help's "Not found" message. Quartz's own locale strings, not a plugin's: Quartz compiles its source at each build, so the rewrite takes effect.
replace_string "$quartz_dir"/quartz/i18n/locales/en-US.ts title "Not Found" "Not found"
for file in "$plugins_dir"/backlinks/dist/index.js "$plugins_dir"/backlinks/dist/components/index.js; do
  replace_string "$file" title "Backlinks" "Links to this page"
done
for file in "$plugins_dir"/table-of-contents/dist/index.js "$plugins_dir"/table-of-contents/dist/components/index.js; do
  replace_string "$file" title "Table of Contents" "On this page"
done
# The site name's last word ("Help") goes in its own span, so custom.css can set it lighter than the rest, as Obsidian Help's logo sets "Help" lighter than "Obsidian". The site name stays one config value, which the RSS feed and web app manifest also read. The whole name is wrapped once more so the link, a flex row with the icon, keeps the space before the last word instead of treating each part as its own flex item.
for file in "$plugins_dir"/page-title/dist/index.js "$plugins_dir"/page-title/dist/components/index.js; do
  replace_text "$file" 'jsx("a", { href: baseDir, children: title })' 'jsx("a", { href: baseDir, children: jsx("span", { children: [title.slice(0, title.lastIndexOf(" ") + 1), jsx("span", { class: "page-title-last-word", children: title.slice(title.lastIndexOf(" ") + 1) })] }) })'
done
# The browser tab's icon is the site name's Lucide database-zap icon (help/icon.svg; notices in content/Attachments/icons/LICENSE.txt) in the name's own color, #222222 or #dadada as the browser's light or dark theme asks, the SVG's own media query switching it. Quartz links only static/icon.png, so the page head also links the SVG, which browsers that take SVG tab icons (Firefox, Chromium) prefer; Safari and Quartz's favicon.ico, which its favicon plugin resizes from the PNG, keep the PNG, drawn from the same SVG at Quartz's 200px with Quartz's own sharp, which renders the light color. Head.tsx is Quartz source, compiled at each build, so the rewrite takes effect.
cp "$help_dir/icon.svg" "$quartz_dir/quartz/static/icon.svg"
(cd "$quartz_dir" && node -e 'require("sharp")(process.argv[1], { density: 600 }).resize(200, 200).png().toFile(process.argv[2]).catch((error) => { console.error(error); process.exit(1) })' "$help_dir/icon.svg" quartz/static/icon.png)
replace_text "$quartz_dir"/quartz/components/Head.tsx '<link rel="icon" href={iconPath} />' '<link rel="icon" href={iconPath} /><link rel="icon" href={joinSegments(baseDir, "static/icon.svg")} type="image/svg+xml" />'
# Kept while hover previews are off (enablePopovers in quartz.config.yaml); do not delete. A hover preview hides the page title only for a link to the whole page; a link to a heading keeps it. Quartz reuses one preview per page for every link to it, so each showing marks whether its link has a heading, which custom.css reads. popover.inline.ts is Quartz source, compiled at each build.
replace_text "$quartz_dir"/quartz/components/scripts/popover.inline.ts 'popoverElement.classList.add("active-popover")' 'popoverElement.classList.add("active-popover"); popoverElement.classList.toggle("help-popover-heading", hash !== "")'
# A page's shown title can differ from its name: a `heading` property replaces the title above the text, as Help's home page shows "Obsidian Help" while its tab and sidebar entry say "Home". The name still titles the tab, the sidebar and links.
for file in "$plugins_dir"/article-title/dist/index.js "$plugins_dir"/article-title/dist/components/index.js; do
  replace_text "$file" 'const title = fileData.frontmatter?.title;' 'const title = fileData.frontmatter?.heading ?? fileData.frontmatter?.title;'
done
# The footer credit reads "Created with Quartz", as Help's badge reads "Powered by Obsidian Publish": the footer plugin offers no option to drop the Quartz version it appends to the link or the copyright sign and build year it adds after it, which name no owner, and Quartz's MIT license asks for no visible credit at all. Like Help's badge, the whole credit is one link, "Created with" moved inside it. Each part is on its own line of the build, so each is rewritten alone.
for file in "$plugins_dir"/footer/dist/index.js "$plugins_dir"/footer/dist/components/index.js; do
  replace_text "$file" 'version ? ` v${version}` : ""' '/* no version */ ""'
  replace_text "$file" '" \xA9",' '/* no copyright sign */ "",'
  replace_text "$file" 'const year = (/* @__PURE__ */ new Date()).getFullYear();' 'const year = /* no year */ "";'
  replace_text "$file" 'i18n(cfg?.locale ?? "en-US").components.footer.createdWith,' '/* "Created with" moves into the link */ "",'
  replace_text "$file" '"Quartz",' 'i18n(cfg?.locale ?? "en-US").components.footer.createdWith + " Quartz",'
done
# Code blocks: CSS selectors (`.card-title`, `#id`, `div`) take Help's selector color. The highlighter classifies a token by its innermost scope, and it merges a class selector's dot into the name, so `.card-title` came out as punctuation; selector scopes are listed first under their own "selector" type, which custom.css colors.
replace_text "$plugins_dir"/syntax-highlighting/dist/index.js '["invalid.broken", "error"],' '["punctuation.definition.entity.css", "selector"], ["entity.other.attribute-name.class.css", "selector"], ["entity.other.attribute-name.id.css", "selector"], ["entity.name.tag.css", "selector"], ["invalid.broken", "error"],'
# Formula blocks (```js): parentheses take Help's punctuation color, as commas do, while the names beside them keep the text color. The highlighter merges neighboring pieces the GitHub themes color alike, so `(` and `status` arrive as one token that only one type can color; tokens holding a parenthesis (JavaScript's meta.brace.round scope, so other languages keep their tokens) are split back into runs of pieces of the same type, whitespace staying with the run before it, and parentheses are typed as punctuation.
replace_text "$plugins_dir"/syntax-highlighting/dist/index.js '["punctuation.section", "punctuation"],' '["meta.brace.round", "punctuation"], ["punctuation.section", "punctuation"],'
replace_text "$plugins_dir"/syntax-highlighting/dist/index.js 'name: "token-classifier",' 'name: "token-classifier", tokens(lines) { return lines.map((line) => line.flatMap((token2) => { const parts = token2.explanation; if (!parts || parts.length < 2 || !parts.some((part) => part.scopes.some((scope) => scope.scopeName.startsWith("meta.brace.round")))) return [token2]; const joined = parts.map((part) => part.content).join(""); const lead = token2.content.length - joined.length; if (lead < 0 || token2.content.slice(lead) !== joined) return [token2]; const runs = []; for (const part of parts) { const type = classifyScopes(part.scopes.map((scope) => scope.scopeName)); const last = runs.at(-1); if (last && (last.type === type || !part.content.trim())) last.parts.push(part); else runs.push({ type, parts: [part] }); } let offset = token2.offset; return runs.map((run, index) => { const content = (index === 0 ? token2.content.slice(0, lead) : "") + run.parts.map((part) => part.content).join(""); const piece = { ...token2, content, offset, explanation: run.parts }; offset += content.length; return piece; }); })); },'
# A code block's copy button shows its check for 1s after a copy, as Help's does, where Quartz shows it for 2s
replace_text "$plugins_dir"/syntax-highlighting/dist/index.js 'setTimeout(()=>{e.innerHTML=i,e.style.borderColor=""},2e3)' 'setTimeout(()=>{e.innerHTML=i,e.style.borderColor=""},1e3)'
# The local and global graphs drawn as Obsidian Help draws its own, by the graph-look plugin (help/plugins/graph-look), which defines window.helpGraphLook. Quartz's renderer exposes no hook, so its minified browser script is hooked here: each graph it draws offers itself to helpGraphLook.attach, and when that takes it, every frame Quartz renders is drawn by graph-look instead. Quartz styles nodes, lines and labels (hover, zoom) only inside that frame function, so nothing of its own styling is left to stand down.
for file in "$plugins_dir"/graph/dist/index.js "$plugins_dir"/graph/dist/components/index.js; do
  # Help's enlarged graph answers no keys: Quartz's Escape (close) and Ctrl/Cmd+G (toggle) are dropped
  replace_text "$file" 'if(C.key==="Escape"){Fe()&&N();return}C.key==="g"&&(C.ctrlKey||C.metaKey)&&!C.shiftKey&&(C.preventDefault(),Qe())' '/* no graph keys, as on Help */'
  # Zoom limits as Help's, measured on both its graphs: from 1/64 of the starting zoom out to 16 times in (Help's scale runs from 1/128 to 8 and starts at 1/2), where Quartz allows 1/4 to 4
  replace_text "$file" 'scaleExtent([.25,4])' 'scaleExtent([1/64,16])'
  # The canvas fills the box's content area instead of its border box, so the global graph's box can carry Help's 1px border and 4px inset (help/custom.css) with the canvas inside them; the local graph's box has neither, so its size is unchanged.
  replace_text "$file" 'var M=d.offsetWidth,O=Math.max(d.offsetHeight,250)' 'var hgs=getComputedStyle(d),M=d.clientWidth-parseFloat(hgs.paddingLeft)-parseFloat(hgs.paddingRight),O=Math.max(d.clientHeight-parseFloat(hgs.paddingTop)-parseFloat(hgs.paddingBottom),250)'
  # The handoff. Quartz renders a frame only when something changes (a layout tick, hover, drag or zoom), so graph-look gets frame (Quartz's own request for one) to ask for more while its eased fades run, and returns whether it still needs one. Quartz creates labels only for pages on screen, inside the frame graph-look replaces, so label (Quartz's own label maker) is passed too.
  replace_text "$file" 'return oe.on("tick",Ee),oe.restart(),Ee(),Du}' 'var hgl=window.helpGraphLook?window.helpGraphLook.attach({container:d,nodes:_e,links:ne,layer:J,label:st,current:C,width:M,height:O,simulation:oe,frame:Ee,state:function(){return{hover:Q,active:pe,zoom:B.k}}}):null;return oe.on("tick",Ee),oe.restart(),Ee(),Du}'
  replace_text "$file" 'function ct(D){if(Ne=!1,!Ie){s.Ticker.system.update(D);' 'function ct(D){if(Ne=!1,!Ie){s.Ticker.system.update(D);if(hgl){hgl()&&Ee();I.render();return}'
  # A theme change recolors the drawn graphs through helpGraphLook.retint, keeping their layout, zoom and pan as Help does, where Quartz redraws them from scratch with new random positions. The full redraw stays available under help-graph-redraw, which the graph-redraw plugin sends when a graph's box changes width.
  replace_text "$file" 'document.addEventListener("themechange",Mu)' 'document.addEventListener("themechange",function(){window.helpGraphLook?window.helpGraphLook.retint():Mu()}),document.addEventListener("help-graph-redraw",Mu)'
  # Help's local graph carries an "Expand" button beside its global graph button, opening the page's local graph enlarged in the same box as the global graph. Quartz has no such button, so one is added after the global graph button (help/custom.css places and draws both), and the global graph's box is reused: Expand opens it with hgx set, which marks its container help-graph-local, so Quartz draws it from the local graph's options (depth, forces, scale) and the graph-look plugin draws it as a local graph. Closing it clears the mark, so the global graph button still opens the global graph. A theme-change or resize redraw while it is open keeps the mark. A click on Expand is kept from reaching the close-on-click-outside handler, which would close the box as soon as it opened.
  replace_text "$file" '        ) })' '        ) }), /* @__PURE__ */ jsx("button", { class: "help-graph-expand", "aria-label": "Expand" })'
  replace_text "$file" 'var A=Ru(JSON.parse(d.dataset.cfg||"{}"))' 'var A=Ru(JSON.parse((d.classList.contains("help-graph-local")?d.closest(".graph").querySelector(".graph-container"):d).dataset.cfg||"{}"))'
  replace_text "$file" 'var P=[],q=[],H=null,X=null,w=null;function N(){R();' 'var P=[],q=[],H=null,X=null,w=null,hgx=!1,hgxB=[],hgxL=null;function N(){hgx=!1;R();'
  replace_text "$file" 'W&&(function(A){b(A,d,void 0)' 'W&&(function(A){A.classList.toggle("help-graph-local",hgx);b(A,d,void 0)'
  replace_text "$file" 'w=function(){Qe()};for(var p=0;p<q.length;p++)q[p].addEventListener("click",w);' 'w=function(){Qe()};for(var p=0;p<q.length;p++)q[p].addEventListener("click",w);if(hgxL)for(var p=0;p<hgxB.length;p++)hgxB[p].removeEventListener("click",hgxL);hgxB=Array.from(document.querySelectorAll(".help-graph-expand")),hgxL=function(){hgx=!0,je()};for(var p=0;p<hgxB.length;p++)hgxB[p].addEventListener("click",hgxL);'
  replace_text "$file" 'A=C.target.closest(".global-graph-icon")' 'A=C.target.closest(".global-graph-icon, .help-graph-expand")'
done
# The search box's label and the placeholder of the search field it opens
for file in "$plugins_dir"/search/dist/index.js "$plugins_dir"/search/dist/components/index.js; do
  replace_string "$file" title "Search" "Search page or heading..."
  replace_string "$file" searchBarPlaceholder "Search for something..." "Search page or heading..."
  # The empty-results message; its "Try another search term?" hint is hidden in custom.css
  replace_string "$file" noResults "No results." "No results found."
  replace_text "$file" 'textContent="No results."' 'textContent="No results found."'
  # Up to 30 results, as Help lists, where Quartz stops at 8
  replace_text "$file" 'var Zt="basic",We="",yu=8,' 'var Zt="basic",We="",yu=30,'
  # Opening a result opens the page at its top, as Help does: Quartz hands the search term to the next page through sessionStorage, which then highlights the first match and scrolls to it
  replace_text "$file" 'A.trim()&&sessionStorage.setItem("search-term",A.trim())' 'void A'
done
# Layout widths as Obsidian Help's: the phone layout at 750px and below, the left column alone at 751–1000px, and the right column from 1001px, where Quartz switches at 800px and 1200px. Quartz's stylesheet builds its three queries in variables.scss, rewritten here as ranges that meet without overlapping (Quartz's tablet query also matched both of its boundary widths); the breakpoint values themselves stay, since its page width cap (desktop plus 300px) reads them. The plugins ship their styles already compiled, with Quartz's widths written in, so their queries are rewritten too. help/custom.css and the explorer-menu-width plugin use the same widths.
variables="$quartz_dir/quartz/styles/variables.scss"
replace_text "$variables" '$mobile: "(max-width: #{map.get($breakpoints, mobile)})";' '$mobile: "(width <= 750px)";'
replace_text "$variables" '$tablet: "(min-width: #{map.get($breakpoints, mobile)}) and (max-width: #{map.get($breakpoints, desktop)})";' '$tablet: "(750px < width <= 1000px)";'
replace_text "$variables" '$desktop: "(min-width: #{map.get($breakpoints, desktop)})";' '$desktop: "(width > 1000px)";'
for plugin in explorer graph search canvas-page; do
  for file in "$plugins_dir/$plugin"/dist/index.js "$plugins_dir/$plugin"/dist/components/index.js; do
    replace_text "$file" '(max-width: 800px)' '(width <= 750px)'
  done
done
for file in "$plugins_dir"/search/dist/index.js "$plugins_dir"/search/dist/components/index.js; do
  replace_text "$file" '(min-width: 1200px)' '(width > 1000px)'
done
