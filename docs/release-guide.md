---
title: Release guide
description: "End-to-end release workflow: npm version commands, preversion/version/postversion lifecycle, GitHub Action build, wiki publishing, and rollback procedures."
author: 🤖 Generated with Claude Code
updated: 2026-10-22
---
# Release guide

> [!warning] Source of truth: `plugins/local/release-guide.md`. Written to each plugin's `docs/` by `plugins/local/sync-shared.mjs`, not by `npm version`. Edit the source, then run the script. A hook blocks edits to the copies.

## Commands

Stage all source changes:

```bash
git add -A && git commit -m "new release"
```

Bump the version and push everything — source commit, version bump commit, and tag — to GitHub in one go:

```shell
npm version patch
```

```shell
npm version minor
```

```shell
npm version major
```

## What happens under the hood

### Step 1: `preversion` script validates

```json
"preversion": "node version-bump.mjs --preflight"
```

Runs these in order, stopping at the first failure:

1. **Branch check**: the release must be cut from `main`.
2. **Shared-files check**: runs `local/sync-shared.mjs --check` for this plugin and stops when any synced copy is missing or differs from its source in `local/`, or when a synced file is orphaned — still on disk, but owned by a kind the plugin is not, such as `test.yml` in a plugin with no `test` script. To fix a missing or differing copy, run `node local/sync-shared.mjs` from `plugins/`, commit the changed copies, then release again. To fix an orphan, delete the file, or give the plugin the kind that owns it: `tsconfig.json` makes a plugin TS, and a `test` script makes it TS with tests. Skipped where `local/` is absent, which is every machine but the maintainer's.
3. **Merges `origin/main`**, taking `README` and `CONTRIBUTING` files from origin whole, so the release ships the GitHub-edited versions. Skipped with a warning when the working tree is dirty or origin cannot be fetched. When the merge changes `package.json`, the release stops right after committing the merge: npm writes back the `package.json` it read before this step, which would silently undo the merged change. Run `npm version` again.
4. **Refreshes dependencies**: `npm update`, then `eslint-plugin-obsidianmd` to its latest release when outdated. A failed update or install stops the release.
5. **Gates**: ESLint (with `no-console` raised to an error for ungated `console.log`), typecheck (TS plugins), tests (plugins with a `test` script) and build.

If anything fails, npm aborts **before touching `package.json`**. A merge commit from step 3 and the dependency updates from step 4 stay in place.

### Step 2: npm bumps `package.json`

npm updates the `version` field in `package.json` (only runs if preversion succeeded).

### Step 3: `version` script runs

```json
"version": "node version-bump.mjs"
```

`version-bump.mjs` (without `--preflight`):
- **Persists the `eslint-plugin-obsidianmd` range** in `package.json` when preflight installed a newer version.
- **Syncs version to `manifest.json`** to match `package.json`.
- **Updates `versions.json`** when `manifest.json`'s `minAppVersion` no longer matches the last recorded entry — writes a `new plugin version → manifest minAppVersion` row, overwriting any entry already present for that version. `versions.json` is what lets Obsidian offer a user on an older app version the newest plugin release their installed Obsidian still supports. Raise the minimum supported Obsidian version by editing `manifest.json`'s `minAppVersion` directly — never by hand-editing `versions.json`, which this step will overwrite anyway.
- **Keeps each file's indentation**: `manifest.json` and `versions.json` are written back with the indent they already use (tabs or spaces), so the version commit changes only values. A new `versions.json` gets two spaces.
- **Reminds you to refresh DeepWiki** in plugins whose `package.json` sets `"deepwiki": true`, with the link built from the `origin` GitHub remote. No reminder without the field, or when `origin` is missing or not on GitHub.

Then `manifest.json` — and `versions.json`, when it changed — are staged alongside `package.json`, so the version commit includes every file this step touched.

### Step 4: npm auto-commits and tags

npm creates a commit and a matching git tag (e.g. `0.8.1`). No `v` prefix — `.npmrc` sets `tag-version-prefix=""`.

### Step 5: `postversion` script pushes

```json
"postversion": "git push origin main --follow-tags"
```

Pushes the commit and tag to GitHub in one go.

### Step 6: GitHub Action builds the release

The tag push triggers `.github/workflows/release.yml`, one workflow identical in every plugin, running on Node 24:

1. **Checkout** (full history) → **install** (`npm install`: `npm ci` requires a lockfile, and lockfiles are gitignored).
2. **Gates**, each run only where it applies: **compile CSS** (`npm run css`, so the lint reads the compiled `styles.css`) → **lint** (`npm run lint`) → **typecheck** (`npx tsc --noEmit`) in TS plugins (those with a `tsconfig.json`), then **test** (`npm test`) in plugins with a `test` script. The workflow detects both from the plugin's files at run time, using the same signals as the preflight gates. A failure stops the release before anything is built. Plugins with a Tests workflow (`test.yml`) run the same checks there, but only on pull requests, so a tag push never triggers it.
3. **Build** (`npm run build`).
4. **Commits anything the build changed** back to `main`, rebased onto the latest `origin/main`. Usually there is nothing to commit: build outputs are gitignored.
5. **Generates release notes** from merged PRs and closed issues since the previous tag.
6. **Attests build provenance** for `main.js`, `manifest.json` and, when the plugin has one, `styles.css`.
7. **Creates a GitHub Release** with `main.js`, `manifest.json` and, when the plugin has one, `styles.css` attached.

## Updating wiki pages

Wiki pages live in a separate Git repo (`{plugin-name}.wiki.git`), not in the main source repo. The local clone is at `wiki/`.

```bash
cd wiki/
git add -A && git commit -m "Update wiki" && git push
```

Wiki changes are independent from releases — push them anytime.

## If something goes wrong

Delete the local tag, undo the version bump commit, and restore the files it changed:

```bash
git tag -d 0.9.0
git reset --soft HEAD~1
git restore --staged --worktree -- $(git diff --cached --name-only)
```

`--soft` leaves the version bump commit's changes staged, and nothing else, since `npm version` refuses to run on a dirty working tree. The `restore` command reverts exactly those files, whichever the bump touched (`package.json`, `manifest.json`, `README.md`, and `versions.json` when it changed), and removes a `versions.json` the bump created. Uncommitted edits to other files survive. Name no files by hand: a listed file a plugin does not track makes `git restore` fail and restore nothing.

If already pushed, also revert the remote changes:

```bash
git push origin :refs/tags/0.9.0        # deletes the remote tag (stops the GitHub Action if not yet triggered)
git push origin main --force             # reverts the version bump commit on main
```

If the GitHub Action already ran, delete the Release manually on GitHub, then force-push again to remove the build commit.
