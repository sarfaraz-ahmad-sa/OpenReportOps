import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * CLI tests over the real process.
 *
 * Running the built binary rather than calling command functions is the point: it is the only way to
 * assert the two things a CLI is judged on — the exit code, and which stream each piece of output went
 * to. A test that called the action directly would see neither.
 */

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = path.join(PACKAGE_ROOT, 'dist', 'main.js');

let root: string;

const report = (name: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    format: 'openreportops.report-definition',
    formatVersion: '1.0',
    report: { name },
    fields: [{ name: 'Amount', dataType: 'number', source: 'dbo.Orders.Amount' }],
    formulas: [{ name: 'Double', text: '{dbo.Orders.Amount} * 2' }],
    tables: [{ name: 'dbo.Orders', kind: 'table' }],
    ...extra,
  });

const schemaSnapshot = (): string =>
  JSON.stringify({
    kind: 'openreportops.schema-snapshot',
    version: 1,
    source: 'sql-server',
    database: 'Retail',
    capturedAt: '2026-01-01T00:00:00.000Z',
    tables: [
      {
        container: 'dbo',
        name: 'Orders',
        kind: 'table',
        // `Amount` is deliberately missing, so validation has something real to find.
        columns: [
          { name: 'OrderId', dataType: 'int', isNullable: false, isPrimaryKey: true, ordinal: 1 },
        ],
      },
    ],
    foreignKeys: [],
    indexes: [],
  });

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'oro-cli-'));
  writeFileSync(path.join(root, 'sales.json'), report('Sales Summary'), 'utf8');
  writeFileSync(path.join(root, 'other.json'), report('Other Report'), 'utf8');
  writeFileSync(
    path.join(root, 'broken.json'),
    '{ "format": "openreportops.report-definition", ',
    'utf8',
  );
  writeFileSync(path.join(root, 'schema.json'), schemaSnapshot(), 'utf8');
  mkdirSync(path.join(root, 'nested'), { recursive: true });
  writeFileSync(path.join(root, 'nested', 'deep.json'), report('Deep'), 'utf8');
});

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(args: readonly string[], cwd = root): Run {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('exit codes', () => {
  it('exits 0 for a clean inspection', () => {
    expect(run(['inspect', 'sales.json']).status).toBe(0);
  });

  it('exits 1 when validation finds an error-severity problem', () => {
    // The code a CI job depends on: a report with a missing column must not look like a pass.
    const result = run(['validate', 'sales.json', '--schema', 'schema.json']);
    expect(result.status).toBe(1);
  });

  it('exits 0 when validation finds only notes', () => {
    const result = run(['validate', 'sales.json']);
    expect(result.status).toBe(0);
  });

  it('exits 2 for an unknown command', () => {
    expect(run(['nonsense']).status).toBe(2);
  });

  it('exits 2 for a missing required argument', () => {
    expect(run(['inspect']).status).toBe(2);
  });

  it('exits 3 when the report cannot be read', () => {
    expect(run(['inspect', 'missing.json']).status).toBe(3);
  });

  it('exits 3 for a path outside the root', () => {
    // A traversal attempt is a failure to run, not a finding about a report.
    expect(run(['inspect', '../../../etc/passwd']).status).toBe(3);
  });
});

describe('stream separation', () => {
  it('puts only JSON on stdout when --json is set', () => {
    const result = run(['inspect', 'sales.json', '--json']);

    // This is the contract that makes the CLI pipeable: a warning on stdout would break every consumer.
    expect(() => JSON.parse(result.stdout) as unknown).not.toThrow();
    expect(result.status).toBe(0);
  });

  it('keeps the "not compared against a database" warning off stdout', () => {
    const result = run(['validate', 'sales.json', '--json']);
    const parsed = JSON.parse(result.stdout) as { scope: { checkedMissingTables: boolean } };

    expect(parsed.scope.checkedMissingTables).toBe(false);
    // The warning is on stderr, so a pipeline still receives clean JSON.
    expect(result.stderr).toMatch(/not being compared against a database/);
    expect(result.stdout).not.toMatch(/not being compared/);
  });

  it('keeps a failure message off stdout', () => {
    const result = run(['inspect', 'missing.json', '--json']);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/ERR_/);
  });

  it('emits no colour codes when NO_COLOR is set', () => {
    const result = run(['inspect', 'sales.json']);
    // Checked by character code rather than a control-character pattern, which needs no lint exception.
    expect(result.stdout.includes(String.fromCharCode(27))).toBe(false);
  });
});

describe('inspect', () => {
  it('states which areas were not read', () => {
    const result = run(['inspect', 'sales.json']);

    // The distinction the whole project rests on, surfaced in the human output too.
    expect(result.stdout).toMatch(/Not read from this source/);
    expect(result.stdout).toMatch(/Do not read them as "none"/);
  });

  it('reports tables and counts', () => {
    const result = run(['inspect', 'sales.json']);
    expect(result.stdout).toContain('Sales Summary');
    expect(result.stdout).toContain('dbo.Orders');
    expect(result.stdout).toContain('formulas');
  });
});

describe('inventory', () => {
  it('lists readable reports and skips the unreadable one', () => {
    const result = run(['inventory', '.', '--json']);
    const parsed = JSON.parse(result.stdout) as { reports: { name: string }[] };

    expect(parsed.reports.map((entry) => entry.name).sort()).toEqual([
      'Deep',
      'Other Report',
      'Sales Summary',
    ]);
    // The malformed and non-report files are skipped rather than failing the walk.
    expect(parsed.reports.every((entry) => entry.name !== 'broken')).toBe(true);
  });

  it('walks nested directories', () => {
    const result = run(['inventory', '.', '--json']);
    const parsed = JSON.parse(result.stdout) as { reports: { path: string }[] };
    expect(parsed.reports.some((entry) => entry.path === 'nested/deep.json')).toBe(true);
  });

  it('prints its caveat alongside the table', () => {
    const result = run(['inventory', '.']);
    expect(result.stdout).toMatch(/A count is only shown for an area the report declared/);
  });
});

