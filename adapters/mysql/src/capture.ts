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
import { describeProfile, resolveMysqlOptions, type ProfileError } from './profile.js';

/**
 * Read-only schema capture for MySQL and MariaDB.
 *
 * Every statement is a fixed query against `information_schema` or `SHOW`. There is no code path that
 * accepts SQL from a caller, and `multipleStatements` is disabled in the connection options, so even a
 * statement that somehow contained a second one could not run it.
 *
 * Unlike SQL Server, MySQL reports the current database in `TABLE_SCHEMA` only when the query is
 * constrained to it, so the table and column queries are scoped to the profile's database and the
 * catalogue is read for that database alone.
 */

/** Default bounds applied to a capture. */
export const CAPTURE_LIMITS = {
  maxTables: 20_000,
  maxColumnsPerTable: 2_000,
  queryTimeoutMs: 60_000,
  connectTimeoutMs: 15_000,
} as const;

/** Minimum driver surface this adapter needs, so tests can substitute it. */
export interface MysqlDriver {
  connect(options: unknown): Promise<void>;
  close(): Promise<void>;
  query<T>(statement: string, parameters: readonly unknown[]): Promise<T[]>;
}

export type MysqlDriverFactory = () => Promise<MysqlDriver>;

/**
 * Creates the default driver, importing `mysql2` only when MySQL is actually used.
 *
 * The promise API is selected explicitly, and `multipleStatements` is refused by the connection
 * options, so this object cannot run a second statement appended to the first.
 */
export const defaultDriverFactory: MysqlDriverFactory = async () => createMysqlDriver();

/**
 * Catalogue queries.
 *
 * Fixed text, listed together so the read surface can be reviewed in one place. The `?` placeholders
 * are driver parameters, not interpolated values: nothing from a caller reaches the SQL text.
 */
