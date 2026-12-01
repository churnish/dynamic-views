#!/usr/bin/env bash
# Applies Dynamic Views Help's files and changes to an untouched Quartz checkout: styles, tab icon and the rewrites of Quartz's sources and installed plugins. prepare-quartz.sh runs it after restoring the checkout.
# Usage: bash help/patch-quartz.sh <path to an untouched Quartz checkout, after npm ci>
set -euo pipefail

quartz_dir="$1"
help_dir="$(cd "$(dirname "$0")" && pwd)"
plugins_dir="$quartz_dir/node_modules/@quartz-community"

# Obsidian Help's layout widths: the phone layout up to phone_max_width, the left column alone up to tablet_max_width, both columns above it. help/custom.css and the explorer-menu-width plugin use the same widths.
phone_max_width=750px
tablet_max_width=1000px

# Quartz reads custom styles only from its own quartz/styles/custom.scss; plain CSS is valid SCSS.
cp "$help_dir/custom.css" "$quartz_dir/quartz/styles/custom.scss"

# The browser tab's icon is the site name's Lucide database-zap icon (help/icon.svg; notices in content/Attachments/icons/LICENSE.txt) in the name's own color, #222222 or #dadada as the browser's light or dark theme asks, the SVG's own media query switching it. Quartz links only static/icon.png, so the page head also links the SVG, which browsers that take SVG tab icons (Firefox, Chromium) prefer; Safari and Quartz's favicon.ico, which its favicon plugin resizes from the PNG, keep the PNG, drawn from the same SVG at Quartz's 200px with Quartz's own sharp, which renders the light color. Head.tsx is Quartz source, compiled at each build, so the rewrite takes effect.
cp "$help_dir/icon.svg" "$quartz_dir/quartz/static/icon.svg"
(cd "$quartz_dir" && node -e 'require("sharp")(process.argv[1], { density: 600 }).resize(200, 200).png().toFile(process.argv[2]).catch((error) => { console.error(error); process.exit(1) })' "$help_dir/icon.svg" quartz/static/icon.png)

# Occurrences of the exact text $2, which may span lines, in file $1
count_text() {
  TEXT="$2" perl -0777 -ne '$n = () = /\Q$ENV{TEXT}\E/g; print $n' "$1"
}

# Replaces the exact text $2, which may span lines, with $3 in file $1, rewriting installed plugin code and Quartz's own sources. Fails the build when the text is missing, or found more than once unless $4 is "every", so a Quartz upgrade that moves, rewords or repeats it is caught here instead of silently reverting the change. Every replacement names "Dynamic Views Help" in a comment, so one already applied is recognized as ours and never as ordinary code.
replace_text() {
  local file="$1" from="$2" to="$3" occurrences="${4:-once}" found
  case "$to" in
    *"Dynamic Views Help"*) ;;
    *)
      echo "patch-quartz: the replacement for '$from' doesn't name Dynamic Views Help." >&2
      exit 1
      ;;
  esac
  if [ ! -f "$file" ]; then
    echo "patch-quartz: $file not found; update this script for the new Quartz version." >&2
    exit 1
  fi
  [ "$(count_text "$file" "$to")" -gt 0 ] && return
  found="$(count_text "$file" "$from")"
  if [ "$found" -eq 0 ] || { [ "$found" -gt 1 ] && [ "$occurrences" != every ]; }; then
    echo "patch-quartz: '$from' found $found times in $file; update this script for the new Quartz version." >&2
    exit 1
  fi
  # perl rather than sed: in-place editing without a backup file works the same on macOS and Linux.
  FROM="$from" TO="$to" perl -0777 -pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$file"
}

# Interface text uses Obsidian Help's wording. The plugins hardcode these strings per locale with no option to change them, so the `key: "value"` pair is rewritten.
replace_string() {
  local file="$1" key="$2" from="$3" to="$4"
  replace_text "$file" "$key: \"$from\"" "$key: \"$to\" /* Dynamic Views Help: Help's wording */" "${5:-once}"
}

