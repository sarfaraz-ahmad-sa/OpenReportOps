import { describe, expect, it } from 'vitest';

import type { ConnectionProfile, SchemaRequest } from '@openreportops/core';

import { SqlServerAdapter } from './adapter.js';
import {
  QUERIES,
  captureSqlServerSchema,
  type SqlServerDriver,
  type SqlServerDriverFactory,
} from './capture.js';
import { describeProfile, resolveSqlServerOptions } from './profile.js';

/**
 * Adapter tests use a fake driver, so profile validation, credential handling, row mapping, and error
 * hygiene are covered without a SQL Server. Whether these queries run against a real instance is a
 * separate integration concern, and one this repository cannot cover without a server.
 */

const profile = (overrides: Partial<ConnectionProfile> = {}): ConnectionProfile => ({
  driver: 'sql-server',
  server: 'sql.example.invalid',
  database: 'Retail',
  integratedSecurity: true,
  ...overrides,
});

const request = (overrides: Partial<ConnectionProfile> = {}): SchemaRequest => ({
  profile: profile(overrides),
  limits: { maxTables: 100, maxColumnsPerTable: 50, queryTimeoutMs: 5_000 },
});

interface FakeState {
  readonly executed: string[];
  readonly closed: boolean;
}

function fakeFactory(
  responses: Record<string, unknown[]>,
  options: { readonly failOnConnect?: string; readonly failOnQuery?: string } = {},
): { factory: SqlServerDriverFactory; state: FakeState } {
  const executed: string[] = [];
  let closed = false;

  const driver: SqlServerDriver = {
    connect: () =>
      options.failOnConnect === undefined
        ? Promise.resolve()
        : Promise.reject(new Error(options.failOnConnect)),
    close: () => {
      closed = true;
      return Promise.resolve();
    },
    query: <T>(statement: string): Promise<T[]> => {
      executed.push(statement);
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
      get closed(): boolean {
        return closed;
      },
    },
  };
}

describe('SQL Server profile resolution', () => {
  it('uses integrated security by default and carries no password', () => {
    const resolved = resolveSqlServerOptions(profile());
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.options.password).toBeUndefined();
      expect(resolved.options.user).toBeUndefined();
      // Encryption must default to on, so a bare profile cannot send credentials in the clear.
      expect(resolved.options.options.encrypt).toBe(true);
      expect(resolved.options.options.trustServerCertificate).toBe(false);
    }
  });

  it('reads a SQL login password from the named environment variable', () => {
    const resolved = resolveSqlServerOptions(
      profile({ integratedSecurity: false, user: 'report_user', passwordEnv: 'TEST_DB_PASSWORD' }),
      { TEST_DB_PASSWORD: 'hunter2' },
    );
    expect(resolved.ok).toBe(true);
    if (resolved.ok) expect(resolved.options.password).toBe('hunter2');
  });

  it('requires passwordEnv when a user login is named', () => {
    const resolved = resolveSqlServerOptions(
      profile({ integratedSecurity: false, user: 'report_user' }),
      {},
    );
    expect(resolved.ok).toBe(false);
    if (!resolved.ok && resolved.error.kind === 'missing-secret') {
      expect(resolved.error.message).toMatch(/passwordEnv/);
    }
  });

  it('names the unset variable without revealing the environment', () => {
    const resolved = resolveSqlServerOptions(
      profile({ integratedSecurity: false, user: 'u', passwordEnv: 'ABSENT_VAR' }),
      {},
    );
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) {
      expect(resolved.error.message).toContain('ABSENT_VAR');
      expect(resolved.error.message).not.toMatch(/hunter2|undefined/);
    }
  });

  it('rejects a profile with no server or no database', () => {
    expect(resolveSqlServerOptions(profile({ server: '' })).ok).toBe(false);
    expect(resolveSqlServerOptions(profile({ database: '' })).ok).toBe(false);
  });

  it('allows a self-signed certificate only when explicitly requested', () => {
    const relaxed = resolveSqlServerOptions(profile({ trustServerCertificate: true }));
    expect(relaxed.ok && relaxed.options.options.trustServerCertificate).toBe(true);
  });

  it('describes a profile without ever containing a secret', () => {
    const described = describeProfile(
      profile({ integratedSecurity: false, user: 'report_user', passwordEnv: 'SECRET_VAR' }),
    );
    expect(described).toContain('sql-server://sql.example.invalid/Retail');
    expect(described).toContain('report_user');
    expect(described).not.toContain('SECRET_VAR');
  });
});

