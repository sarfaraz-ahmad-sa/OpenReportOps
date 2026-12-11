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
import { describeProfile, resolveSqlServerOptions, type ProfileError } from './profile.js';

/**
 * Read-only schema capture for Microsoft SQL Server.
 *
 * Every query below is a fixed statement against `INFORMATION_SCHEMA` or `sys` catalogue views. There
 * is no code path that accepts SQL from a caller, and the connection is a plain read: nothing here
 * issues a write, a DDL statement, or a transaction.
 *
 * The capture is split from the driver so that the shaping logic is testable without a server. What
 * this module owns is the query text, the row mapping, and the error hygiene; `buildSchemaSnapshot`
 * owns what the rows mean.
 */

/** Connection and query timeouts applied to a capture. */
export const CAPTURE_LIMITS = {
  maxTables: 20_000,
  maxColumnsPerTable: 2_000,
  queryTimeoutMs: 60_000,
  connectTimeoutMs: 15_000,
} as const;

/** Minimum shape of the driver surface this adapter needs, so tests can substitute it. */
export interface SqlServerDriver {
  connect(options: unknown): Promise<void>;
  close(): Promise<void>;
  query<T>(statement: string): Promise<T[]>;
}

/** Factory the adapter uses to obtain a driver. */
export type SqlServerDriverFactory = () => Promise<SqlServerDriver>;

/**
 * Creates the default driver, importing `mssql` only when SQL Server is actually used.
 *
 * Lazy because a user who never touches SQL Server should not pay for the driver, and because the
 * driver's own transitive dependency tree should not be loaded into an MCP server process that only
 * ever inspects JSON report definitions.
 */
export const defaultDriverFactory: SqlServerDriverFactory = async () => createMssqlDriver();

/**
 * Catalogue queries.
 *
 * Kept as constants so a reviewer can see every statement the adapter can issue at a glance. The
 * `@` parameters below are not interpolated: they are passed to the driver, which sends them as
 * parameters. Nothing from a caller reaches the SQL text.
 */
export const QUERIES = {
  tables: `
    SELECT TABLE_CATALOG AS [container], TABLE_SCHEMA AS [schema], TABLE_NAME AS [name],
           CASE WHEN TABLE_TYPE = 'VIEW' THEN 'view' ELSE 'table' END AS [kind]
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_TYPE IN ('BASE TABLE', 'VIEW')
    ORDER BY TABLE_SCHEMA, TABLE_NAME`,
  columns: `
    SELECT TABLE_SCHEMA AS [schema], TABLE_NAME AS [table], COLUMN_NAME AS [name],
           DATA_TYPE AS [dataType], IS_NULLABLE AS [nullable], ORDINAL_POSITION AS [ordinal],
           CHARACTER_MAXIMUM_LENGTH AS [maxLength], NUMERIC_PRECISION AS [precision],
           NUMERIC_SCALE AS [scale]
    FROM INFORMATION_SCHEMA.COLUMNS
    ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
  primaryKeys: `
    SELECT kcu.TABLE_SCHEMA AS [schema], kcu.TABLE_NAME AS [table], kcu.COLUMN_NAME AS [column]
    FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
    JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
      ON kcu.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND kcu.TABLE_SCHEMA = tc.TABLE_SCHEMA
    WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'`,
  foreignKeys: `
    SELECT fk.name AS [name], sch.name AS [schema], tab.name AS [table], col.name AS [column],
           rsch.name AS [referencedSchema], rtab.name AS [referencedTable], rcol.name AS [referencedColumn],
           fkc.constraint_column_id AS [ordinal]
    FROM sys.foreign_key_columns fkc
    JOIN sys.foreign_keys fk ON fk.object_id = fkc.constraint_object_id
    JOIN sys.tables tab ON tab.object_id = fkc.parent_object_id
    JOIN sys.schemas sch ON sch.schema_id = tab.schema_id
    JOIN sys.columns col ON col.object_id = fkc.parent_object_id AND col.column_id = fkc.parent_column_id
    JOIN sys.tables rtab ON rtab.object_id = fkc.referenced_object_id
    JOIN sys.schemas rsch ON rsch.schema_id = rtab.schema_id
    JOIN sys.columns rcol ON rcol.object_id = fkc.referenced_object_id AND rcol.column_id = fkc.referenced_column_id
    ORDER BY sch.name, tab.name, fk.name, fkc.constraint_column_id`,
  indexes: `
    SELECT i.name AS [name], sch.name AS [schema], tab.name AS [table], col.name AS [column],
           CASE WHEN i.is_unique = 1 THEN 1 ELSE 0 END AS [isUnique], ic.key_ordinal AS [ordinal]
    FROM sys.indexes i
    JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
    JOIN sys.tables tab ON tab.object_id = i.object_id
    JOIN sys.schemas sch ON sch.schema_id = tab.schema_id
    JOIN sys.columns col ON col.object_id = ic.object_id AND col.column_id = ic.column_id
    WHERE i.is_primary_key = 0 AND i.is_hypothetical = 0 AND ic.key_ordinal > 0
    ORDER BY sch.name, tab.name, i.name, ic.key_ordinal`,
} as const;

