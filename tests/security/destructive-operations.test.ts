import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzeReport } from '@openreportops/analyzers';
import type { ReportDefinition } from '@openreportops/core';
import { SqlServerAdapter } from '@openreportops/adapter-sql-server';
import { MysqlAdapter } from '@openreportops/adapter-mysql';
import { PostgresAdapter } from '@openreportops/adapter-postgresql';
import {
  checkDeletionSafety,
  inPlaceEditObstacles,
  planEdit,
} from '@openreportops/adapter-crystal-reports';
import { redactSecrets } from '@openreportops/shared';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Security regressions: destructive operations and SQL injection.
 *
 * Two properties are asserted here, and both are about *refusal* rather than capability:
 *
 * 1. A destructive edit is refused while anything still uses the target, because Crystal silently drops
 *    every object bound to a deleted formula. The safeguard is the feature.
 * 2. No caller-supplied value reaches a database as SQL. A hostile database name, table name, or command
 *    text must end up as a bound parameter or be refused, never concatenated.
 */

function definition(overrides: Partial<ReportDefinition> = {}): ReportDefinition {
  return {
    name: 'Test',
    format: 'crystal-reports.rpt',
    formatVersion: '0.1.0',
    parameters: [],
    formulas: [],
    fields: [],
    sections: [],
    objects: [],
    groups: [],
    sorts: [],
    runningTotals: [],
    subreports: [],
    dataSources: [],
    tables: [],
    references: [],
    coverage: {
      parameters: true,
      formulas: true,
      fields: true,
      sections: true,
      objects: true,
      groups: true,
      sorts: true,
      runningTotals: true,
      subreports: true,
      tables: true,
      pageSetup: true,
      selectionFormula: true,
    },
    metadata: {},
    provenance: {
      adapter: 'test',
      adapterVersion: '0.0.0',
      sourcePath: 'test.rpt',
      sourceFormat: 'crystal-reports.rpt',
      analyzedAt: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

let root: string;

beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'oro-destructive-'));
  root = path.join(base, 'root');
  await mkdir(root, { recursive: true });
});

