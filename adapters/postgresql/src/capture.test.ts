import { describe, expect, it } from 'vitest';

import type { ConnectionProfile, SchemaRequest } from '@openreportops/core';

import { PostgresAdapter } from './adapter.js';
import {
  QUERIES,
  capturePostgresSchema,
  type PostgresDriver,
  type PostgresDriverFactory,
} from './capture.js';
import { SESSION_STATEMENTS } from './capabilities.js';
import { describeProfile, resolvePostgresOptions } from './profile.js';

/**
 * Adapter tests use a fake driver, so profile validation, credential handling, the read-only
 * transaction sequence, row mapping, and error hygiene are covered without a PostgreSQL server.
 */

const profile = (overrides: Partial<ConnectionProfile> = {}): ConnectionProfile => ({
  driver: 'postgresql',
  server: 'pg.example.invalid',
  database: 'retail',
  // The system account by default: the safest credential is one this process never handles.
  integratedSecurity: true,
  ...overrides,
});

const request = (overrides: Partial<ConnectionProfile> = {}): SchemaRequest => ({
  profile: profile(overrides),
  limits: { maxTables: 100, maxColumnsPerTable: 50, queryTimeoutMs: 5_000 },
});

interface FakeState {
  readonly executed: string[];
  readonly parameters: unknown[][];
  readonly closed: boolean;
}

function fakeFactory(
  responses: Record<string, unknown[]>,
  options: { readonly failOnConnect?: string; readonly failOnQuery?: string } = {},
): { factory: PostgresDriverFactory; state: FakeState } {
  const executed: string[] = [];
  const parameters: unknown[][] = [];
  let closed = false;

  const driver: PostgresDriver = {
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

describe('PostgreSQL profile resolution', () => {
  it('uses the system account by default and carries no password', () => {
    const resolved = resolvePostgresOptions(profile());
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.options.password).toBeUndefined();
      expect(resolved.options.user).toBeUndefined();
      expect(resolved.options.ssl).toEqual({ rejectUnauthorized: true });
    }
  });

  it('requires passwordEnv whenever a user name is supplied', () => {
    const resolved = resolvePostgresOptions(
      profile({ integratedSecurity: false, user: 'report_user' }),
      {},
    );
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) {
      expect(resolved.error.kind).toBe('missing-secret');
      if (resolved.error.kind === 'missing-secret')
        expect(resolved.error.message).toMatch(/passwordEnv/);
    }
  });

  it('reads the password from the named variable and sets a statement timeout', () => {
    const resolved = resolvePostgresOptions(
      profile({ integratedSecurity: false, user: 'report_user', passwordEnv: 'TEST_DB_PASSWORD' }),
      { TEST_DB_PASSWORD: 'hunter2' },
      { queryTimeoutMs: 1_234 },
    );
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.options.password).toBe('hunter2');
      expect(resolved.options.statementTimeoutMs).toBe(1_234);
    }
  });

  it('allows a self-signed certificate only when explicitly requested, and TLS off only when asked', () => {
    const relaxed = resolvePostgresOptions(profile({ trustServerCertificate: true }));
    const off = resolvePostgresOptions(profile({ encrypt: false }));
    expect(relaxed.ok && relaxed.options.ssl).toEqual({ rejectUnauthorized: false });
    expect(off.ok && off.options.ssl).toBe(false);
  });

  it('rejects a profile with no server or no database', () => {
    expect(resolvePostgresOptions(profile({ server: ' ' })).ok).toBe(false);
    expect(resolvePostgresOptions(profile({ database: '' })).ok).toBe(false);
  });

  it('describes a profile without ever containing a secret', () => {
    const described = describeProfile(
      profile({ integratedSecurity: false, user: 'report_user', passwordEnv: 'SECRET_VAR' }),
    );
    expect(described).toContain('postgresql://pg.example.invalid/retail');
    expect(described).toContain('report_user');
    expect(described).not.toContain('SECRET_VAR');
  });
});