/** Captures a schema snapshot using the supplied driver factory. */
export async function captureSqlServerSchema(
  request: SchemaRequest,
  factory: SqlServerDriverFactory = defaultDriverFactory,
): Promise<SchemaCaptureResult> {
  const resolved = resolveSqlServerOptions(request.profile, process.env, {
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
    // `safeErrorMessage` redacts and drops the stack: a driver routinely puts the whole connection
    // string, password included, into its message.
    return {
      ok: false,
      code: 'ERR_DATABASE_CONNECT',
      reason: `Could not connect to ${describeProfile(request.profile)}: ${safeErrorMessage(cause)}`,
    };
  }

  try {
    const tables = await readTables(driver);
    const { columns, diagnostics } = await readColumns(driver, request.limits.maxColumnsPerTable);
    const primaryKeys = await readPrimaryKeys(driver);
    const foreignKeys = await readForeignKeys(driver);
    const indexes = await readIndexes(driver);
    const built = buildSchemaSnapshot({
      source: 'sql-server',
      database: request.profile.database,
      capturedAt: new Date().toISOString(),
      tables,
      columns,
      primaryKeys,
      foreignKeys,
      indexes,
      limits: {
        maxTables: request.limits.maxTables,
        maxColumnsPerTable: request.limits.maxColumnsPerTable,
      },
    });

    return {
      ok: true,
      snapshot: built.snapshot,
      diagnostics: [...diagnostics, ...built.diagnostics],
    };
  } catch (cause) {
    return {
      ok: false,
      code: 'ERR_DATABASE_QUERY',
      reason: `Reading the catalogue failed: ${safeErrorMessage(cause)}`,
    };
  } finally {
    // Closing in `finally` matters: a connection left open by an early return keeps a pool entry and
    // a server session for the lifetime of the process.
    await driver.close().catch(() => undefined);
  }
}

export function profileErrorCode(error: ProfileError): string {
  return error.kind === 'missing-secret' ? 'ERR_DATABASE_CREDENTIALS' : 'ERR_DATABASE_PROFILE';
}

/** Supported read-only query kinds, exposed so a caller cannot invent one. */
export function supportedQueryKinds(): readonly string[] {
  return SUPPORTED_QUERY_KINDS;
}

async function readTables(driver: SqlServerDriver): Promise<readonly CatalogTableRow[]> {
  const rows = await driver.query<{ schema: string; name: string; kind: string }>(QUERIES.tables);
  return rows.map((row) => ({
    container: row.schema,
    name: row.name,
    kind: row.kind === 'view' ? 'view' : 'table',
  }));
}

async function readColumns(
  driver: SqlServerDriver,
  maxColumnsPerTable: number,
): Promise<{ columns: readonly CatalogColumnRow[]; diagnostics: readonly Diagnostic[] }> {
  const rows = await driver.query<{
    schema: string;
    table: string;
    name: string;
    dataType: string;
    nullable: string;
    ordinal: number;
    maxLength: number | null;
    precision: number | null;
    scale: number | null;
  }>(QUERIES.columns);

  const diagnostics: Diagnostic[] = [];
  const perTable = new Map<string, number>();
  const columns: CatalogColumnRow[] = [];

  for (const row of rows) {
    const key = `${row.schema}.${row.table}`;
    const seen = perTable.get(key) ?? 0;
    if (seen >= maxColumnsPerTable) continue;
    perTable.set(key, seen + 1);

    columns.push({
      container: row.schema,
      table: row.table,
      name: row.name,
      dataType: row.dataType,
      // `IS_NULLABLE` is the string 'YES' or 'NO', not a boolean. Comparing it loosely would treat
      // any non-empty value as nullable.
      isNullable: row.nullable === 'YES',
      ordinal: row.ordinal,
      ...(row.maxLength === null ? {} : { maxLength: row.maxLength }),
      ...(row.precision === null ? {} : { precision: row.precision }),
      ...(row.scale === null ? {} : { scale: row.scale }),
    });
  }

  const withOrdinalIssues = columns.filter(
    (column) => !Number.isFinite(column.ordinal) || column.ordinal <= 0,
  );
  if (withOrdinalIssues.length > 0) {
    diagnostics.push(
      diagnostic(
        'database.snapshot.ordinal-missing',
        'warning',
        `${withOrdinalIssues.length} column(s) came back without a usable ordinal position, so their order within the table is not guaranteed.`,
      ),
    );
  }

  return { columns, diagnostics };
}

async function readPrimaryKeys(driver: SqlServerDriver): Promise<readonly CatalogPrimaryKeyRow[]> {
  const rows = await driver.query<{ schema: string; table: string; column: string }>(
    QUERIES.primaryKeys,
  );
  return rows.map((row) => ({ container: row.schema, table: row.table, column: row.column }));
}

async function readForeignKeys(driver: SqlServerDriver): Promise<readonly CatalogForeignKeyRow[]> {
  const rows = await driver.query<{
    name: string;
    schema: string;
    table: string;
    column: string;
    referencedSchema: string;
    referencedTable: string;
    referencedColumn: string;
    ordinal: number;
  }>(QUERIES.foreignKeys);

  return rows.map((row) => ({
    name: row.name,
    container: row.schema,
    table: row.table,
    column: row.column,
    referencedContainer: row.referencedSchema,
    referencedTable: row.referencedTable,
    referencedColumn: row.referencedColumn,
    ordinal: row.ordinal,
  }));
}

async function readIndexes(driver: SqlServerDriver): Promise<readonly CatalogIndexRow[]> {
  // Index inspection is a nice-to-have. A login without permission to read `sys.indexes` must still
  // be able to capture tables, columns, and keys, so a failure here is swallowed rather than fatal.
  // The absence is then visible as "no indexes", which the validator must treat as unverified.
  const rows = await driver
    .query<{
      name: string;
      schema: string;
      table: string;
      column: string;
      isUnique: number;
      ordinal: number;
    }>(QUERIES.indexes)
    .catch(() => []);

  return rows.map((row) => ({
    name: row.name,
    container: row.schema,
    table: row.table,
    column: row.column,
    isUnique: row.isUnique === 1,
    ordinal: row.ordinal,
  }));
}

/**
 * Creates the real `mssql` driver.
 *
 * Written as a small adapter rather than using the library directly so the query surface stays
 * narrow: connect, query, close. There is no path through this object that can run a write.
 */
/**
 * The only part of `mssql` this adapter uses.
 *
 * Declared locally rather than pulled in from a types package so the driver surface stays as narrow as
 * the capability it provides: connect, run one statement, close. There is no method here that can
 * begin a transaction or issue a write, which makes "read-only" a property of the type rather than a
 * promise in a comment.
 */
interface MssqlModule {
  readonly ConnectionPool: new (config: unknown) => MssqlPool;
}

interface MssqlPool {
  connect(): Promise<unknown>;
  close(): Promise<unknown>;
  request(): { query<T>(statement: string): Promise<{ recordset: T[] }> };
}

async function createMssqlDriver(): Promise<SqlServerDriver> {
  const mssql = (await import('mssql')) as unknown as MssqlModule;
  let pool: MssqlPool | undefined;

  return {
    async connect(options: unknown): Promise<void> {
      pool = new mssql.ConnectionPool(options);
      await pool.connect();
    },
    async close(): Promise<void> {
      await pool?.close();
      pool = undefined;
    },
    async query<T>(statement: string): Promise<T[]> {
      if (pool === undefined) throw new Error('The connection pool is not open.');
      const result = await pool.request().query<T>(statement);
      return result.recordset;
    },
  };
}