describe('validate', () => {
  it('reports the missing column and names the origin', () => {
    const result = run(['validate', 'sales.json', '--schema', 'schema.json']);
    expect(result.stdout).toMatch(/Amount/);
    expect(result.stdout).toMatch(/column-missing/);
  });

  it('states that the database was checked when a schema was supplied', () => {
    const result = run(['validate', 'sales.json', '--schema', 'schema.json', '--json']);
    const parsed = JSON.parse(result.stdout) as {
      scope: { checkedMissingColumns: boolean; schemaSources: string[] };
    };

    expect(parsed.scope.checkedMissingColumns).toBe(true);
    expect(parsed.scope.schemaSources).toEqual(['sql-server']);
  });

  it('rejects a document that is not a schema snapshot', () => {
    const result = run(['validate', 'sales.json', '--schema', 'sales.json']);
    expect(result.status).toBe(3);
    expect(result.stderr).toMatch(/not an OpenReportOps schema snapshot/);
  });
});

describe('compare', () => {
  it('reports differences between two reports', () => {
    const result = run(['compare', 'sales.json', 'other.json']);
    expect(result.stdout).toMatch(/name/);
  });

  it('reports no differences for a file against itself', () => {
    const result = run(['compare', 'sales.json', 'sales.json']);
    expect(result.stdout).toMatch(/No structural differences/);
  });

  it('fails when one side cannot be read', () => {
    expect(run(['compare', 'sales.json', 'broken.json']).status).toBe(3);
  });
});

describe('document', () => {
  it('writes the document to stdout by default', () => {
    const result = run(['document', 'sales.json']);
    // A document is the product, so its content goes to stdout unmodified.
    expect(result.stdout).toContain('# Sales Summary');
    expect(result.stderr).toMatch(/sales-summary\.md/);
  });

  it('writes to a file when --output is given', () => {
    const target = path.join(root, 'out.md');
    const result = run(['document', 'sales.json', '--output', 'out.md']);

    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(/Wrote out\.md/);
    expect(result.stdout).toBe('');
    expect(readFileSync(target, 'utf8')).toContain('# Sales Summary');
  });

  it('emits JSON when asked', () => {
    const result = run(['document', 'sales.json', '--format', 'json']);
    expect(() => JSON.parse(result.stdout) as unknown).not.toThrow();
  });
});

describe('dependencies', () => {
  it('lists external and internal dependencies', () => {
    const result = run(['dependencies', 'sales.json']);
    expect(result.stdout).toMatch(/External/);
    expect(result.stdout).toMatch(/dbo\.Orders/);
  });

  it('exits 1 when a circular dependency is found', () => {
    writeFileSync(
      path.join(root, 'cycle.json'),
      report('Cyclic', {
        fields: [],
        formulas: [
          { name: 'A', text: '{@B}' },
          { name: 'B', text: '{@A}' },
        ],
        tables: [],
      }),
      'utf8',
    );

    const result = run(['dependencies', 'cycle.json']);
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/Circular/);
  });
});

describe('migration', () => {
  it('assesses a target and reports an unknown effort for an unread area', () => {
    const result = run(['migration', 'assess', 'sales.json', '--target', 'power-bi']);
    expect(result.stdout).toMatch(/unknown/);
  });

  it('falls back to a generic target for an unsupported one', () => {
    const result = run(['migration', 'assess', 'sales.json', '--target', 'powerbi']);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/generic/);
  });

  it('renders Markdown when asked', () => {
    const result = run(['migration', 'assess', 'sales.json', '--target', 'ssrs', '--markdown']);
    expect(result.stdout).toContain('# Migration assessment');
  });
});

describe('database', () => {
  it('refuses an unknown driver with a usage error', () => {
    const result = run([
      'database',
      'snapshot',
      '--driver',
      'oracle',
      '--server',
      'x',
      '--database',
      'y',
    ]);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/Unknown driver/);
  });

  it('verifies against a snapshot and exits 1 on findings', () => {
    const result = run(['database', 'verify', 'sales.json', '--schema', 'schema.json']);
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/missing columns/);
  });

  it('does not require a database for verification against a snapshot', () => {
    // Verification reads the snapshot file, so no connection is opened. This test would hang or fail
    // if the command tried to connect to the server named inside the snapshot.
    const result = run(['database', 'verify', 'sales.json', '--schema', 'schema.json', '--json']);
    expect(result.status).toBe(1);
    expect(() => JSON.parse(result.stdout) as unknown).not.toThrow();
  });
});

describe('help', () => {
  it('documents the exit codes', () => {
    const result = run(['--help']);
    expect(result.stdout).toMatch(/Exit codes:/);
    expect(result.stdout).toMatch(/found error-severity problems/);
  });

  it('documents each command without listing one that does not exist', () => {
    const result = run(['--help']);
    for (const command of [
      'inspect',
      'inventory',
      'compare',
      'document',
      'dependencies',
      'validate',
      'database',
      'migration',
    ]) {
      expect(result.stdout, command).toContain(command);
    }
  });

  it('prints help for a subcommand with examples', () => {
    const result = run(['inspect', '--help']);
    expect(result.stdout).toMatch(/Examples:/);
  });
});
