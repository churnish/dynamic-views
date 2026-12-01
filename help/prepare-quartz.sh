#!/usr/bin/env bash
# Prepares a Quartz checkout to build Dynamic Views Help; help.yml runs it in CI, and it is run by hand before a local preview.
# Usage: bash help/prepare-quartz.sh <path to Quartz checkout, after npm ci>
set -euo pipefail

quartz_dir="$1"
help_dir="$(cd "$(dirname "$0")" && pwd)"
plugins_dir="$quartz_dir/node_modules/@quartz-community"

# Prism (as refractor), the highlighter Obsidian Help colors code with, for the code-blocks plugin (help/plugins/code-blocks), and remark-math, the math parser, for the math plugin (help/plugins/math), each reached as a peer dependency; Quartz doesn't ship them. Pinned, so a new release never changes the site's code colors untested.
npm install --prefix "$quartz_dir" --no-save --no-audit --no-fund --silent refractor@5.0.0 remark-math@6.0.0

# Every run patches untouched files, so a replacement changed or removed here never leaves an older one behind. Quartz's own sources come back from its git checkout, which loses any other edit made there by hand. The plugins Quartz installs from npm come back from a copy taken on the first run after an install, kept in node_modules/.cache (which npm ci empties with the rest of node_modules/) under the installed versions' checksum, so a plugin npm updates in place is never reverted to an older copy.
git -C "$quartz_dir" checkout -- quartz
installed_versions="$(cat "$plugins_dir"/*/package.json | cksum | cut -d ' ' -f 1)"
pristine_dir="$quartz_dir/node_modules/.cache/dynamic-views-help/$installed_versions"
if [ -d "$pristine_dir" ]; then
  cp -R "$pristine_dir/." "$plugins_dir/"
elif grep -rqF "Dynamic Views Help" "$plugins_dir"; then
  echo "prepare-quartz: $plugins_dir holds an earlier run's changes and no untouched copy of it is kept; run npm ci in $quartz_dir, then this script again." >&2
  exit 1
else
  mkdir -p "$(dirname "$pristine_dir")"
  cp -R "$plugins_dir" "$pristine_dir"
fi

# Styles, tab icon and every rewrite of Quartz's sources and installed plugins
bash "$help_dir/patch-quartz.sh" "$quartz_dir"
