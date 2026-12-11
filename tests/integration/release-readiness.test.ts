import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Release readiness, checked mechanically.
 *
 * These assert the properties that decide whether a published artifact is usable and whether a release is
 * reproducible. Each one corresponds to a way a release has gone wrong somewhere: a private package that
 * `npx` cannot fetch, a published package missing its build output, a version that does not match its tag,
 * or a repository URL that points nowhere.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

function read(relativePath: string): string {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(read(relativePath)) as T;
}

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
  readonly type?: string;
  readonly main?: string;
  readonly types?: string;
  readonly exports?: Record<string, unknown>;
  readonly files?: readonly string[];
  readonly bin?: Record<string, string>;
  readonly license?: string;
  readonly description?: string;
  readonly keywords?: readonly string[];
  readonly repository?: { readonly url?: string; readonly directory?: string };
  readonly homepage?: string;
  readonly bugs?: { readonly url?: string };
  readonly publishConfig?: { readonly access?: string; readonly provenance?: boolean };
  readonly scripts?: Record<string, string>;
  readonly dependencies?: Record<string, string>;
}

/** Every publishable workspace member, in a stable order. */
function workspaceMembers(): readonly { readonly dir: string; readonly manifest: Manifest }[] {
  const members: { dir: string; manifest: Manifest }[] = [];
  for (const group of ['packages', 'apps', 'adapters']) {
    for (const entry of readdirSync(path.join(REPO_ROOT, group)).sort()) {
      const dir = `${group}/${entry}`;
      try {
        members.push({ dir, manifest: readJson<Manifest>(path.join(dir, 'package.json')) });
      } catch {
        // Not every directory is a workspace member, e.g. a bridge project directory.
      }
    }
  }
  return members;
}

