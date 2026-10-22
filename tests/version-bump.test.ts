// Synced from plugins/local/shared/version-bump.test.ts. Edit the source, then run plugins/local/sync-shared.mjs; do not edit this copy.
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import {
  classifyMergePaths,
  detectIndent,
  installedVersion,
  nextDeclaredRange,
  nextVersionsJson,
  parseGitHubRemote,
  readOutdated,
} from '../version-bump.mjs';

// Representative prefixes matching WEB_EDITED_DOC_PREFIXES in version-bump.mjs. These tests exercise the matching mechanism, not the real list, so they do not need to track it.
const PREFIXES = ['README', 'CONTRIBUTING'];

describe('classifyMergePaths', () => {
  it('flags a nested path as unexpected because prefix matching is not path-aware', () => {
    const { unexpected } = classifyMergePaths(['docs/README.md'], [], PREFIXES);
    expect(unexpected).toEqual(['docs/README.md']);
  });

  it('tolerates a prefix-matching sibling name and syncs it', () => {
    const { syncFromOrigin, unexpected } = classifyMergePaths(
      ['README-dev.md'],
      ['README-dev.md'],
      PREFIXES
    );
    expect(unexpected).toEqual([]);
    expect(syncFromOrigin).toEqual(['README-dev.md']);
  });

  // The deleted-by-them shape. Nothing can check it out, and `git commit` exits 128 on unmerged paths, so it has to abort the release rather than fall through.
  it('reports a conflicted doc that origin no longer tracks as unresolvable', () => {
    const { syncFromOrigin, unexpected, unresolvable } = classifyMergePaths(
      ['README.md'],
      [],
      PREFIXES
    );
    expect(unresolvable).toEqual(['README.md']);
    expect(unexpected).toEqual([]);
    expect(syncFromOrigin).toEqual([]);
  });

  it('does not call a conflicted path unresolvable while origin still tracks it', () => {
    const { unresolvable } = classifyMergePaths(
      ['README.md'],
      ['README.md'],
      PREFIXES
    );
    expect(unresolvable).toEqual([]);
  });

  it('takes every prefix-matching origin path regardless of conflict state', () => {
    const { syncFromOrigin } = classifyMergePaths(
      [],
      ['README.md', 'CONTRIBUTING.md', 'main.ts'],
      PREFIXES
    );
    expect(syncFromOrigin).toEqual(['README.md', 'CONTRIBUTING.md']);
  });

  it('returns empty lists for empty input', () => {
    expect(classifyMergePaths([], [], PREFIXES)).toEqual({
      syncFromOrigin: [],
      unexpected: [],
      unresolvable: [],
    });
  });
});

describe('readOutdated', () => {
  const PACKAGE = 'eslint-plugin-obsidianmd';

  it('reports outdated for an object entry', () => {
    const result = readOutdated(
      JSON.stringify({ [PACKAGE]: { current: '1.0.0', latest: '2.0.0' } }),
      PACKAGE
    );
    expect(result.status).toBe('outdated');
    expect(result.info?.latest).toBe('2.0.0');
  });

  it('takes the first entry when npm emits an array under one package key', () => {
    const result = readOutdated(
      JSON.stringify({
        [PACKAGE]: [
          { current: '1.0.0', latest: '2.0.0' },
          { current: '1.5.0', latest: '2.0.0' },
        ],
      }),
      PACKAGE
    );
    expect(result.status).toBe('outdated');
    expect(result.info?.current).toBe('1.0.0');
  });

  it('reports current when the installed version is already the latest', () => {
    const result = readOutdated(
      JSON.stringify({ [PACKAGE]: { current: '2.0.0', latest: '2.0.0' } }),
      PACKAGE
    );
    expect(result.status).toBe('current');
  });

  it('reports current, not unknown, when valid JSON omits the package', () => {
    const result = readOutdated(
      JSON.stringify({
        'other-package': { current: '1.0.0', latest: '2.0.0' },
      }),
      PACKAGE
    );
    expect(result.status).toBe('current');
  });

  // The shape npm actually emits on a registry failure: exit non-zero, but valid JSON on stdout. Without the error-key check this parses cleanly, finds no package key, and reads as "nothing outdated" — skipping the freshness check in silence.
  it('reports unknown for npm’s registry-error JSON', () => {
    const result = readOutdated(
      JSON.stringify({
        error: { code: 'ECONNREFUSED', summary: 'FetchError: request failed' },
      }),
      PACKAGE
    );
    expect(result.status).toBe('unknown');
  });

  it('reports unknown when stdout is absent, as on a spawn failure', () => {
    expect(readOutdated(undefined, PACKAGE).status).toBe('unknown');
  });

  it('reports unknown for empty output', () => {
    expect(readOutdated('', PACKAGE).status).toBe('unknown');
  });

  it('reports unknown for non-JSON output', () => {
    expect(readOutdated('npm ERR! network timeout', PACKAGE).status).toBe(
      'unknown'
    );
  });
});

describe('detectIndent', () => {
  it('reads a tab indent', () => {
    expect(detectIndent('{\n\t"id": "x"\n}\n')).toBe('\t');
  });

  it('reads a two-space indent', () => {
    expect(detectIndent('{\n  "id": "x"\n}\n')).toBe('  ');
  });

  it('reads the first indented line, not a deeper one', () => {
    expect(detectIndent('{\n    "a": {\n        "b": 1\n    }\n}\n')).toBe(
      '    '
    );
  });

  it('falls back to two spaces for a single-line object', () => {
    expect(detectIndent('{}\n')).toBe('  ');
  });

  it('falls back to two spaces for empty text', () => {
    expect(detectIndent('')).toBe('  ');
  });
});

