// This file is byte-identical across every plugin in the workspace and must stay generic: capability gates are feature-detected rather than hardcoded, so the same bytes work in the JS-only plugins. Its source is plugins/local/shared/version-bump.mjs, synced by plugins/local/sync-shared.mjs; edit the source, not a copy.
import { readFileSync, writeFileSync, existsSync, realpathSync } from 'fs';
import { execSync, execFileSync } from 'child_process';
import { basename, dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const run = (command) => execSync(command, { stdio: 'inherit' });
const capture = (command) => execSync(command, { encoding: 'utf8' }).trim();
const captureLines = (command) => capture(command).split('\n').filter(Boolean);
// Argument-array form spawns no shell, so a path carrying `$(…)` or a space cannot execute or split. Required wherever an argument originates outside this file — git's `core.quotePath` escapes control characters and non-ASCII, but passes `$` and backticks through untouched.
const runGit = (args) => execFileSync('git', args, { stdio: 'inherit' });
const gitSucceeds = (args) => {
  try {
    execFileSync('git', args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const gitAdd = (path) => runGit(['add', path]);
const commandSucceeds = (command) => {
  try {
    execSync(command, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

// Used when a file has no indented line to copy the style from — a missing versions.json, or a single-line `{}`.
const DEFAULT_JSON_INDENT = '  ';

/**
 * The leading whitespace of the first indented line, so a rewrite keeps the file's own indent instead of flipping tabs and spaces on every version commit.
 *
 * @param {string} text
 * @returns {string}
 */
export function detectIndent(text) {
  const match = /^([ \t]+)\S/m.exec(text);
  return match ? match[1] : DEFAULT_JSON_INDENT;
}

/**
 * @param {string} path
 * @returns {{data: any, indent: string}}
 */
function readJsonWithIndent(path) {
  const text = readFileSync(path, 'utf8');
  return { data: JSON.parse(text), indent: detectIndent(text) };
}

/**
 * @param {string} path
 * @param {unknown} data
 * @param {string|number} indent
 */
function writeJson(path, data, indent) {
  writeFileSync(path, JSON.stringify(data, null, indent) + '\n');
}

const isPreflight = process.argv.includes('--preflight');
const targetVersion = process.env.npm_package_version;
const __dirname = dirname(fileURLToPath(import.meta.url));
const pluginName = basename(__dirname);

// GitHub is the source of truth for these: they are edited through the web UI, so their content is taken from origin whole rather than reconciled hunk by hunk. Local edits to them are expected to be overwritten — edit them in the web editor, not here.
const WEB_EDITED_DOC_PREFIXES = ['README', 'CONTRIBUTING'];

function unmergedPaths() {
  return captureLines('git diff --name-only --diff-filter=U');
}

function isMergeInProgress() {
  return commandSucceeds('git rev-parse -q --verify MERGE_HEAD');
}

/**
 * Splits the paths a merge touched into the three outcomes the release can act on.
 *
 * `syncFromOrigin` is every prefix-matching path in origin's tree, conflicted or not — the release takes these docs from origin whole on every run, and resolving a conflict is a side effect of that rather than its purpose.
 *
 * @returns {{syncFromOrigin: string[], unexpected: string[], unresolvable: string[]}}
 */
export function classifyMergePaths(conflicted, originFiles, prefixes) {
  const matchesPrefix = (file) =>
    prefixes.some((prefix) => file.startsWith(prefix));
  return {
    syncFromOrigin: originFiles.filter(matchesPrefix),
    unexpected: conflicted.filter((file) => !matchesPrefix(file)),
    // Conflicted and ours to resolve by prefix, but absent from origin — "deleted by them". No checkout can resolve it, so it must stop the release rather than reach `git commit`, which exits 128 on unmerged paths.
    unresolvable: conflicted.filter(
      (file) => matchesPrefix(file) && !originFiles.includes(file)
    ),
  };
}

function abortOnFatalConflicts({ unexpected, unresolvable }) {
  if (unexpected.length === 0 && unresolvable.length === 0) return;
  run('git merge --abort');
  if (unexpected.length > 0) {
    console.error(
      `\n⚠ Unexpected merge conflicts: ${unexpected.join(', ')}.\n`
    );
  }
  if (unresolvable.length > 0) {
    console.error(
      `\n⚠ Conflicted but absent from origin: ${unresolvable.join(', ')}. No checkout can resolve these.\n`
    );
  }
  console.error(
    'The merge has been aborted; resolve manually before releasing.\n'
  );
  process.exit(1);
}

function mergeOriginMain() {
  // Matches npm's own clean check (`git status --porcelain=v1 -uno`), which ignores untracked files. Using the stricter default would skip the merge on a stray scratch file, and the release would then fail at postversion with a non-fast-forward push.
  const dirty = capture('git status --porcelain -uno');
  if (dirty) {
    console.warn(
      '\n⚠ Working tree is not clean; skipping the origin/main merge.\n'
    );
    return;
  }

  // Only the fetch is allowed to fail softly — an offline release can still proceed, but every step after it leaves repository state behind and must surface.
  try {
    run('git fetch origin');
  } catch (err) {
    console.warn(`\n⚠ Could not fetch origin: ${err.message}\n`);
    return;
  }

  // The blob id rather than the content: comparing two hashes is enough to tell whether the merge changed the file.
  const packageJsonBeforeMerge = capture('git rev-parse HEAD:package.json');

  // Merging rather than copying keeps the web-edit commits in local history, which is what lets postversion fast-forward instead of force-pushing over them.
  let mergeFailed = false;
  try {
    run('git merge origin/main --no-commit --no-ff');
  } catch {
    // Expected whenever both sides touched these files; resolved just below.
    mergeFailed = true;
  }

  // A failure that leaves no MERGE_HEAD means the merge never started — an untracked file colliding with one origin added, say, which the `-uno` guard admits by design. Nothing was staged and nothing needs aborting, but continuing would sync the docs and return as though origin had been merged, stranding a tag at postversion.
  if (mergeFailed && !isMergeInProgress()) {
    console.error(
      '\n⚠ git merge could not start, so origin/main was not merged. Resolve the cause reported above before releasing.\n'
    );
    process.exit(1);
  }

  const conflicted = unmergedPaths();
  // Read before the abort decision because the classification needs both lists. ls-tree is read-only and reads the origin tree, so it works mid-merge.
  // Filtered rather than pathspec'd: ls-tree does not support glob pathspecs and returns an empty list for one instead of failing, which would silently stop syncing both files.
  const originFiles = captureLines('git ls-tree --name-only origin/main');

  // A conflict anywhere else means the histories diverged in a way this script has no business resolving unattended.
  const { syncFromOrigin, unexpected, unresolvable } = classifyMergePaths(
    conflicted,
    originFiles,
    WEB_EDITED_DOC_PREFIXES
  );
  abortOnFatalConflicts({ unexpected, unresolvable });

  // `git checkout <tree-ish> -- <path>` writes the index as well as the worktree, resolving a conflicted path outright, so no separate `git add` is needed.
  for (const file of syncFromOrigin) {
    runGit(['checkout', 'origin/main', '--', file]);
    // Every prefix-matching file is checked out on every run, so only one that now differs from HEAD was actually updated
    if (!gitSucceeds(['diff', '--cached', '--quiet', 'HEAD', '--', file])) {
      console.log(`Updated ${file} from GitHub`);
    }
  }

  // Belt and braces for anything the classifier did not foresee: `git commit` exits 128 on unmerged paths, and an uncaught throw there would strand a live merge behind a stack trace.
  const stillUnmerged = unmergedPaths();
  if (stillUnmerged.length > 0) {
    console.error(
      `\n⚠ Still unmerged after resolution: ${stillUnmerged.join(', ')}. Resolve manually before releasing.\n`
    );
    process.exit(1);
  }

  // MERGE_HEAD is absent when origin had nothing new. Committing here keeps the merge as its own commit rather than folding it into npm's version commit.
  if (isMergeInProgress()) {
    run('git commit --no-edit');
    console.log('Merged origin/main');

    // npm read package.json before running preversion and writes that copy back with the new version, so continuing would silently revert whatever the merge brought into it (npm 11.6.2, libnpmversion).
    if (capture('git rev-parse HEAD:package.json') !== packageJsonBeforeMerge) {
      console.error(
        '\n⚠ origin/main changed package.json; the merge is committed. Run npm version again.\n'
      );
      process.exit(1);
    }
  }
}

/**
 * Classifies `npm outdated --json` output.
 *
 * 'unknown' means the probe itself failed. A registry or network error exits non-zero exactly like a real "outdated" result does, but reports itself as *valid* JSON carrying a top-level `error` key — not as malformed output — so it has to be detected by shape rather than by a parse failure.
 *
 * @returns {{status: 'unknown'|'current'|'outdated', info?: Record<string, string>}}
 */
export function readOutdated(stdout, packageName) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { status: 'unknown' };
  }
  // Without this, a registry failure's package key is simply absent and the whole thing reads as "nothing outdated" — skipping the freshness check silently, which is the failure this function exists to surface.
  if (!parsed || parsed.error) return { status: 'unknown' };
  const entry = parsed[packageName];
  // npm emits an array under a package key when one name has several outdated entries.
  const info = Array.isArray(entry) ? entry[0] : entry;
  // An absent key means npm found nothing outdated for this package, not that the probe failed.
  if (!info) return { status: 'current' };
  return {
    status: info.current === info.latest ? 'current' : 'outdated',
    info,
  };
}

// release.yml installs with no lockfile, so CI resolves the newest version inside every range. The gates have to run against that same tree — gating a staler local one is what let 82 lint errors reach CI after the tag was already pushed.
// npm resolves upward to the workspace root from here, so these commands reify the shared tree — the AGENTS.md prohibition carves this out explicitly.
function updateDependencies() {
  // Dependencies other than eslint-plugin-obsidianmd move within their declared range, which is what CI's fresh install resolves to anyway. An interactive confirmation prompt was removed from here: it ran after the gates, so nothing re-checked what it changed, and it blocked on stdin.
  console.log('\n▶ Updating dependencies');
  try {
    run('npm update');
  } catch {
    console.error('\n⚠ npm update failed.\n');
    warnWorkspaceMutated({ partial: true });
    process.exit(1);
  }

  let outdated = { status: 'current' };
  // `npm outdated` exits non-zero when something IS outdated, so the catch is the normal path and the try body's value is discarded. `capture` rather than `run` is what makes err.stdout a parseable string rather than an empty Buffer.
  try {
    capture('npm outdated eslint-plugin-obsidianmd --json');
  } catch (err) {
    outdated = readOutdated(err.stdout, 'eslint-plugin-obsidianmd');
    if (outdated.status === 'unknown') {
      console.warn(
        `\n⚠ Could not read npm outdated; the eslint-plugin freshness check did not run.\n${err.stderr || ''}`
      );
    }
  }

  if (outdated.status === 'outdated') {
    const { info } = outdated;
    console.log(
      `\nUpdating eslint-plugin-obsidianmd: ${info.current} → ${info.latest}`
    );
    // Not `npm update`: that is capped by the declared range, and a caret on a 0.x version admits patch bumps only — so it can never cross the minor bumps that are this package's release cadence.
    // `--no-save` keeps package.json clean so a failed gate leaves no dirty tree to block the retry — `npm version` refuses to start on one. The version phase writes the range from the installed copy. Runs after `npm update` because that would otherwise pull the install back inside the declared range.
    try {
      run('npm install --save-dev eslint-plugin-obsidianmd@latest --no-save');
    } catch {
      console.error('\n⚠ eslint-plugin-obsidianmd install failed.\n');
      warnWorkspaceMutated();
      process.exit(1);
    }
  }
}

// Both npm commands above reify the hoisted workspace, not just this plugin, so a failure after them has left the other members and the root lockfile changed; a failed `npm update` may have stopped partway, so it is told apart.
function warnWorkspaceMutated({ partial = false } = {}) {
  console.error(
    partial
      ? 'Dependencies may have been partly updated: the shared workspace node_modules and the root package-lock.json may have changed.\n'
      : 'Dependencies were already updated: the shared workspace node_modules and the root package-lock.json have changed.\n'
  );
}

// ── Pre-flight checks ──

function runPreflight() {
  // postversion pushes `main` by name, so releasing from anywhere else tags a commit that main does not contain and pushes a stale main alongside it.
  const branch = capture('git rev-parse --abbrev-ref HEAD');
  if (branch !== 'main') {
    console.error(`\n⚠ On branch ${branch}. Releases must be cut from main.\n`);
    process.exit(1);
  }

  // The source exists only on the maintainer's machine, so CI and clones skip this check. It runs first so a stale copy stops the release before anything is merged or installed.
  const syncScript = join(__dirname, '..', 'local', 'sync-shared.mjs');
  if (existsSync(syncScript)) {
    try {
      execFileSync(process.execPath, [syncScript, '--check', pluginName], {
        stdio: 'inherit',
      });
    } catch (err) {
      // A failed check has already printed its remedy. Only a spawn failure has printed nothing, and it carries a null status, not undefined: Node copies spawnSync's result onto the error.
      if (typeof err.status !== 'number') console.error(`\n⚠ ${err.message}\n`);
      process.exit(1);
    }
  }

  // Merge before the gates so they run against exactly what gets tagged. This is the only point in the lifecycle with a clean tree — once the `version` script runs, npm has already rewritten package.json and git merge refuses to overwrite it.
  mergeOriginMain();

  // Refresh before gating, never after: the gates must judge the tree that will actually be built.
  updateDependencies();

  const pkg = readJson('package.json');

  // Applied here rather than in eslint.config.js so console.log stays available during development but never ships in a release.
  const releaseLintRule =
    'no-console: ["error", {"allow": ["warn","error","debug"]}]';

  // release.yml re-runs these, but only once postversion has pushed the tag — and a failure there strands a tag with no release attached. Gating here fails the bump while there is still nothing to roll back.
  // The gate signals (`tsconfig.json`, `scripts.test`) must match `pluginKind` in local/sync-shared.mjs, which picks the files synced only to ts-tests plugins, and the `kind` step in release.yml, which gates its CI steps on the same two.
  const gates = [
    {
      label: 'ESLint',
      command: `npx eslint . --rule '${releaseLintRule}'`,
      hint: 'Fix lint errors (or ungated console.log) before releasing.',
    },
    // esbuild strips types without checking them, so nothing else catches a type error before it ships. JS-only plugins carry no tsconfig.
    ...(existsSync('tsconfig.json')
      ? [{ label: 'Typecheck', command: 'npx tsc --noEmit' }]
      : []),
    // Not every plugin carries a test suite.
    ...(pkg.scripts?.test ? [{ label: 'Tests', command: 'npm test' }] : []),
    { label: 'Build', command: 'npm run build' },
  ];

  for (const gate of gates) {
    console.log(`\n▶ ${gate.label}`);
    try {
      run(gate.command);
    } catch {
      console.error(
        `\n⚠ ${gate.label} failed.${gate.hint ? ` ${gate.hint}` : ''}\n`
      );
      warnWorkspaceMutated();
      process.exit(1);
    }
  }

  // No `process.exit(0)` on the success path: returning lets Node exit naturally and flush stdout, which a pipe would otherwise truncate.
  console.log('\n✓ All pre-flight gates passed.\n');
}

// ── Version phase ──

/**
 * npm hoists most packages to the workspace root and nests only what cannot hoist, so look upward rather than assuming either location. The nearest copy wins, as it does for Node's own resolution.
 *
 * @param {string} packageName
 * @param {string} [startDir]
 * @returns {string|null}
 */
export function installedVersion(packageName, startDir = process.cwd()) {
  let dir = startDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', packageName, 'package.json');
    if (existsSync(candidate)) return readJson(candidate).version;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The devDependency range that pins the installed copy, or null when there is nothing to change — the range already pins it, or either side is absent.
 *
 * @param {string|undefined} declared
 * @param {string|null} installed
 * @returns {string|null}
 */
export function nextDeclaredRange(declared, installed) {
  if (!declared || !installed) return null;
  const range = `^${installed}`;
  return declared === range ? null : range;
}

/**
 * The versions.json content after releasing `version`, or null when its last row already records `minAppVersion`. A row already present for `version` is overwritten in place rather than appended.
 *
 * @param {Record<string, string>} versions
 * @param {string} version
 * @param {string} minAppVersion
 * @returns {Record<string, string>|null}
 */
export function nextVersionsJson(versions, version, minAppVersion) {
  const lastMinAppVersion = Object.values(versions).pop();
  if (lastMinAppVersion === minAppVersion) return null;
  return { ...versions, [version]: minAppVersion };
}

/**
 * Owner and repo of a GitHub remote in either of the forms `git clone` writes, or null for any other host.
 *
 * @param {string} url
 * @returns {{owner: string, repo: string}|null}
 */
export function parseGitHubRemote(url) {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(
      url
    );
  return match ? { owner: match[1], repo: match[2] } : null;
}

function originRemoteUrl() {
  try {
    return execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // No origin remote reads like a non-GitHub one: the DeepWiki reminder is a convenience, never a reason to fail a release.
    return null;
  }
}

// Runs only after npm has rewritten package.json's version field.
function runVersionPhase() {
  if (!targetVersion) {
    console.error('\n⚠ npm_package_version is not set. Run via npm version.\n');
    process.exit(1);
  }

  // Applied here because preflight installs with `--no-save`, keeping the tree clean through the gates; this phase persists the range from the installed copy.
  const pkg = readJson('package.json');
  const range = nextDeclaredRange(
    pkg.devDependencies?.['eslint-plugin-obsidianmd'],
    installedVersion('eslint-plugin-obsidianmd')
  );
  if (range) {
    pkg.devDependencies['eslint-plugin-obsidianmd'] = range;
    writeJson('package.json', pkg, 2);
    gitAdd('package.json');
    console.log(`Updated eslint-plugin-obsidianmd range to ${range}`);
  }

  const { data: manifest, indent: manifestIndent } =
    readJsonWithIndent('manifest.json');
  manifest.version = targetVersion;
  writeJson('manifest.json', manifest, manifestIndent);
  gitAdd('manifest.json');
  console.log(`Updated manifest.json to version ${targetVersion}`);

  // An absent versions.json is created by the first release that finds none: there is no last row to match.
  const { data: versions, indent: versionsIndent } = existsSync('versions.json')
    ? readJsonWithIndent('versions.json')
    : { data: {}, indent: DEFAULT_JSON_INDENT };
  const nextVersions = nextVersionsJson(
    versions,
    targetVersion,
    manifest.minAppVersion
  );
  if (nextVersions) {
    writeJson('versions.json', nextVersions, versionsIndent);
    gitAdd('versions.json');
    console.log(`Updated versions.json for ${targetVersion}`);
  }

  // Opt-in per plugin: only some repos have a DeepWiki page worth refreshing.
  const remoteUrl = pkg.deepwiki === true ? originRemoteUrl() : null;
  const github = remoteUrl ? parseGitHubRemote(remoteUrl) : null;
  if (github) {
    console.log(
      `\n🔄 After release, refresh the wiki: https://deepwiki.com/${github.owner}/${github.repo}\n`
    );
  }
}

// Dispatch only when executed directly: importing the module for its predicates must not run a release. `npm test` sets npm_package_version, so an unguarded dispatch would have a vitest worker execute the version phase for real.
// argv[1] is resolved because Node gives a symlinked main module its real path as import.meta.url, which the unresolved argument never matched; it is checked first because `node -e` and REPL imports have no script path, and realpathSync(undefined) throws.
const entryPath =
  process.argv[1] && existsSync(process.argv[1])
    ? realpathSync(process.argv[1])
    : null;
if (entryPath && import.meta.url === pathToFileURL(entryPath).href) {
  if (isPreflight) runPreflight();
  else runVersionPhase();
}