# The 404 page's title, which only its browser tab shows ("Not found - Dynamic Views Help"), in sentence case like Help's "Not found" message. Quartz's own locale strings, not a plugin's: Quartz compiles its source at each build, so the rewrite takes effect.
replace_string "$quartz_dir"/quartz/i18n/locales/en-US.ts title "Not Found" "Not found"
for file in "$plugins_dir"/backlinks/dist/index.js "$plugins_dir"/backlinks/dist/components/index.js; do
  replace_string "$file" title "Backlinks" "Links to this page" every
done
for file in "$plugins_dir"/table-of-contents/dist/index.js "$plugins_dir"/table-of-contents/dist/components/index.js; do
  replace_string "$file" title "Table of Contents" "On this page" every
done
# The site name's last word ("Help") goes in its own span, so custom.css can set it lighter than the rest, as Obsidian Help's logo sets "Help" lighter than "Obsidian". The site name stays one config value, which the RSS feed and web app manifest also read. The whole name is wrapped once more so the link, a flex row with the icon, keeps the space before the last word instead of treating each part as its own flex item.
for file in "$plugins_dir"/page-title/dist/index.js "$plugins_dir"/page-title/dist/components/index.js; do
  replace_text "$file" 'jsx("a", { href: baseDir, children: title })' 'jsx("a", { href: baseDir, children: /* Dynamic Views Help: last word in its own span */ jsx("span", { children: [title.slice(0, title.lastIndexOf(" ") + 1), jsx("span", { class: "page-title-last-word", children: title.slice(title.lastIndexOf(" ") + 1) })] }) })'
done
# The page head links the SVG tab icon beside Quartz's PNG (see the tab icon above).
replace_text "$quartz_dir"/quartz/components/Head.tsx '<link rel="icon" href={iconPath} />' '<link rel="icon" href={iconPath} />{/* Dynamic Views Help: SVG tab icon */}<link rel="icon" href={joinSegments(baseDir, "static/icon.svg")} type="image/svg+xml" />'
# Kept while hover previews are off (enablePopovers in quartz.config.yaml); do not delete. A hover preview hides the page title only for a link to the whole page; a link to a heading keeps it. Quartz reuses one preview per page for every link to it, so each showing marks whether its link has a heading, which custom.css reads. popover.inline.ts is Quartz source, compiled at each build.
replace_text "$quartz_dir"/quartz/components/scripts/popover.inline.ts 'popoverElement.classList.add("active-popover")' 'popoverElement.classList.add("active-popover"); /* Dynamic Views Help: marks a preview opened from a heading link */ popoverElement.classList.toggle("help-popover-heading", hash !== "")'
# A page's shown title can differ from its name: a `heading` property replaces the title above the text, as Help's home page shows "Obsidian Help" while its tab and sidebar entry say "Home". The name still titles the tab, the sidebar and links.
for file in "$plugins_dir"/article-title/dist/index.js "$plugins_dir"/article-title/dist/components/index.js; do
  replace_text "$file" 'const title = fileData.frontmatter?.title;' 'const title = fileData.frontmatter?.heading ?? fileData.frontmatter?.title; /* Dynamic Views Help: the heading property */'
done
# The footer credit reads "Powered by Quartz", in the wording of Help's badge, "Powered by Obsidian Publish": the footer plugin offers no option to drop the Quartz version it appends to the link or the copyright sign and build year it adds after it, which name no owner, and Quartz's MIT license asks for no visible credit at all. Like Help's badge, the whole credit is one link, "Created with" moved inside it. Each part is on its own line of the build, so each is rewritten alone.
for file in "$plugins_dir"/footer/dist/index.js "$plugins_dir"/footer/dist/components/index.js; do
  replace_text "$file" 'version ? ` v${version}` : ""' '/* Dynamic Views Help: no version */ ""'
  replace_text "$file" '" \xA9",' '/* Dynamic Views Help: no copyright sign */ "",'
  replace_text "$file" 'const year = (/* @__PURE__ */ new Date()).getFullYear();' 'const year = /* Dynamic Views Help: no year */ "";'
  replace_text "$file" 'i18n(cfg?.locale ?? "en-US").components.footer.createdWith,' '/* Dynamic Views Help: "Created with" moves into the link */ "",'
  replace_text "$file" '"Quartz",' '/* Dynamic Views Help: the whole credit is the link */ i18n(cfg?.locale ?? "en-US").components.footer.createdWith + " Quartz",'
  replace_string "$file" createdWith "Created with" "Powered by" every