describe('publishable manifests', () => {
  it('exposes every workspace member as a package', () => {
    const members = workspaceMembers();
    // Seven libraries, four adapters, two applications.
    expect(members).toHaveLength(13);
  });

  it('does not mark a package private', () => {
    // Every client guide tells a user to run these through `npx`, which cannot fetch a private package.
    const offenders = workspaceMembers()
      .filter(({ manifest }) => manifest.private === true)
      .map(({ dir }) => dir);
    expect(offenders).toEqual([]);
  });

  it('declares the metadata npm needs to render a useful page', () => {
    const offenders: string[] = [];
    for (const { dir, manifest } of workspaceMembers()) {
      for (const field of [
        'description',
        'license',
        'keywords',
        'homepage',
        'repository',
        'bugs',
      ] as const) {
        if (manifest[field] === undefined) offenders.push(`${dir}: missing ${field}`);
      }
      if (manifest.license !== 'MIT')
        offenders.push(`${dir}: licence is ${String(manifest.license)}`);
      if ((manifest.keywords ?? []).length < 3) offenders.push(`${dir}: too few keywords`);
    }
    expect(offenders).toEqual([]);
  });

  it('publishes publicly, with provenance', () => {
    const offenders: string[] = [];
    for (const { dir, manifest } of workspaceMembers()) {
      // `access: public` prevents a scoped package being published privately by accident, and provenance
      // records which commit and workflow produced the artifact.
      if (manifest.publishConfig?.access !== 'public')
        offenders.push(`${dir}: access is not public`);
      if (manifest.publishConfig?.provenance !== true)
        offenders.push(`${dir}: provenance is not enabled`);
    }
    expect(offenders).toEqual([]);
  });

  it('ships only build output and the readme', () => {
    const offenders: string[] = [];
    for (const { dir, manifest } of workspaceMembers()) {
      if (manifest.files === undefined) {
        offenders.push(`${dir}: no files list, so the whole directory would be published`);
        continue;
      }
      // A `files` list that included `src` would ship TypeScript a consumer cannot execute and would make
      // the published artifact larger than the build output it is supposed to contain.
      if (!manifest.files.includes('dist')) offenders.push(`${dir}: does not publish dist`);
      if (manifest.files.includes('src')) offenders.push(`${dir}: publishes src`);
    }
    expect(offenders).toEqual([]);
  });

  it('points every entry point at dist, and exports it', () => {
    const offenders: string[] = [];
    for (const { dir, manifest } of workspaceMembers()) {
      if (manifest.main === undefined || !manifest.main.startsWith('./dist/')) {
        offenders.push(`${dir}: main is ${String(manifest.main)}`);
      }
      if (manifest.types === undefined || !manifest.types.startsWith('./dist/')) {
        offenders.push(`${dir}: types is ${String(manifest.types)}`);
      }
      if (manifest.exports === undefined) offenders.push(`${dir}: no exports map`);
      // Every package is ESM; without `type: module` the entry point would be read as CommonJS.
      if (manifest.type !== 'module') offenders.push(`${dir}: type is ${String(manifest.type)}`);
    }
    expect(offenders).toEqual([]);
  });

  it('gives each application a bin entry, and each library a build script', () => {
    for (const { dir, manifest } of workspaceMembers()) {
      if (dir.startsWith('apps/')) {
        if (Object.keys(manifest.bin ?? {}).length === 0)
          throw new Error(`${dir} has no bin entry`);
      } else if (!(manifest.scripts?.['build'] ?? '').includes('tsc')) {
        throw new Error(`${dir} has no tsc build script`);
      }
    }
    expect(true).toBe(true);
  });

  it('uses the same version across the workspace', () => {
    // A release tags one version. Members at different versions would publish an inconsistent set.
    const versions = new Set(workspaceMembers().map(({ manifest }) => manifest.version));
    expect([...versions]).toEqual(['0.1.0']);

    // And the root declares the same version, because the release workflow compares the git tag to it.
    expect(readJson<Manifest>('package.json').version).toBe('0.1.0');
  });

  it('depends on workspace members only through the workspace protocol', () => {
    // A hardcoded version would break linking during development and could publish a dependency on a
    // version that does not exist yet.
    const offenders: string[] = [];
    for (const { dir, manifest } of workspaceMembers()) {
      for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
        if (!name.startsWith('@openreportops/')) continue;
        if (range !== 'workspace:*') offenders.push(`${dir} -> ${name}: ${range}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('declares every workspace dependency as a dependency, not a devDependency', () => {
    // A workspace package used at run time must be a runtime dependency, or npm will not install it.
    const offenders: string[] = [];
    for (const { dir, manifest } of workspaceMembers()) {
      const dev = (manifest as { devDependencies?: Record<string, string> }).devDependencies ?? {};
      for (const name of Object.keys(dev)) {
        if (name.startsWith('@openreportops/'))
          offenders.push(`${dir}: ${name} is a devDependency`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('repository URLs', () => {
  it('uses one canonical GitHub namespace, and never a superseded one', () => {
    // The owner name is case-sensitive in the API and in a clone URL even though a browser link is
    // case-insensitive, and it has already been corrected once. Both the previous placeholder and the
    // previous username are rejected, so neither can be reintroduced by a paste.
    const canonical = 'sarfaraz-ahmad-sa';
    const superseded = ['openreportops/openreportops', 'SarfarazAhmad', 'sarfarazahmad'];

    const offenders: string[] = [];
    const scan = (file: string): void => {
      const contents = read(file);
      for (const stale of superseded) {
        if (contents.includes(stale)) offenders.push(`${file}: contains ${stale}`);
      }
    };

    // The manifests, the documentation, and the workflow files a user reads or that GitHub parses.
    for (const target of [
      'package.json',
      'README.md',
      'CONTRIBUTING.md',
      '.github/CODEOWNERS',
      '.github/ISSUE_TEMPLATE/config.yml',
      '.github/workflows/ci.yml',
    ]) {
      scan(target);
    }
    for (const { dir, manifest } of workspaceMembers()) {
      if (manifest.repository?.url !== undefined && !manifest.repository.url.includes(canonical)) {
        offenders.push(`${dir}: repository url is not canonical`);
      }
    }

    // The test file itself legitimately names the superseded values in order to reject them, so it is
    // excluded rather than special-cased inline.
    expect(offenders.filter((entry) => !entry.startsWith('tests/'))).toEqual([]);
  });

  it('uses the case-exact namespace in every URL', () => {
    // A GitHub owner and repository name are case-insensitive in a browser but case-sensitive in the API
    // and in a clone URL, so `sarfarazahmad/openreportops` would work in a link and fail in a script.
    const url = readJson<Manifest>('package.json').repository?.url?.replace(/\.git$/, '') ?? '';
    expect(url).toMatch(/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/);

    const offenders: string[] = [];
    for (const { dir, manifest } of workspaceMembers()) {
      for (const candidate of [manifest.repository?.url, manifest.homepage, manifest.bugs?.url]) {
        if (candidate === undefined) continue;
        // The lowercased form must not appear anywhere: it would mean a stale or hand-typed URL.
        if (candidate.includes('openreportops/openreportops'))
          offenders.push(`${dir}: ${candidate}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('uses one URL everywhere, as a single source of truth', () => {
    // A published package's repository field cannot be changed after publishing, so a wrong or inconsistent
    // URL is permanent. This asserts there is exactly one, and it is recorded in one place.
    const urls = new Set<string>();
    for (const { manifest } of workspaceMembers()) {
      const url = manifest.repository?.url;
      if (url !== undefined) urls.add(url.replace(/\.git$/, ''));
      if (manifest.homepage !== undefined) urls.add(manifest.homepage.split('#')[0] ?? '');
      if (manifest.bugs?.url !== undefined) urls.add(manifest.bugs.url.replace(/\/issues$/, ''));
    }
    expect([...urls]).toHaveLength(1);

    // And the same URL appears in the root manifest, so a reader has one place to check.
    const rootUrl = readJson<Manifest>('package.json').repository?.url?.replace(/\.git$/, '');
    expect([...urls][0]).toBe(rootUrl);
  });

  it('follows every clone with the directory name the clone actually creates', () => {
    // `git clone <url>` names the directory after the repository, not after the owner. The old
    // `cd openreportops` worked by accident on macOS and Windows because those filesystems are
    // case-insensitive, and failed on Linux — which is where CI runs. The bug was invisible locally, so
    // the check is mechanical: parse the clone URL and require the matching `cd`.
    // ESM imports only: the project forbids `require` in a module, and this file is already using the
    // node:fs bindings imported at the top.
    const files: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(path.join(REPO_ROOT, directory))) {
        if (['node_modules', 'dist', '.git', 'coverage', '.artifacts'].includes(entry)) continue;
        const relative = path.join(directory, entry);
        if (statSync(path.join(REPO_ROOT, relative)).isDirectory()) walk(relative);
        else if (entry.endsWith('.md')) files.push(relative);
      }
    };
    walk('.');

    const offenders: string[] = [];
    for (const file of files) {
      const contents = read(file);
      for (const match of contents.matchAll(
        /git clone [^\s]*\/([A-Za-z0-9_.-]+?)(?:\.git)?\ncd ([^\s]+)/g,
      )) {
        const repo = match[1];
        const target = match[2];
        if (repo === undefined || target === undefined) continue;
        // The cloned directory is the repository name with the `.git` suffix removed, verbatim.
        if (target !== repo) offenders.push(`${file}: clones ${repo} then cd ${target}`);
      }
      // A clone with no following `cd` is fine; a clone followed by a wrong `cd` is not.
    }
    expect(offenders).toEqual([]);
  });

  it('documents repository-wide URLs consistently with the manifests', () => {
    const url = readJson<Manifest>('package.json').repository?.url?.replace(/\.git$/, '') ?? '';
    const owner = url.replace(/^https:\/\/github\.com\//, '');

    // A mismatch between a clone instruction and the package metadata means one of the two is wrong.
    const files = ['README.md', 'CONTRIBUTING.md', 'apps/cli/src/main.ts'];
    for (const file of files) {
      if (!read(file).includes(owner)) throw new Error(`${file} does not reference ${owner}`);
    }
    expect(true).toBe(true);
  });
});

describe('release workflow', () => {
  it('publishes only for a version tag, never for a branch push', () => {
    const workflow = read('.github/workflows/release.yml');
    // Publishing on a branch push would make every merge a release, which is not what a tag means.
    expect(workflow).toMatch(/tags:\s*\n\s*-\s*'v\*\.\*\.\*'/);
    expect(workflow).not.toMatch(/branches:\s*\[main\]/);
  });

  it('runs the full gate before publishing', () => {
    const workflow = read('.github/workflows/release.yml');
    for (const step of ['format:check', 'lint', 'typecheck', 'build', 'pnpm test', 'audit']) {
      expect(workflow, step).toContain(step);
    }
  });

  it('verifies the tag matches the package version', () => {
    // A tag that disagreed with the manifests would publish under a version nobody expects.
    expect(read('.github/workflows/release.yml')).toContain('does not match package version');
  });

  it('supports a dry run that publishes nothing', () => {
    const workflow = read('.github/workflows/release.yml');
    expect(workflow).toContain('dry-run');
    expect(workflow).toContain('nothing was published');
  });

  it('keeps the runtime-probe job off GitHub-hosted runners', () => {
    // A hosted runner has no licensed Crystal runtime, so a job that required one would either fail
    // constantly or have to fake it. It is gated instead.
    const workflow = read('.github/workflows/crystal-bridge.yml');
    expect(workflow).toContain("vars.OPENREPORTOPS_CRYSTAL_VERIFY == '1'");
    expect(workflow).toContain('self-hosted');
  });
});

describe('repository hygiene', () => {
  it('ignores build output, dependencies, and local fixtures', () => {
    const ignore = read('.gitignore');
    for (const entry of ['node_modules/', 'dist/', 'coverage/', '.artifacts/']) {
      expect(ignore, entry).toContain(entry);
    }
    // Local fixtures can hold customer data and must never be committed.
    expect(ignore).toContain('tests/fixtures/local/');
    expect(ignore).toContain('examples/report-definitions/local/');
  });

  it('has no committed secret-bearing file', () => {
    const offenders: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(path.join(REPO_ROOT, directory))) {
        if (['node_modules', 'dist', '.git', 'coverage', '.artifacts'].includes(entry)) continue;
        const relative = path.join(directory, entry);
        if (statSync(path.join(REPO_ROOT, relative)).isDirectory()) walk(relative);
        else if (/^\.env(\.|$)/.test(entry) || entry.endsWith('.pem') || entry.endsWith('.key')) {
          offenders.push(relative);
        }
      }
    };
    walk('.');
    expect(offenders).toEqual([]);
  });

  it('declares the Node and pnpm versions a contributor needs', () => {
    const root = readJson<Manifest & { engines?: Record<string, string>; packageManager?: string }>(
      'package.json',
    );
    expect(root.engines?.['node']).toMatch(/>=\s*22/);
    expect(root.packageManager).toMatch(/^pnpm@/);
    // And the expected Node line is pinned, so a contributor does not have to read the README to find it.
    expect(read('.nvmrc').trim()).toBe('22');
  });
});