describe('PostgreSQL capture', () => {
  it('wraps the whole capture in a read-only transaction with a statement timeout', async () => {
    const { factory, state } = fakeFactory({});
    await capturePostgresSchema(request(), factory);

    // Order matters: the timeout must apply inside the transaction, and the transaction must commit.
    expect(state.executed[0]).toBe('BEGIN READ ONLY');
    expect(state.executed[1]).toMatch(/^SET LOCAL statement_timeout = \$1$/);
    expect(state.executed.at(-1)).toBe('COMMIT');

    // The timeout value is bound, not interpolated.
    const timeoutParameters = state.parameters[1] ?? [];
    expect(timeoutParameters[0]).toBe(5_000);
  });

  it('produces a snapshot from catalogue rows', async () => {
    const { factory } = fakeFactory({
      'information_schema.tables': [{ container: 'public', name: 'orders', kind: 'table' }],
      'information_schema.columns': [
        {
          container: 'public',
          table: 'orders',
          name: 'id',
          dataType: 'integer',
          nullable: 'NO',
          ordinal: 1,
          maxLength: null,
          precision: 32,
          scale: 0,
        },
      ],
      pg_constraint: [{ container: 'public', table: 'orders', column: 'id' }],
    });

    const result = await capturePostgresSchema(request(), factory);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.snapshot.source).toBe('postgresql');
    expect(result.snapshot.tables[0]?.columns[0]?.isNullable).toBe(false);
    expect(result.snapshot.tables[0]?.columns[0]?.isPrimaryKey).toBe(true);
  });

  it('rolls back when a catalogue query fails, so no session is left poisoned', async () => {
    const { factory, state } = fakeFactory({}, { failOnQuery: 'information_schema.tables' });
    const result = await capturePostgresSchema(request(), factory);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ERR_DATABASE_QUERY');
    expect(state.executed).toContain('ROLLBACK');
    expect(state.executed).not.toContain('COMMIT');
    expect(state.closed).toBe(true);
  });

  it('never issues a write statement', async () => {
    const { factory, state } = fakeFactory({});
    await capturePostgresSchema(request(), factory);

    for (const statement of state.executed) {
      expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|MERGE|GRANT)\b/i);
    }
  });

  it('redacts a password a driver echoes in its error message', async () => {
    process.env['TEST_DB_PASSWORD'] = 'hunter2';
    const { factory } = fakeFactory(
      {},
      {
        failOnConnect: 'connect ECONNREFUSED: options={user:report_user,password:hunter2,host:pg}',
      },
    );

    const result = await capturePostgresSchema(
      request({ integratedSecurity: false, user: 'report_user', passwordEnv: 'TEST_DB_PASSWORD' }),
      factory,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).not.toContain('hunter2');
      expect(result.reason).toContain('<redacted>');
    }
    delete process.env['TEST_DB_PASSWORD'];
  });

  it('still captures tables when index inspection is denied', async () => {
    const { factory } = fakeFactory(
      { 'information_schema.tables': [{ container: 'public', name: 'orders', kind: 'table' }] },
      { failOnQuery: 'pg_catalog.pg_index' },
    );

    const result = await capturePostgresSchema(request(), factory);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshot.tables).toHaveLength(1);
      expect(result.snapshot.indexes).toEqual([]);
    }
  });

  it('reports missing credentials distinctly from a profile error', async () => {
    const result = await capturePostgresSchema(
      request({ integratedSecurity: false, user: 'report_user', passwordEnv: 'DEFINITELY_ABSENT' }),
      () => Promise.reject(new Error('must not be called')),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ERR_DATABASE_CREDENTIALS');
  });

  it('defines every query as a module constant with bound parameters only', () => {
    for (const statement of Object.values(QUERIES)) {
      expect(statement).not.toMatch(/\$\{/);
      expect(statement.trim().startsWith('SELECT')).toBe(true);
    }
  });

  it('documents its session statements rather than leaving them implicit', () => {
    expect(SESSION_STATEMENTS).toContain('BEGIN READ ONLY');
    expect(SESSION_STATEMENTS).toContain('SET LOCAL statement_timeout');
  });
});

describe('PostgresAdapter', () => {
  it('refuses a profile for a different driver', async () => {
    const result = await new PostgresAdapter().captureSchema(request({ driver: 'mysql' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ERR_DATABASE_PROFILE');
  });

  it('exposes its read surface for review', () => {
    expect(PostgresAdapter.catalogueViews).toContain('information_schema.columns');
    expect(PostgresAdapter.catalogueViews).toContain('pg_catalog.pg_index');
  });
});