done
# Back, Forward and a reload open a page at the heading its address names, or at the top, as Obsidian Help does, whose text scrolls in a box of its own that no browser restores; Quartz's router would return each page to where it was left. Its restore step keeps only its heading-or-top branch, never reading a saved position, and since none is read, none is saved: saveScroll() and the window scroll listener return at once, so scrolling runs no timer and writes no history entry. spa.inline.ts is Quartz source, compiled at each build.
spa="$quartz_dir"/quartz/components/scripts/spa.inline.ts
replace_text "$spa" '  const y = savedScroll()' '  const y: number | undefined = undefined /* Dynamic Views Help: never restore a saved position */'
replace_text "$spa" 'function saveScroll() {' 'function saveScroll() {
  return /* Dynamic Views Help: positions are never restored, so none is saved */'
replace_text "$spa" '      () => {
        if (isNavigating) return
        clearTimeout(saveTimer)' '      () => {
        return /* Dynamic Views Help: positions are never restored, so scrolling saves none */
        if (isNavigating) return
        clearTimeout(saveTimer)'
# The local and global graphs drawn as Obsidian Help draws its own, by the graph-look plugin (help/plugins/graph-look), which defines window.helpGraphLook. Quartz's renderer exposes no hook, so its bundled browser script is hooked here, each hook only handing graph-look one of Quartz's internals: each graph it draws offers itself to helpGraphLook.attach, and when that takes it, every frame Quartz renders is drawn by graph-look instead. Quartz styles nodes, lines and labels (hover, zoom) only inside that frame function, so nothing of its own styling is left to stand down. Every name added to Quartz's scope starts with help, clear of its one- and two-letter names.
for file in "$plugins_dir"/graph/dist/index.js "$plugins_dir"/graph/dist/components/index.js; do
  # Help's enlarged graph answers no keys: Quartz's Escape (close) and Ctrl/Cmd+G (toggle) are dropped
  replace_text "$file" 'if(C.key==="Escape"){Fe()&&N();return}C.key==="g"&&(C.ctrlKey||C.metaKey)&&!C.shiftKey&&(C.preventDefault(),Qe())' '/* Dynamic Views Help: no graph keys, as on Help */'
  # Zoom limits as Help's, measured on both its graphs: from 1/64 of the starting zoom out to 16 times in (Help's scale runs from 1/128 to 8 and starts at 1/2), where Quartz allows 1/4 to 4
  replace_text "$file" 'scaleExtent([.25,4])' 'scaleExtent([1/64,16]/* Dynamic Views Help: zoom limits as on Help */)'
  # The canvas's size when Quartz draws a graph comes from graph-look's canvasSize: the box's content area instead of its border box, so the global graph's box can carry Help's 1px border and 4px inset (help/custom.css) with the canvas inside them.
  replace_text "$file" 'var M=d.offsetWidth,O=Math.max(d.offsetHeight,250)' 'var helpCanvasSize=window.helpGraphLook?window.helpGraphLook.canvasSize(d):{width:d.offsetWidth,height:Math.max(d.offsetHeight,250)}/* Dynamic Views Help: the canvas fills the box content area */,M=helpCanvasSize.width,O=helpCanvasSize.height'
  # The handoff. Quartz renders a frame only when something changes (a layout tick, hover, drag or zoom), so graph-look gets frame (Quartz's own request for one) to ask for more while its eased fades run; its drawFrame returns whether it still needs one. Quartz creates labels only for pages on screen, inside the frame graph-look replaces, so label (Quartz's own label maker) is passed too. resizeCanvas(width, height) resizes the canvas and the zoom's bounds, keeping the layout, and draws the graph again at once, before the browser paints: resizing a canvas throws away what it shows, and one drawn only on the next frame showed empty for a frame in Firefox. graph-look decides when and to what size (see its fitCanvas).
  replace_text "$file" 'return oe.on("tick",Ee),oe.restart(),Ee(),Du}' 'var helpGraph=window.helpGraphLook?window.helpGraphLook.attach({container:d,nodes:_e,links:ne,layer:J,label:st,current:C,simulation:oe,frame:Ee,state:function(){return{hover:Q,active:pe,zoom:B.k,width:M,height:O}},resizeCanvas:function(width,height){if(Ie)return;M=width,O=height,I.renderer.resize(M,O),Ct&&Ct.extent([[0,0],[M,O]]),helpGraph&&helpGraph.drawFrame(),I.render(),Ee()}}):null;/* Dynamic Views Help: graph-look takes the graph */return oe.on("tick",Ee),oe.restart(),Ee(),Du}'
  replace_text "$file" 'function ct(D){if(Ne=!1,!Ie){s.Ticker.system.update(D);' 'function ct(D){if(Ne=!1,!Ie){s.Ticker.system.update(D);if(helpGraph){helpGraph.drawFrame()&&Ee();I.render();return}/* Dynamic Views Help: graph-look draws the frame */'
  # A press picks the page whose dot it lands on, within graph-look's hitRadius, the dot as drawn plus a few px. Quartz's own radius, its node size plus 5 graph units, grows with the zoom while graph-look's dots grow with its square root, so zoomed in to 16x a press 60px from a dot opened its page instead of panning.
  replace_text "$file" 'ae=Oe(j)+5;' 'ae=helpGraph?helpGraph.hitRadius(j.id):Oe(j)+5/* Dynamic Views Help: pick only the dot as drawn */;'
  # A theme change recolors the drawn graphs through helpGraphLook.retint, keeping their layout, zoom and pan as Help does, where Quartz redraws them from scratch with new random positions.
  replace_text "$file" 'document.addEventListener("themechange",Mu)' 'document.addEventListener("themechange",function(){window.helpGraphLook?window.helpGraphLook.retint():Mu()})/* Dynamic Views Help: recolor in place */'
  # Help's local graph carries an "Expand" button beside its global graph button, opening the page's local graph enlarged in the same box as the global graph. Quartz has no such button, so one is added after the global graph button, anchored on the end of that button's own markup (help/custom.css places and draws both), and the global graph's box is reused: Expand opens it with helpExpandOpen set, which marks its container help-graph-local, so Quartz draws it from the local graph's options (depth, forces, scale) and the graph-look plugin draws it as a local graph. Closing it clears the mark, so the global graph button still opens the global graph. A theme-change or resize redraw while it is open keeps the mark. A click on Expand is kept from reaching the close-on-click-outside handler, which would close the box as soon as it opened.
  replace_text "$file" 'S51.206,10,49,10z"
              }
            )
          }
        ) })' 'S51.206,10,49,10z"
              }
            )
          }
        ) }), /* Dynamic Views Help: the Expand button */ /* @__PURE__ */ jsx("button", { class: "help-graph-expand", "aria-label": "Expand" })'
  replace_text "$file" 'var A=Ru(JSON.parse(d.dataset.cfg||"{}"))' 'var A=Ru(JSON.parse((d.classList.contains("help-graph-local")?d.closest(".graph").querySelector(".graph-container"):d).dataset.cfg||"{}"))/* Dynamic Views Help: the local graph options for Expand */'
  replace_text "$file" 'var P=[],q=[],H=null,X=null,w=null;function N(){R();' 'var P=[],q=[],H=null,X=null,w=null,helpExpandOpen=!1,helpExpandButtons=[],helpExpandClick=null;function N(){helpExpandOpen=!1;/* Dynamic Views Help: closing ends Expand */R();'
  replace_text "$file" 'W&&(function(A){b(A,d,void 0)' 'W&&(function(A){A.classList.toggle("help-graph-local",helpExpandOpen);/* Dynamic Views Help: marks the box for Expand */b(A,d,void 0)'
  replace_text "$file" 'w=function(){Qe()};for(var p=0;p<q.length;p++)q[p].addEventListener("click",w);' 'w=function(){Qe()};for(var p=0;p<q.length;p++)q[p].addEventListener("click",w);/* Dynamic Views Help: Expand opens the box */if(helpExpandClick)for(var p=0;p<helpExpandButtons.length;p++)helpExpandButtons[p].removeEventListener("click",helpExpandClick);helpExpandButtons=Array.from(document.querySelectorAll(".help-graph-expand")),helpExpandClick=function(){helpExpandOpen=!0,je()};for(var p=0;p<helpExpandButtons.length;p++)helpExpandButtons[p].addEventListener("click",helpExpandClick);'
  replace_text "$file" 'A=C.target.closest(".global-graph-icon")' 'A=C.target.closest(".global-graph-icon, .help-graph-expand")/* Dynamic Views Help: Expand is no click outside */'
