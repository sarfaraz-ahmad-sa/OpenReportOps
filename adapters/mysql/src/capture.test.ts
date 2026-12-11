import { describe, expect, it } from 'vitest';

import type { ConnectionProfile, SchemaRequest } from '@openreportops/core';

import { MysqlAdapter } from './adapter.js';
import {
  QUERIES,
  captureMysqlSchema,
  type MysqlDriver,
  type MysqlDriverFactory,
} from './capture.js';
import { resolveMysqlOptions } from './profile.js';

/**
 * Adapter tests use a fake driver, so the risky logic — profile validation, credential handling, row
 * mapping, error hygiene — is covered without a database server. What a real server would add is
 * whether these catalogue queries run, which is a separate integration concern.
 */

const profile = (overrides: Partial<ConnectionProfile> = {}): ConnectionProfile => ({
  driver: 'mysql',
  server: 'db.example.invalid',
  database: 'retail',
  user: 'report_user',
  passwordEnv: 'TEST_DB_PASSWORD',
  ...overrides,
});

const request = (overrides: Partial<ConnectionProfile> = {}): SchemaRequest => ({
  profile: profile(overrides),
  limits: { maxTables: 100, maxColumnsPerTable: 50, queryTimeoutMs: 5_000 },
});

interface FakeDriverState {
  readonly executed: string[];
  readonly parameters: unknown[][];
  /** Read through a getter: a snapshot taken before the capture would always report `false`. */
  readonly closed: boolean;
}

function fakeFactory(
  responses: Record<string, unknown[]>,
  options: { readonly failOnConnect?: string; readonly failOnQuery?: string } = {},
): { factory: MysqlDriverFactory; state: FakeDriverState } {
  const executed: string[] = [];
  const parameters: unknown[][] = [];
  let closed = false;

  const driver: MysqlDriver = {
    connect: () =>
      options.failOnConnect === undefined
        ? Promise.resolve()
        : Promise.reject(new Error(options.failOnConnect)),
    close: () => {
      closed = true;
      return Promise.resolve();
    },
    query: <T>(statement: string, values: readonly unknown[]): Promise<T[]> => {
      executed.push(statement);
      parameters.push([...values]);
      if (options.failOnQuery !== undefined && statement.includes(options.failOnQuery)) {
        return Promise.reject(new Error('catalogue query failed'));
      }
      for (const [key, rows] of Object.entries(responses)) {
        if (statement.includes(key)) return Promise.resolve(rows as T[]);
      }
      return Promise.resolve([]);
    },
  };

  return {
    factory: () => Promise.resolve(driver),
    state: {
      executed,
      parameters,
      get closed(): boolean {
        return closed;
      },
    },
  };
}

describe('MySQL profile resolution', () => {
  it('reads the password from the named environment variable, never from the profile', () => {
    const resolved = resolveMysqlOptions(profile(), { TEST_DB_PASSWORD: 'hunter2' });
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.options.password).toBe('hunter2');
      expect(resolved.options.multipleStatements).toBe(false);
    }
  });

  it('refuses a profile with no user, because MySQL has no integrated authentication', () => {
    const resolved = resolveMysqlOptions(profile({ user: undefined }), { TEST_DB_PASSWORD: 'x' });
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.error.kind).toBe('missing-field');
  });

  it('names the missing variable without revealing anything about the environment', () => {
    const resolved = resolveMysqlOptions(profile(), {});
    expect(resolved.ok).toBe(false);
    if (!resolved.ok && resolved.error.kind === 'missing-secret') {
      expect(resolved.error.message).toContain('TEST_DB_PASSWORD');
      expect(resolved.error.message).not.toContain('undefined');
    }
  });

  it('rejects an out-of-range port', () => {
    const resolved = resolveMysqlOptions(profile({ port: 70_000 }), { TEST_DB_PASSWORD: 'x' });
    expect(resolved.ok).toBe(false);
  });

  it('enables TLS by default and only accepts a self-signed certificate when asked', () => {
    const strict = resolveMysqlOptions(profile(), { TEST_DB_PASSWORD: 'x' });
    const relaxed = resolveMysqlOptions(profile({ trustServerCertificate: true }), {
      TEST_DB_PASSWORD: 'x',
    });
    const off = resolveMysqlOptions(profile({ encrypt: false }), { TEST_DB_PASSWORD: 'x' });

    expect(strict.ok && strict.options.ssl).toEqual({ rejectUnauthorized: true });
    expect(relaxed.ok && relaxed.options.ssl).toEqual({ rejectUnauthorized: false });
    expect(off.ok && off.options.ssl).toBe(false);
  });
});

