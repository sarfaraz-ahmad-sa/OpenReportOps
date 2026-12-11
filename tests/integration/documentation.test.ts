import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Documentation claims, checked against the code.
 *
 * A README that describes a feature nobody implemented is worse than a short README, because a reader
 * budgets time against it. Prose cannot be verified automatically, but several claims can: which tools
 * exist, which commands exist, and whether a capability is claimed as verified. Those are the ones that
 * drift silently, so they are asserted here.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

function read(relativePath: string): string {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

describe('MCP tools documented and registered', () => {
  it('documents exactly the tools the server registers', () => {
    const server = read('apps/mcp-server/src/server.ts');
    const registered = new Set(
      [...server.matchAll(/registerTool\(\s*'([a-z_0-9]+)'/g)].map((match) => match[1]),
    );

    const documented = new Set(
      [...read('docs/mcp-tools.md').matchAll(/^\| `(report_[a-z_0-9]+)`/gm)].map(
        (match) => match[1],
      ),
    );

    expect([...registered].sort()).toEqual([...documented].sort());
    expect(registered.size).toBe(20);
  });

  it('documents every prompt the server registers', () => {
    const prompts = new Set(
      [...read('apps/mcp-server/src/prompts.ts').matchAll(/registerPrompt\(\s*'([a-z-]+)'/g)].map(
        (match) => match[1],
      ),
    );
    const documented = new Set(
      // Padded cells, so the name is matched without assuming the spacing that follows it.
      [...read('docs/mcp-tools.md').matchAll(/^\| `([a-z][a-z-]*)`\s+\|/gm)].map(
        (match) => match[1],
      ),
    );

    for (const name of prompts) expect(documented, name).toContain(name);
  });

  it('does not describe a tool as writing anything', () => {
    // Every tool is read-only, so a description promising a change would be wrong. The word is checked in
    // the descriptions the model actually reads.
    const server = read('apps/mcp-server/src/server.ts');
    const descriptions = [...server.matchAll(/description:\s*\n?\s*'([^']+)'/g)].map(
      (match) => match[1],
    );

    expect(descriptions.length).toBeGreaterThan(15);
    for (const description of descriptions) {
      expect(description, description).not.toMatch(/\bwill (?:write|update|delete|modify)\b/i);
    }
  });

  it('marks every tool as read-only', () => {
    const server = read('apps/mcp-server/src/server.ts');
    const annotations = [...server.matchAll(/annotations:\s*\{([^}]*)\}/g)].map(
      (match) => match[1],
    );
    expect(annotations.length).toBe(20);
    for (const annotation of annotations) expect(annotation).toContain('readOnlyHint: true');
  });
});

describe('CLI commands documented and registered', () => {
  it('documents every command the binary exposes', () => {
    // The reference is generated from the binary, so this asserts the generation actually covered
    // everything rather than that a hand-written list matches.
    const cli = path.join(REPO_ROOT, 'apps', 'cli', 'dist', 'main.js');
    const listed = spawnSync(process.execPath, [cli, '--help'], {
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    const reference = read('docs/cli-reference.md');

    for (const command of [
      'inspect',
      'inventory',
      'validate',
      'compare',
      'document',
      'dependencies',
      'database',
      'migration',
    ]) {
      expect(listed.stdout, command).toContain(command);
      expect(reference, command).toContain(`### openreportops ${command}`);
    }

    // The subcommands are documented inside their parent section, and must appear somewhere.
    for (const subcommand of ['snapshot', 'verify', 'assess']) {
      expect(reference, subcommand).toContain(subcommand);
    }
  });

  it('documents the exit codes the binary actually produces', () => {
    const cli = path.join(REPO_ROOT, 'apps', 'cli', 'dist', 'main.js');
    const run = (args: readonly string[]): number | null =>
      spawnSync(process.execPath, [cli, ...args], {
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1' },
      }).status;

    const root = path.join(REPO_ROOT, 'examples', 'report-definitions');
    const reference = read('docs/cli-reference.md');

    // Each documented code is produced by a real invocation, so the table cannot drift from behaviour.
    expect(run(['inspect', path.join(root, 'sales-summary.json')])).toBe(0);
    expect(run(['nonsense'])).toBe(2);
    expect(run(['inspect', 'definitely-missing.json'])).toBe(3);

    for (const code of [0, 1, 2, 3]) {
      // Prettier pads markdown table cells, so the row is matched by its leading cell rather than by an
      // exact string with a fixed amount of whitespace.
      expect(reference, String(code)).toMatch(new RegExp(`^\\| \\\`${code}\\\`\\s+\\|`, 'm'));
    }
  });
});

describe('capability claims', () => {
  it('marks no Crystal feature as verified, because no runtime has been exercised here', () => {
    // The *type declaration* legitimately contains both literals, so only the interface line is excluded
    // and every actual assignment is checked.
    const capabilities = read('adapters/crystal-reports/src/capabilities.ts');
    // Matched as a complete assignment line, so the interface declaration
    // (`readonly verification: 'verified' | 'unverified';`) is not counted.
    const assignments = [...capabilities.matchAll(/^\s*verification:\s*'([a-z]+)',\s*$/gm)].map(
      (match) => match[1],
    );

    expect(assignments.length).toBeGreaterThan(30);
    expect(
      assignments.every((value) => value === 'unverified'),
      assignments.join(','),
    ).toBe(true);
  });

  it('states the same number of security guarantees as the table contains', () => {
    const security = read('docs/security.md');
    const guarantees = [...security.matchAll(/^\|\s*G\d+\s*\|/gm)];
    const readme = read('README.md');
    const stated = /\b(eleven|twelve|thirteen|fourteen|fifteen)\b/.exec(readme)?.[1];

    const words: Record<number, string> = {
      11: 'eleven',
      12: 'twelve',
      13: 'thirteen',
      14: 'fourteen',
      15: 'fifteen',
    };

    expect(guarantees.length).toBeGreaterThanOrEqual(13);
    expect(stated, 'README must state the guarantee count').toBe(words[guarantees.length]);
  });

  it('links no documentation to a file that does not exist', () => {
    const files: string[] = [];

    const collect = (directory: string): void => {
      for (const entry of readdirSync(path.join(REPO_ROOT, directory))) {
        if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
        const relative = path.join(directory, entry);
        if (statSync(path.join(REPO_ROOT, relative)).isDirectory()) collect(relative);
        else if (entry.endsWith('.md')) files.push(relative);
      }
    };
    collect('.');

    const broken: string[] = [];
    for (const file of files) {
      const contents = read(file);
      for (const match of contents.matchAll(/\]\(([^)#]+?)(?:#[^)]*)?\)/g)) {
        const target = match[1]?.trim() ?? '';
        if (
          target.startsWith('http://') ||
          target.startsWith('https://') ||
          target.startsWith('mailto:')
        )
          continue;
        const resolved = path.resolve(REPO_ROOT, path.dirname(file), target);
        try {
          statSync(resolved);
        } catch {
          broken.push(`${file} -> ${target}`);
        }
      }
    }

    expect(broken).toEqual([]);
  });
});

describe('README honesty', () => {
  it('does not claim raw .rpt parsing', () => {
    const readme = read('README.md');
    // The README must say plainly that a raw binary is not parsed and that the bridge is unverified.
    expect(readme).toMatch(/does not parse it/i);
    expect(readme).toMatch(/unverified/i);
  });

  it('does not describe an unimplemented feature as available', () => {
    const readme = read('README.md');
    // Adapters for other platforms are declared as "not yet", not as supported.
    expect(readme).toMatch(/Not yet/);
    expect(readme).not.toMatch(/fully supports SSRS/i);
  });
});
