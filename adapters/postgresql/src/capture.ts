import {
  buildSchemaSnapshot,
  type CatalogColumnRow,
  type CatalogForeignKeyRow,
  type CatalogIndexRow,
  type CatalogPrimaryKeyRow,
  type CatalogTableRow,
  type SchemaCaptureResult,
  type SchemaRequest,
} from '@openreportops/core';
import { diagnostic, safeErrorMessage, type Diagnostic } from '@openreportops/shared';

import { SUPPORTED_QUERY_KINDS } from './capabilities.js';
import { describeProfile, resolvePostgresOptions, type ProfileError } from './profile.js';

/**
 * Read-only schema capture for PostgreSQL.
 *
 * Every statement is a fixed query against `information_schema` and `pg_catalog`. There is no code path
 * that accepts SQL from a caller.
 *
 * Two PostgreSQL-specific choices are worth stating:
 *
 * * Columns are read from `information_schema.columns` because it is portable and stable across
 *   versions, while primary keys, foreign keys, and indexes come from `pg_catalog`, which reports the
 *   column order within a composite key and the index's uniqueness — neither of which
 *   `information_schema` exposes usefully.
 * * The whole capture runs inside a `READ ONLY` transaction with a statement timeout. That makes
 *   "read-only" a property the *server* enforces rather than a promise this code makes.
 */

/** Default bounds applied to a capture. */
export const CAPTURE_LIMITS = {
  maxTables: 20_000,
  maxColumnsPerTable: 2_000,
  queryTimeoutMs: 60_000,
  connectTimeoutMs: 15_000,
} as const;

/** Minimum driver surface this adapter needs, so tests can substitute it. */
export interface PostgresDriver {
  connect(options: unknown): Promise<void>;
  close(): Promise<void>;
  query<T>(statement: string, parameters: readonly unknown[]): Promise<T[]>;
}

export type PostgresDriverFactory = () => Promise<PostgresDriver>;

/** Creates the default driver, importing `pg` only when PostgreSQL is actually used. */
export const defaultDriverFactory: PostgresDriverFactory = async () => createPostgresDriver();

/**
 * Catalogue queries.
 *
 * Fixed text, listed together so the read surface can be reviewed in one place. The `$1` placeholders
 * are driver parameters rather than interpolated values: nothing from a caller reaches the SQL text.
 */
export const QUERIES = {
  tables: `
    SELECT table_schema AS container, table_name AS name,
           CASE WHEN table_type = 'VIEW' THEN 'view' ELSE 'table' END AS kind
    FROM information_schema.tables
    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
      AND table_type IN ('BASE TABLE', 'VIEW')
    ORDER BY table_schema, table_name`,
  columns: `
    SELECT table_schema AS container, table_name AS "table", column_name AS name,
           data_type AS "dataType", is_nullable AS nullable, ordinal_position AS ordinal,
           character_maximum_length AS "maxLength", numeric_precision AS precision,
           numeric_scale AS scale
    FROM information_schema.columns
    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY table_schema, table_name, ordinal_position`,
  primaryKeys: `
    SELECT n.nspname AS container, c.relname AS "table", a.attname AS "column", k.ordinality AS ordinal
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ordinality) ON true
    JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
    WHERE con.contype = 'p'
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    ORDER BY n.nspname, c.relname, k.ordinality`,
  foreignKeys: `
    SELECT con.conname AS name, n.nspname AS container, c.relname AS "table", a.attname AS "column",
           rn.nspname AS "referencedContainer", rc.relname AS "referencedTable",
           ra.attname AS "referencedColumn", k.ordinality AS ordinal
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_class rc ON rc.oid = con.confrelid
    JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
    JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ordinality) ON true
    JOIN LATERAL unnest(con.confkey) WITH ORDINALITY AS rk(attnum, ordinality)
      ON rk.ordinality = k.ordinality
    JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
    JOIN pg_catalog.pg_attribute ra ON ra.attrelid = con.confrelid AND ra.attnum = rk.attnum
    WHERE con.contype = 'f'
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    ORDER BY n.nspname, c.relname, con.conname, k.ordinality`,
  indexes: `
    SELECT ic.relname AS name, n.nspname AS container, tc.relname AS "table",
           a.attname AS "column", CASE WHEN i.indisunique THEN 1 ELSE 0 END AS "isUnique",
           k.ordinality AS ordinal
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class tc ON tc.oid = i.indrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = tc.relnamespace
    JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
    JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ordinality) ON true
    JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE NOT i.indisprimary
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    ORDER BY n.nspname, tc.relname, ic.relname, k.ordinality`,
} as const;