describe('SQL Server capture', () => {
  it('produces a snapshot from catalogue rows', async () => {
    const { factory } = fakeFactory({
      // Aliases match QUERIES.tables, so this exercises the same mapping a real driver feeds.
      'INFORMATION_SCHEMA.TABLES': [{ schema: 'dbo', name: 'Orders', kind: 'table' }],
      'INFORMATION_SCHEMA.COLUMNS': [
        {
          schema: 'dbo',
          table: 'Orders',
          name: 'OrderId',
          dataType: 'int',
          nullable: 'NO',
          ordinal: 1,
          maxLength: null,
          precision: 10,
          scale: 0,
        },
      ],
      'INFORMATION_SCHEMA.KEY_COLUMN_USAGE': [
        { schema: 'dbo', table: 'Orders', column: 'OrderId' },
      ],
    });

    const result = await captureSqlServerSchema(request(), factory);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.snapshot.source).toBe('sql-server');
    expect(result.snapshot.tables[0]?.name).toBe('Orders');
    // `IS_NULLABLE` arrives as the string 'NO', so this also proves the string comparison is used.
    expect(result.snapshot.tables[0]?.columns[0]?.isNullable).toBe(false);
    expect(result.snapshot.tables[0]?.columns[0]?.isPrimaryKey).toBe(true);
  });

  it('issues only the fixed catalogue queries', async () => {
    const { factory, state } = fakeFactory({});
    await captureSqlServerSchema(request(), factory);

    expect(state.executed).toHaveLength(5);
    for (const statement of state.executed) {
      expect(statement).toMatch(/INFORMATION_SCHEMA|sys\./);
      expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|MERGE|GRANT)\b/i);
    }
  });

  it('closes the connection when a catalogue query fails', async () => {
    const { factory, state } = fakeFactory({}, { failOnQuery: 'INFORMATION_SCHEMA.TABLES' });
    const result = await captureSqlServerSchema(request(), factory);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ERR_DATABASE_QUERY');
    expect(state.closed).toBe(true);
  });

  it('redacts a password a driver echoes in its error message', async () => {
    process.env['TEST_DB_PASSWORD'] = 'hunter2';
    const { factory } = fakeFactory(
      {},
      {
        failOnConnect:
          'Login failed. Server=prod;User Id=report_user;Password=hunter2;Encrypt=true',
      },
    );

    const result = await captureSqlServerSchema(
      request({ integratedSecurity: false, user: 'report_user', passwordEnv: 'TEST_DB_PASSWORD' }),
      factory,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).not.toContain('hunter2');
      expect(result.reason).toContain('<redacted>');
      expect(result.reason).toContain('report_user');
    }
    delete process.env['TEST_DB_PASSWORD'];
  });

  it('reports missing credentials distinctly from a profile error', async () => {
    const result = await captureSqlServerSchema(
      request({ integratedSecurity: false, user: 'report_user', passwordEnv: 'DEFINITELY_ABSENT' }),
      () => Promise.reject(new Error('must not be called')),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ERR_DATABASE_CREDENTIALS');
  });

  it('still captures tables when index inspection is denied', async () => {
    const { factory } = fakeFactory(
      {
        // Aliases match QUERIES.tables, so this exercises the same mapping a real driver feeds.
        'INFORMATION_SCHEMA.TABLES': [{ schema: 'dbo', name: 'Orders', kind: 'table' }],
      },
      { failOnQuery: 'sys.indexes' },
    );

    const result = await captureSqlServerSchema(request(), factory);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshot.tables).toHaveLength(1);
      expect(result.snapshot.indexes).toEqual([]);
    }
  });

  it('warns when a catalogue exceeds the table limit', async () => {
    const tables = Array.from({ length: 4 }, (_, index) => ({
      schema: 'dbo',
      name: `T${index}`,
      kind: 'table',
    }));
    const { factory } = fakeFactory({ 'INFORMATION_SCHEMA.TABLES': tables });

    const result = await captureSqlServerSchema(
      { ...request(), limits: { maxTables: 1, maxColumnsPerTable: 50, queryTimeoutMs: 5_000 } },
      factory,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshot.tables).toHaveLength(1);
      expect(result.diagnostics.map((entry) => entry.code)).toContain(
        'database.snapshot.truncated',
      );
    }
  });

  it('defines every query as a module constant, so no caller text can be appended', () => {
    for (const statement of Object.values(QUERIES)) {
      expect(statement).not.toMatch(/\$\{/);
      expect(statement.trim().startsWith('SELECT')).toBe(true);
    }
  });
});

describe('SqlServerAdapter', () => {
  it('refuses a profile for a different driver', async () => {
    const result = await new SqlServerAdapter().captureSchema(request({ driver: 'mysql' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ERR_DATABASE_PROFILE');
  });

  it('exposes its read surface for review', () => {
    expect(SqlServerAdapter.catalogueViews).toContain('INFORMATION_SCHEMA.TABLES');
    expect(SqlServerAdapter.catalogueViews).toContain('sys.foreign_keys');
  });
});