describe('MySQL capture', () => {
  // Set once for the suite: every capture test that expects to reach the driver needs a resolvable
  // credential, and the missing-credential case deletes it locally rather than changing this.
  process.env['TEST_DB_PASSWORD'] = 'hunter2';

  it('reads the catalogue and produces a snapshot with the right shape', async () => {
    const { factory } = fakeFactory({
      'information_schema.TABLES': [{ container: 'retail', name: 'orders', kind: 'table' }],
      'information_schema.COLUMNS': [
        {
          container: 'retail',
          table: 'orders',
          name: 'id',
          dataType: 'int',
          nullable: 'NO',
          ordinal: 1,
          maxLength: null,
          precision: 10,
          scale: 0,
        },
      ],
      'information_schema.KEY_COLUMN_USAGE': [],
      'information_schema.STATISTICS': [],
    });

    const result = await captureMysqlSchema(request(), factory);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.snapshot.source).toBe('mysql');
    expect(result.snapshot.tables[0]?.name).toBe('orders');
    expect(result.snapshot.tables[0]?.columns[0]?.isNullable).toBe(false);
    expect(result.snapshot.tables[0]?.columns[0]?.ordinal).toBe(1);
  });

  it('binds the database name as a parameter rather than interpolating it', async () => {
    const { factory, state } = fakeFactory({});
    await captureMysqlSchema(request({ database: "retail'; DROP TABLE orders; --" }), factory);

    // The hostile database name must appear only as a bound value, never inside the SQL text.
    for (const statement of state.executed) {
      expect(statement).not.toContain('DROP TABLE');
    }
    expect(
      state.parameters.some((values) => values.includes("retail'; DROP TABLE orders; --")),
    ).toBe(true);
  });

  it('always closes the connection, even when a catalogue query fails', async () => {
    const { factory, state } = fakeFactory({}, { failOnQuery: 'information_schema.TABLES' });
    const result = await captureMysqlSchema(request(), factory);

    expect(result.ok).toBe(false);
    expect(state.closed).toBe(true);
  });

  it('redacts a password the driver echoes in its error message', async () => {
    process.env['TEST_DB_PASSWORD'] = 'hunter2';
    const { factory } = fakeFactory(
      {},
      {
        failOnConnect: 'connect ECONNREFUSED: options={user:report_user,password:hunter2,host:db}',
      },
    );

    const result = await captureMysqlSchema(request({ server: 'db' }), factory);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).not.toContain('hunter2');
      expect(result.reason).toContain('<redacted>');
      // The non-secret parts survive, so the message stays useful.
      expect(result.reason).toContain('report_user');
    }
  });

  it('reports a missing credential as a credentials error, not a generic failure', async () => {
    delete process.env['TEST_DB_PASSWORD'];
    try {
      const result = await captureMysqlSchema(request(), () =>
        Promise.reject(new Error('must not be called')),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('ERR_DATABASE_CREDENTIALS');
    } finally {
      process.env['TEST_DB_PASSWORD'] = 'hunter2';
    }
  });

  it('swallows a denied index query so tables and columns still capture', async () => {
    // A restricted grant must not fail the whole capture; the absence shows as "no indexes".
    const { factory } = fakeFactory(
      {
        'information_schema.TABLES': [{ container: 'retail', name: 'orders', kind: 'table' }],
        'information_schema.COLUMNS': [
          {
            container: 'retail',
            table: 'orders',
            name: 'id',
            dataType: 'int',
            nullable: 'NO',
            ordinal: 1,
            maxLength: null,
            precision: null,
            scale: null,
          },
        ],
      },
      { failOnQuery: 'information_schema.STATISTICS' },
    );

    const result = await captureMysqlSchema(request(), factory);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshot.tables).toHaveLength(1);
      expect(result.snapshot.indexes).toEqual([]);
    }
  });

  it('issues no write statement', async () => {
    const { factory, state } = fakeFactory({});
    await captureMysqlSchema(request(), factory);

    for (const statement of state.executed) {
      expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|CREATE)\b/i);
    }
  });

  it('only sets the session timeout and never a persistent variable', async () => {
    const { factory, state } = fakeFactory({});
    await captureMysqlSchema(request(), factory);

    const sessionStatements = state.executed.filter((statement) => /^\s*SET\b/i.test(statement));
    for (const statement of sessionStatements) {
      expect(statement).toMatch(/^\s*SET SESSION max_execution_time/i);
      expect(statement).not.toMatch(/GLOBAL/i);
    }
  });

  it('uses a fixed set of queries with no caller-supplied SQL', () => {
    // Every query is a module constant, so there is no code path that appends caller text.
    for (const statement of Object.values(QUERIES)) {
      expect(statement).not.toMatch(/\$\{|[+] /);
      expect(statement).toMatch(/\?/);
    }
  });
});

describe('MysqlAdapter', () => {
  it('refuses a profile for a different driver', async () => {
    const adapter = new MysqlAdapter();
    const result = await adapter.captureSchema(request({ driver: 'postgresql' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ERR_DATABASE_PROFILE');
  });

  it('declares only closed read-only query kinds', () => {
    const adapter = new MysqlAdapter();
    expect([...adapter.supports].sort()).toEqual([
      'metadata-columns',
      'metadata-constraints',
      'metadata-tables',
    ]);
    expect(adapter.supports).not.toContain('raw-sql');
  });
});