export async function capturePostgresSchema(
  request: SchemaRequest,
  factory: PostgresDriverFactory = defaultDriverFactory,
): Promise<SchemaCaptureResult> {
  const resolved = resolvePostgresOptions(request.profile, process.env, {
    connectTimeoutMs: request.limits.queryTimeoutMs,
    queryTimeoutMs: request.limits.queryTimeoutMs,
  });

  if (!resolved.ok) {
    return { ok: false, code: profileErrorCode(resolved.error), reason: resolved.error.message };
  }

  const driver = await factory();

  try {
    await driver.connect(resolved.options);
  } catch (cause) {
    // `safeErrorMessage` redacts and drops the stack: a driver routinely echoes the connection
    // options, password included, into its message.
    return {
      ok: false,
      code: 'ERR_DATABASE_CONNECT',
      reason: `Could not connect to ${describeProfile(request.profile)}: ${safeErrorMessage(cause)}`,
    };
  }

  try {
    // A read-only transaction makes the guarantee enforceable by the server, so a mistake in this code
    // could not write even if it tried. The statement timeout bounds the whole capture.
    await driver.query('BEGIN READ ONLY', []);
    await driver.query('SET LOCAL statement_timeout = $1', [resolved.options.statementTimeoutMs]);

    const tables = await readTables(driver);
    const { columns, diagnostics } = await readColumns(driver, request.limits.maxColumnsPerTable);
    const built = buildSchemaSnapshot({
      source: 'postgresql',
      database: request.profile.database,
      capturedAt: new Date().toISOString(),
      tables,
      columns,
      primaryKeys: await readPrimaryKeys(driver),
      foreignKeys: await readForeignKeys(driver),
      indexes: await readIndexes(driver),
      limits: {
        maxTables: request.limits.maxTables,
        maxColumnsPerTable: request.limits.maxColumnsPerTable,
      },
    });

    await driver.query('COMMIT', []);
    return {
      ok: true,
      snapshot: built.snapshot,
      diagnostics: [...diagnostics, ...built.diagnostics],
    };
  } catch (cause) {
    // The transaction is rolled back explicitly rather than left to the connection close, so the pool
    // does not hand a poisoned session to the next caller.
    await driver.query('ROLLBACK', []).catch(() => undefined);
    return {
      ok: false,
      code: 'ERR_DATABASE_QUERY',
      reason: `Reading the catalogue failed: ${safeErrorMessage(cause)}`,
    };
  } finally {
    await driver.close().catch(() => undefined);
  }
}

export function profileErrorCode(error: ProfileError): string {
  return error.kind === 'missing-secret' ? 'ERR_DATABASE_CREDENTIALS' : 'ERR_DATABASE_PROFILE';
}

export function supportedQueryKinds(): readonly string[] {
  return SUPPORTED_QUERY_KINDS;
}

async function readTables(driver: PostgresDriver): Promise<readonly CatalogTableRow[]> {
  const rows = await driver.query<{ container: string; name: string; kind: string }>(
    QUERIES.tables,
    [],
  );
  return rows.map((row) => ({
    container: row.container,
    name: row.name,
    kind: row.kind === 'view' ? 'view' : 'table',
  }));
}