done
# The search box's label and the placeholder of the search field it opens
for file in "$plugins_dir"/search/dist/index.js "$plugins_dir"/search/dist/components/index.js; do
  replace_string "$file" title "Search" "Search page or heading..." every
  replace_string "$file" searchBarPlaceholder "Search for something..." "Search page or heading..."
  # The empty-results message; its "Try another search term?" hint is hidden in custom.css
  replace_string "$file" noResults "No results." "No results found." every
  replace_text "$file" 'textContent="No results."' 'textContent="No results found."/* Dynamic Views Help: Help wording */'
  # Up to 30 results, as Help lists, where Quartz stops at 8
  replace_text "$file" 'var Zt="basic",We="",yu=8,' 'var Zt="basic",We="",yu=30/* Dynamic Views Help: up to 30 results */,'
  # Opening a result opens the page at its top, as Help does: Quartz hands the search term to the next page through sessionStorage, which then highlights the first match and scrolls to it
  replace_text "$file" 'A.trim()&&sessionStorage.setItem("search-term",A.trim())' 'void A/* Dynamic Views Help: no search term for the next page */'
  # No Ctrl/Cmd+K to open search, nor Ctrl/Cmd+Shift+K for tag search: Help binds neither, and the browser keeps those keys (Firefox's web search, for one)
  replace_text "$file" 'document.addEventListener("keydown",nn),be(()=>document.removeEventListener("keydown",nn));' 'void nn/* Dynamic Views Help: no search shortcut */;'