describe('nextVersionsJson', () => {
  it('adds the first row when versions.json is new', () => {
    expect(nextVersionsJson({}, '1.0.0', '1.5.0')).toEqual({
      '1.0.0': '1.5.0',
    });
  });

  it('returns null when the last row already records the minAppVersion', () => {
    expect(nextVersionsJson({ '1.0.0': '1.5.0' }, '1.1.0', '1.5.0')).toBeNull();
  });

  it('appends a row when the minAppVersion changed, without mutating the input', () => {
    const versions = { '1.0.0': '1.5.0' };
    expect(nextVersionsJson(versions, '1.1.0', '1.6.0')).toEqual({
      '1.0.0': '1.5.0',
      '1.1.0': '1.6.0',
    });
    expect(versions).toEqual({ '1.0.0': '1.5.0' });
  });

  // The re-release after a rollback that kept versions.json: the version already has the last row.
  it('overwrites the row a re-released version already has', () => {
    expect(
      nextVersionsJson({ '1.0.0': '1.5.0', '1.1.0': '1.6.0' }, '1.1.0', '1.7.0')
    ).toEqual({ '1.0.0': '1.5.0', '1.1.0': '1.7.0' });
  });

  it('keeps an overwritten row in its position rather than moving it last', () => {
    const next = nextVersionsJson(
      { '1.0.0': '1.5.0', '1.1.0': '1.6.0' },
      '1.0.0',
      '1.7.0'
    );
    expect(next).toEqual({ '1.0.0': '1.7.0', '1.1.0': '1.6.0' });
    expect(Object.keys(next ?? {})).toEqual(['1.0.0', '1.1.0']);
  });
});

describe('nextDeclaredRange', () => {
  it('pins the installed version when the range lags it', () => {
    expect(nextDeclaredRange('^0.4.0', '0.4.1')).toBe('^0.4.1');
  });

  it('returns null when the range already pins the installed version', () => {
    expect(nextDeclaredRange('^0.4.1', '0.4.1')).toBeNull();
  });

  it('returns null when the package is not declared', () => {
    expect(nextDeclaredRange(undefined, '0.4.1')).toBeNull();
  });

  it('returns null when the package is not installed', () => {
    expect(nextDeclaredRange('^0.4.0', null)).toBeNull();
  });
});

describe('installedVersion', () => {
  const PROBE = 'zz-version-bump-probe';
  let root = '';

  const writePackage = (dir: string, version: string) => {
    const file = join(dir, 'node_modules', PROBE, 'package.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ name: PROBE, version }));
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'version-bump-'));
    mkdirSync(join(root, 'plugin'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('finds a copy hoisted to the workspace root', () => {
    writePackage(root, '1.0.0');
    expect(installedVersion(PROBE, join(root, 'plugin'))).toBe('1.0.0');
  });

  it('prefers a copy nested in the plugin over the hoisted one', () => {
    writePackage(root, '1.0.0');
    writePackage(join(root, 'plugin'), '2.0.0');
    expect(installedVersion(PROBE, join(root, 'plugin'))).toBe('2.0.0');
  });

  // Walks all the way up to the filesystem root, so the name must exist nowhere on the machine.
  it('returns null when no directory up to the root has the package', () => {
    expect(
      installedVersion('zz-absent-probe', join(root, 'plugin'))
    ).toBeNull();
  });
});

describe('parseGitHubRemote', () => {
  const EXPECTED = { owner: 'churnish', repo: 'dynamic-views' };

  it('parses an HTTPS remote without .git', () => {
    expect(
      parseGitHubRemote('https://github.com/churnish/dynamic-views')
    ).toEqual(EXPECTED);
  });

  it('parses an HTTPS remote with .git', () => {
    expect(
      parseGitHubRemote('https://github.com/churnish/dynamic-views.git')
    ).toEqual(EXPECTED);
  });

  it('parses an SSH remote', () => {
    expect(
      parseGitHubRemote('git@github.com:churnish/dynamic-views.git')
    ).toEqual(EXPECTED);
  });

  it('keeps a dot that is part of the repo name', () => {
    expect(parseGitHubRemote('https://github.com/churnish/my.repo')).toEqual({
      owner: 'churnish',
      repo: 'my.repo',
    });
  });

  it('rejects another host', () => {
    expect(
      parseGitHubRemote('https://gitlab.com/churnish/dynamic-views.git')
    ).toBeNull();
  });

  it('rejects a host that only starts with github.com', () => {
    expect(
      parseGitHubRemote('https://github.com.example.org/churnish/dynamic-views')
    ).toBeNull();
  });

  it('rejects a path deeper than owner/repo', () => {
    expect(
      parseGitHubRemote('https://github.com/churnish/dynamic-views/tree/main')
    ).toBeNull();
  });
});

describe('main-module dispatch guard', () => {
  // The import direction is covered implicitly: a guard broken to always dispatch would run the version phase inside this worker. This pins the other direction — a guard broken to never dispatch would let `npm version` commit and tag a release whose version script did nothing.
  it('runs the version phase when executed directly', () => {
    // Resolved from the vitest root rather than import.meta.url, which is not a file: URL inside vitest's module graph.
    const script = join(process.cwd(), 'version-bump.mjs');
    const env = { ...process.env };
    delete env.npm_package_version;

    // Exits before any write: the missing-version guard is the first thing the version phase checks.
    expect(() =>
      execFileSync(process.execPath, [script], { env, stdio: 'pipe' })
    ).toThrow(/npm_package_version is not set/);
  });
});