async function readColumns(
  driver: PostgresDriver,
  maxColumnsPerTable: number,
): Promise<{ columns: readonly CatalogColumnRow[]; diagnostics: readonly Diagnostic[] }> {
  const rows = await driver.query<{
    container: string;
    table: string;
    name: string;
    dataType: string;
    nullable: string;
    ordinal: number;
    maxLength: number | null;
    precision: number | null;
    scale: number | null;
  }>(QUERIES.columns, []);

  const diagnostics: Diagnostic[] = [];
  const perTable = new Map<string, number>();
  const columns: CatalogColumnRow[] = [];

  for (const row of rows) {
    const key = `${row.container}.${row.table}`;
    const seen = perTable.get(key) ?? 0;
    if (seen >= maxColumnsPerTable) continue;
    perTable.set(key, seen + 1);

    columns.push({
      container: row.container,
      table: row.table,
      name: row.name,
      dataType: row.dataType,
      // `is_nullable` is the string 'YES' or 'NO', not a boolean.
      isNullable: row.nullable === 'YES',
      ordinal: row.ordinal,
      ...(row.maxLength === null ? {} : { maxLength: row.maxLength }),
      ...(row.precision === null ? {} : { precision: row.precision }),
      ...(row.scale === null ? {} : { scale: row.scale }),
    });
  }

  const invalid = columns.filter(
    (column) => !Number.isFinite(column.ordinal) || column.ordinal <= 0,
  );
  if (invalid.length > 0) {
    diagnostics.push(
      diagnostic(
        'database.snapshot.ordinal-missing',
        'warning',
        `${invalid.length} column(s) came back without a usable ordinal position, so their order within the table is not guaranteed.`,
      ),
    );
  }

  return { columns, diagnostics };
}

async function readPrimaryKeys(driver: PostgresDriver): Promise<readonly CatalogPrimaryKeyRow[]> {
  const rows = await driver.query<{ container: string; table: string; column: string }>(
    QUERIES.primaryKeys,
    [],
  );
  return rows.map((row) => ({ container: row.container, table: row.table, column: row.column }));
}

async function readForeignKeys(driver: PostgresDriver): Promise<readonly CatalogForeignKeyRow[]> {
  const rows = await driver.query<{
    name: string;
    container: string;
    table: string;
    column: string;
    referencedContainer: string;
    referencedTable: string;
    referencedColumn: string;
    ordinal: number;
  }>(QUERIES.foreignKeys, []);

  return rows.map((row) => ({
    name: row.name,
    container: row.container,
    table: row.table,
    column: row.column,
    referencedContainer: row.referencedContainer,
    referencedTable: row.referencedTable,
    referencedColumn: row.referencedColumn,
    ordinal: row.ordinal,
  }));
}

async function readIndexes(driver: PostgresDriver): Promise<readonly CatalogIndexRow[]> {
  // A restricted role can be denied access to `pg_catalog.pg_index`. A failure here must not fail the
  // capture: tables and columns are what validation needs most. The absence then shows as "no
  // indexes", which the validator treats as unverified rather than as "there are none".
  const rows = await driver
    .query<{
      name: string;
      container: string;
      table: string;
      column: string;
      isUnique: number;
      ordinal: number;
    }>(QUERIES.indexes, [])
    .catch(() => []);

  return rows.map((row) => ({
    name: row.name,
    container: row.container,
    table: row.table,
    column: row.column,
    isUnique: row.isUnique === 1,
    ordinal: row.ordinal,
  }));
}

/** The only part of `pg` this adapter uses. */
interface PgModule {
  readonly Client: new (options: unknown) => PgClient;
}

interface PgClient {
  connect(): Promise<unknown>;
  end(): Promise<unknown>;
  query<T>(statement: string, values: readonly unknown[]): Promise<{ rows: T[] }>;
}

async function createPostgresDriver(): Promise<PostgresDriver> {
  const pg = (await import('pg')) as unknown as PgModule;
  let client: PgClient | undefined;

  return {
    async connect(options: unknown): Promise<void> {
      client = new pg.Client(options);
      await client.connect();
    },
    async close(): Promise<void> {
      await client?.end();
      client = undefined;
    },
    async query<T>(statement: string, parameters: readonly unknown[]): Promise<T[]> {
      if (client === undefined) throw new Error('The connection is not open.');
      // `values` are bound by the driver, so no caller value is ever concatenated into the statement.
      const result = await client.query<T>(statement, parameters);
      return result.rows;
    },
  };
}