done
# Layout widths as Obsidian Help's (phone_max_width and tablet_max_width above), where Quartz switches at 800px and 1200px. Quartz's stylesheet builds its three queries in variables.scss, rewritten here as ranges that meet without overlapping (Quartz's tablet query also matched both of its boundary widths); the breakpoint values themselves stay, since its page width cap (desktop plus 300px) reads them. The plugins ship their styles already compiled, with Quartz's widths written in, so their queries are rewritten too. A CSS comment marks each.
variables="$quartz_dir/quartz/styles/variables.scss"
replace_text "$variables" '$mobile: "(max-width: #{map.get($breakpoints, mobile)})";' "\$mobile: \"(width <= $phone_max_width)\"; // Dynamic Views Help: Help's widths"
replace_text "$variables" '$tablet: "(min-width: #{map.get($breakpoints, mobile)}) and (max-width: #{map.get($breakpoints, desktop)})";' "\$tablet: \"($phone_max_width < width <= $tablet_max_width)\"; // Dynamic Views Help: Help's widths"
replace_text "$variables" '$desktop: "(min-width: #{map.get($breakpoints, desktop)})";' "\$desktop: \"(width > $tablet_max_width)\"; // Dynamic Views Help: Help's widths"
for plugin in explorer graph search; do
  for file in "$plugins_dir/$plugin"/dist/index.js "$plugins_dir/$plugin"/dist/components/index.js; do
    replace_text "$file" '(max-width: 800px)' "(width <= $phone_max_width)/* Dynamic Views Help */" every
  done
done
for file in "$plugins_dir"/search/dist/index.js "$plugins_dir"/search/dist/components/index.js; do
  replace_text "$file" '(min-width: 1200px)' "(width > $tablet_max_width)/* Dynamic Views Help */"
done