export const QUERIES = {
  tables: `
    SELECT TABLE_SCHEMA AS \`container\`, TABLE_NAME AS \`name\`,
           CASE WHEN TABLE_TYPE = 'VIEW' THEN 'view' ELSE 'table' END AS \`kind\`
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = ?
    ORDER BY TABLE_SCHEMA, TABLE_NAME`,
  columns: `
    SELECT TABLE_SCHEMA AS \`container\`, TABLE_NAME AS \`table\`, COLUMN_NAME AS \`name\`,
           DATA_TYPE AS \`dataType\`, IS_NULLABLE AS \`nullable\`, ORDINAL_POSITION AS \`ordinal\`,
           CHARACTER_MAXIMUM_LENGTH AS \`maxLength\`, NUMERIC_PRECISION AS \`precision\`,
           NUMERIC_SCALE AS \`scale\`
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = ?
    ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
  primaryKeys: `
    SELECT TABLE_SCHEMA AS \`container\`, TABLE_NAME AS \`table\`, COLUMN_NAME AS \`column\`
    FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = ? AND CONSTRAINT_NAME = 'PRIMARY'`,
  foreignKeys: `
    SELECT CONSTRAINT_NAME AS \`name\`, TABLE_SCHEMA AS \`container\`, TABLE_NAME AS \`table\`,
           COLUMN_NAME AS \`column\`, REFERENCED_TABLE_SCHEMA AS \`referencedContainer\`,
           REFERENCED_TABLE_NAME AS \`referencedTable\`, REFERENCED_COLUMN_NAME AS \`referencedColumn\`,
           ORDINAL_POSITION AS \`ordinal\`
    FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
    ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
  indexes: `
    SELECT INDEX_NAME AS \`name\`, TABLE_SCHEMA AS \`container\`, TABLE_NAME AS \`table\`,
           COLUMN_NAME AS \`column\`, CASE WHEN NON_UNIQUE = 0 THEN 1 ELSE 0 END AS \`isUnique\`,
           SEQ_IN_INDEX AS \`ordinal\`
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = ? AND INDEX_NAME <> 'PRIMARY'
    ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
} as const;

export async function captureMysqlSchema(
  request: SchemaRequest,
  factory: MysqlDriverFactory = defaultDriverFactory,
): Promise<SchemaCaptureResult> {
  const resolved = resolveMysqlOptions(request.profile, process.env, {
    connectTimeoutMs: request.limits.queryTimeoutMs,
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

  const database = resolved.options.database;

  try {
    const tables = await readTables(driver, database);
    const { columns, diagnostics } = await readColumns(
      driver,
      database,
      request.limits.maxColumnsPerTable,
    );
    const built = buildSchemaSnapshot({
      source: 'mysql',
      database,
      capturedAt: new Date().toISOString(),
      tables,
      columns,
      primaryKeys: await readPrimaryKeys(driver, database),
      foreignKeys: await readForeignKeys(driver, database),
      indexes: await readIndexes(driver, database),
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
    // Closing in `finally` matters: an early return would otherwise leave a server session open.
    await driver.close().catch(() => undefined);
  }
}

export function profileErrorCode(error: ProfileError): string {
  return error.kind === 'missing-secret' ? 'ERR_DATABASE_CREDENTIALS' : 'ERR_DATABASE_PROFILE';
}

export function supportedQueryKinds(): readonly string[] {
  return SUPPORTED_QUERY_KINDS;
}

async function readTables(
  driver: MysqlDriver,
  database: string,
): Promise<readonly CatalogTableRow[]> {
  const rows = await driver.query<{ container: string; name: string; kind: string }>(
    QUERIES.tables,
    [database],
  );
  return rows.map((row) => ({
    container: row.container,
    name: row.name,
    kind: row.kind === 'view' ? 'view' : 'table',
  }));
}

async function readColumns(
  driver: MysqlDriver,
  database: string,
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
  }>(QUERIES.columns, [database]);

  const diagnostics: Diagnostic[] = [];
  const perTable = new Map<string, number>();
  const columns: CatalogColumnRow[] = [];

  for (const row of rows) {
    const seen = perTable.get(row.table) ?? 0;
    if (seen >= maxColumnsPerTable) continue;
    perTable.set(row.table, seen + 1);

    columns.push({
      container: row.container,
      table: row.table,
      name: row.name,
      dataType: row.dataType,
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

async function readPrimaryKeys(
  driver: MysqlDriver,
  database: string,
): Promise<readonly CatalogPrimaryKeyRow[]> {
  const rows = await driver.query<{ container: string; table: string; column: string }>(
    QUERIES.primaryKeys,
    [database],
  );
  return rows.map((row) => ({ container: row.container, table: row.table, column: row.column }));
}

async function readForeignKeys(
  driver: MysqlDriver,
  database: string,
): Promise<readonly CatalogForeignKeyRow[]> {
  const rows = await driver.query<{
    name: string;
    container: string;
    table: string;
    column: string;
    referencedContainer: string;
    referencedTable: string;
    referencedColumn: string;
    ordinal: number;
  }>(QUERIES.foreignKeys, [database]);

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

async function readIndexes(
  driver: MysqlDriver,
  database: string,
): Promise<readonly CatalogIndexRow[]> {
  // Reading `information_schema.STATISTICS` needs no extra grant on MySQL, but a restricted
  // MariaDB deployment can deny it. A failure is swallowed so tables and columns still capture;
  // the absence then shows as "no indexes", which the validator must treat as unverified.
  const rows = await driver
    .query<{
      name: string;
      container: string;
      table: string;
      column: string;
      isUnique: number;
      ordinal: number;
    }>(QUERIES.indexes, [database])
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

/** The only part of `mysql2` this adapter uses. */
interface Mysql2Module {
  readonly createConnection: (options: unknown) => {
    connect(): Promise<unknown>;
    end(): Promise<unknown>;
    query<T>(options: { sql: string; values: readonly unknown[] }): Promise<[T[], unknown]>;
  };
}

async function createMysqlDriver(): Promise<MysqlDriver> {
  const mysql = (await import('mysql2/promise')) as unknown as Mysql2Module;
  let connection: ReturnType<Mysql2Module['createConnection']> | undefined;

  return {
    async connect(options: unknown): Promise<void> {
      connection = mysql.createConnection(options);
      await connection.connect();

      // Bound the query time at the server. `mysql2` has no per-query timeout, so this is the
      // documented mechanism. It changes session state, never data, and is skipped silently on a
      // server that does not recognise the variable, because failing the whole capture over an
      // optional guard would be worse than proceeding without it.
      await connection
        .query({
          sql: 'SET SESSION max_execution_time = ?',
          values: [CAPTURE_LIMITS.queryTimeoutMs],
        })
        .catch(() => undefined);
    },
    async close(): Promise<void> {
      await connection?.end();
      connection = undefined;
    },
    async query<T>(statement: string, parameters: readonly unknown[]): Promise<T[]> {
      if (connection === undefined) throw new Error('The connection is not open.');
      // `values` are bound by the driver, so no caller value is ever concatenated into the statement.
      const [rows] = await connection.query<T>({ sql: statement, values: parameters });
      return rows;
    },
  };
}