describe('guarded destructive edits', () => {
  const inUse = definition({
    formulas: [
      { name: 'Total', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
      { name: 'Wrapper', kind: 'formula', text: '{@Total}', dependsOn: [], confidence: 'exact' },
    ],
    parameters: [
      {
        name: 'Region',
        kind: 'discrete',
        valueType: 'string',
        isRequired: true,
        hasDefault: false,
        confidence: 'exact',
      },
    ],
    tables: [{ name: 'dbo.Orders', kind: 'table', fields: [], confidence: 'exact' }],
    fields: [
      { name: 'OrderId', dataType: 'number', source: 'dbo.Orders.OrderId', confidence: 'exact' },
    ],
  });

  it('refuses to delete a formula another formula uses, and names the user', () => {
    const refusals = checkDeletionSafety(analyzeReport(inUse), {
      operation: 'delete-formula',
      name: 'Total',
    });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.usedBy.join(' ')).toMatch(/Wrapper/);
  });

  it('refuses to remove a table a field binds to', () => {
    const refusals = checkDeletionSafety(analyzeReport(inUse), {
      operation: 'remove-table',
      name: 'dbo.Orders',
    });
    expect(refusals[0]?.usedBy.join(' ')).toMatch(/OrderId/);
  });

  it('does not apply a batch containing a refused operation', async () => {
    // One refusal must stop the whole batch, or a partially applied edit is the result.
    const target = path.join(root, 'batch.rpt');
    await writeFile(target, 'original', 'utf8');

    const result = await planEdit({
      reportPath: target,
      root,
      definition: inUse,
      operations: [
        { operation: 'set-formula', name: 'Safe', text: '1' },
        { operation: 'delete-formula', name: 'Total' },
      ],
      allowInPlace: true,
      now: new Date(),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('refused');
    // The file is untouched, because nothing was applied.
    expect(await readFile(target, 'utf8')).toBe('original');
  });

  it('refuses an in-place edit of an exported definition', () => {
    const exported = analyzeReport(
      definition({
        provenance: {
          adapter: 'openreportops.json',
          adapterVersion: '1.0.0',
          sourcePath: 'r.json',
          sourceFormat: 'openreportops.report-definition',
          analyzedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
    );

    const obstacles = inPlaceEditObstacles(exported, { allowInPlace: true });
    expect(obstacles.join(' ')).toMatch(/cannot be written back/);
  });

  it('requires an explicit flag before an in-place edit', () => {
    const obstacles = inPlaceEditObstacles(analyzeReport(definition()), { allowInPlace: false });
    expect(obstacles.join(' ')).toMatch(/--in-place/);
  });

  it('refuses to update a parameter the report does not declare', async () => {
    const target = path.join(root, 'param.rpt');
    await writeFile(target, 'original', 'utf8');

    const result = await planEdit({
      reportPath: target,
      root,
      definition: definition(),
      operations: [{ operation: 'set-parameter', name: 'Ghost', required: true }],
      allowInPlace: true,
      now: new Date(),
    });

    expect(result.ok).toBe(false);
  });

  it('allows a deletion only when force is explicit', () => {
    expect(
      checkDeletionSafety(analyzeReport(inUse), {
        operation: 'delete-formula',
        name: 'Total',
        force: true,
      }),
    ).toEqual([]);
  });
});

describe('SQL injection through adapter inputs', () => {
  const hostileIdentifiers = [
    "retail'; DROP TABLE orders; --",
    'retail"; DROP TABLE orders; --',
    "retail' OR '1'='1",
    'retail`; DROP DATABASE x; --',
    'retail\nDROP TABLE orders',
    'retail/*comment*/',
    "retail'; EXEC xp_cmdshell('whoami'); --",
  ];

  /**
   * A statement-recording fake driver.
   *
   * The assertion is not "it did not crash" but "the hostile value never appears in the SQL text", which is
   * the only form of the check that actually detects an injection.
   */
  function recordingMysqlDriver(): {
    readonly statements: string[];
    readonly parameters: readonly unknown[][];
    /** Clears the recording between cases, through the mutable bindings. */
    reset: () => void;
    factory: () => Promise<{
      connect: () => Promise<void>;
      close: () => Promise<void>;
      query: <T>(statement: string, values: readonly unknown[]) => Promise<T[]>;
    }>;
  } {
    const statements: string[] = [];
    const parameters: unknown[][] = [];
    return {
      statements,
      parameters,
      reset: () => {
        statements.length = 0;
        parameters.length = 0;
      },
      factory: () =>
        Promise.resolve({
          connect: () => Promise.resolve(),
          close: () => Promise.resolve(),
          query: <T>(statement: string, values: readonly unknown[]): Promise<T[]> => {
            statements.push(statement);
            parameters.push([...values]);
            return Promise.resolve([] as T[]);
          },
        }),
    };
  }

  it('passes a hostile MySQL database name as a bound parameter', async () => {
    const { captureMysqlSchema } = await import('@openreportops/adapter-mysql');
    const driver = recordingMysqlDriver();

    for (const hostile of hostileIdentifiers) {
      driver.reset();
      process.env['TEST_DB_PASSWORD'] = 'x';

      const result = await captureMysqlSchema(
        {
          profile: {
            driver: 'mysql',
            server: 'db',
            database: hostile,
            user: 'u',
            passwordEnv: 'TEST_DB_PASSWORD',
          },
          limits: { maxTables: 10, maxColumnsPerTable: 10, queryTimeoutMs: 1000 },
        },
        driver.factory,
      );

      // The capture either succeeded with the value bound or failed for a profile reason. What must never
      // happen is the value appearing inside a statement.
      for (const statement of driver.statements) {
        expect(statement, hostile).not.toContain('DROP');
        expect(statement, hostile).not.toContain(hostile);
      }
      if (result.ok) {
        expect(
          driver.parameters.some((values) => values.includes(hostile)),
          hostile,
        ).toBe(true);
      }
    }

    delete process.env['TEST_DB_PASSWORD'];
  });

  it('defines every adapter query as a module constant with no interpolation', async () => {
    const modules = [
      await import('@openreportops/adapter-sql-server'),
      await import('@openreportops/adapter-mysql'),
      await import('@openreportops/adapter-postgresql'),
    ];

    for (const module of modules) {
      const queries = (module as { QUERIES?: Record<string, string> }).QUERIES;
      expect(queries, 'adapter must export its queries for review').toBeDefined();
      for (const [name, statement] of Object.entries(queries ?? {})) {
        // Template interpolation is how a caller value reaches a statement; its absence is the control.
        expect(statement, name).not.toContain('${');
        expect(statement.trim().toUpperCase().startsWith('SELECT'), name).toBe(true);
      }
    }
  });

  it('offers no raw-SQL query kind on any adapter', () => {
    for (const adapter of [new SqlServerAdapter(), new MysqlAdapter(), new PostgresAdapter()]) {
      expect(adapter.supports, adapter.id).not.toContain('raw-sql' as never);
      for (const kind of adapter.supports) {
        expect(
          ['metadata-tables', 'metadata-columns', 'metadata-constraints'],
          adapter.id,
        ).toContain(kind);
      }
    }
  });

  it('refuses a profile for a different driver instead of guessing', async () => {
    const profile = {
      driver: 'oracle',
      server: 'x',
      database: 'y',
    };

    for (const adapter of [new SqlServerAdapter(), new MysqlAdapter(), new PostgresAdapter()]) {
      const result = await adapter.captureSchema({
        profile,
        limits: { maxTables: 1, maxColumnsPerTable: 1, queryTimeoutMs: 100 },
      });
      expect(result.ok, adapter.id).toBe(false);
      if (!result.ok) expect(result.code, adapter.id).toBe('ERR_DATABASE_PROFILE');
    }
  });
});

describe('credential redaction covers SQL and driver text together', () => {
  it('redacts a credential embedded in SQL comments in both forms', () => {
    for (const sql of [
      'SELECT 1 -- password=Hunter2!ProductionDb',
      'SELECT 1 /* pwd:p@ssw0rd-with-symbols */',
      'EXEC x -- user id=sa;password=sk-live-51H8xK9mQ2rT',
    ]) {
      const redacted = redactSecrets(sql);
      expect(redacted).not.toMatch(
        /Hunter2!ProductionDb|p@ssw0rd-with-symbols|sk-live-51H8xK9mQ2rT/,
      );
    }
  });
});
