import { diagnostic, type Diagnostic } from '@openreportops/shared';

import type {
  SchemaColumn,
  SchemaForeignKey,
  SchemaIndex,
  SchemaSnapshot,
  SchemaTable,
} from './schema.js';

/**
 * Building a schema snapshot from catalogue rows.
 *
 * Deliberately separate from any driver. Each adapter's job is to run a fixed query and hand back
 * rows; everything that decides what a snapshot *means* — joining columns to tables, resolving
 * primary keys, bounding the result, and reporting what was dropped — happens here, in a pure
 * function with no connection and no driver.
 *
 * The payoff is that the risky part of schema capture (does a column end up on the right table, does
 * a truncated catalogue say so) is testable without a database. A test for the bounding behaviour is
 * a three-line unit test rather than an integration test that needs a fixture server.
 */

/** One row from a table or view catalogue. */
export interface CatalogTableRow {
  /** Schema, database, or catalog name. */
  readonly container: string;
  readonly name: string;
  readonly kind: 'table' | 'view';
}

/** One row from a column catalogue. */
export interface CatalogColumnRow {
  readonly container: string;
  readonly table: string;
  readonly name: string;
  /** Provider-specific type name, kept verbatim so a diff shows what the database says. */
  readonly dataType: string;
  readonly isNullable: boolean;
  readonly ordinal: number;
  readonly maxLength?: number | undefined;
  readonly precision?: number | undefined;
  readonly scale?: number | undefined;
}

/** One row describing a primary key column. */
export interface CatalogPrimaryKeyRow {
  readonly container: string;
  readonly table: string;
  readonly column: string;
}

/** One row from a foreign key catalogue. */
export interface CatalogForeignKeyRow {
  readonly name: string;
  readonly container: string;
  readonly table: string;
  readonly column: string;
  readonly referencedContainer: string;
  readonly referencedTable: string;
  readonly referencedColumn: string;
  /** Ordinal position within the constraint, so composite keys keep their column order. */
  readonly ordinal: number;
}

/** One row from an index catalogue. */
export interface CatalogIndexRow {
  readonly name: string;
  readonly container: string;
  readonly table: string;
  readonly column: string;
  readonly isUnique: boolean;
  readonly ordinal: number;
}

/** Everything a snapshot is built from. */
export interface SnapshotInput {
  readonly source: string;
  readonly database?: string | undefined;
  readonly capturedAt: string;
  readonly tables: readonly CatalogTableRow[];
  readonly columns: readonly CatalogColumnRow[];
  readonly primaryKeys: readonly CatalogPrimaryKeyRow[];
  readonly foreignKeys: readonly CatalogForeignKeyRow[];
  readonly indexes: readonly CatalogIndexRow[];
  readonly limits: {
    readonly maxTables: number;
    readonly maxColumnsPerTable: number;
  };
}

/** A built snapshot, plus what had to be left out. */
export interface SnapshotResult {
  readonly snapshot: SchemaSnapshot;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * Assembles catalogue rows into a snapshot.
 *
 * Ordering is fully deterministic: containers, then tables, then columns by ordinal position. Two
 * captures of the same database therefore produce byte-identical output, which is what lets a
 * snapshot be committed and diffed, and what lets the validator say "nothing changed" with
 * confidence.
 */
export function buildSchemaSnapshot(input: SnapshotInput): SnapshotResult {
  const diagnostics: Diagnostic[] = [];

  const columnsByTable = groupColumns(input.columns);
  const primaryKeys = new Set(
    input.primaryKeys.map((row) => `${key(row.container, row.table)}.${key(row.column)}`),
  );

  const tables: SchemaTable[] = [];
  const sortedTables = [...input.tables].sort(
    (left, right) => compare(left.container, right.container) || compare(left.name, right.name),
  );

  for (const row of sortedTables) {
    if (tables.length >= input.limits.maxTables) {
      const remaining = sortedTables.length - tables.length;
      diagnostics.push(
        diagnostic(
          'database.snapshot.truncated',
          'warning',
          `The catalogue contains ${remaining} more table(s) than the ${input.limits.maxTables} table limit, so they were not captured.`,
          { hint: 'Raise the limit with --max-tables if the report depends on them.' },
        ),
      );
      break;
    }

    const allColumns = columnsByTable.get(key(row.container, row.name)) ?? [];
    const bounded = allColumns.slice(0, input.limits.maxColumnsPerTable);
    if (bounded.length < allColumns.length) {
      diagnostics.push(
        diagnostic(
          'database.snapshot.columns-truncated',
          'warning',
          `Table "${row.name}" has ${allColumns.length} columns, more than the ${input.limits.maxColumnsPerTable} column limit, so the rest were not captured.`,
          { location: `${row.container}.${row.name}` },
        ),
      );
    }

    tables.push({
      container: row.container,
      name: row.name,
      kind: row.kind,
      columns: bounded.map((column): SchemaColumn => ({
        name: column.name,
        dataType: column.dataType,
        isNullable: column.isNullable,
        isPrimaryKey: primaryKeys.has(`${key(row.container, row.name)}.${key(column.name)}`),
        ordinal: column.ordinal,
        ...(column.maxLength === undefined ? {} : { maxLength: column.maxLength }),
        ...(column.precision === undefined ? {} : { precision: column.precision }),
        ...(column.scale === undefined ? {} : { scale: column.scale }),
      })),
    });
  }

  const snapshot: SchemaSnapshot = {
    kind: 'openreportops.schema-snapshot',
    version: 1,
    source: input.source,
    capturedAt: input.capturedAt,
    tables,
    foreignKeys: buildForeignKeys(input.foreignKeys),
    indexes: buildIndexes(input.indexes),
    ...(input.database === undefined ? {} : { database: input.database }),
  };

  // A report that references a table outside the captured set is a normal consequence of a bounded
  // capture, so the count is reported rather than left for the validator to explain.
  const capturedNames = new Set(tables.map((table) => `${key(table.container, table.name)}`));
  const droppedColumns = input.columns.filter(
    (column) => !capturedNames.has(key(column.container, column.table)),
  ).length;
  if (droppedColumns > 0) {
    diagnostics.push(
      diagnostic(
        'database.snapshot.columns-unattributed',
        'info',
        `${droppedColumns} column(s) belong to tables that were not captured, so they do not appear in the snapshot.`,
      ),
    );
  }

  return { snapshot, diagnostics };
}

function buildForeignKeys(rows: readonly CatalogForeignKeyRow[]): readonly SchemaForeignKey[] {
  const grouped = new Map<string, CatalogForeignKeyRow[]>();
  for (const row of rows) {
    const id = `${row.container}.${row.table}.${row.name}`;
    const existing = grouped.get(id);
    if (existing === undefined) grouped.set(id, [row]);
    else existing.push(row);
  }

  return [...grouped.entries()]
    .sort(([left], [right]) => compare(left, right))
    .map(([, group]) => {
      const ordered = [...group].sort((left, right) => left.ordinal - right.ordinal);
      const first = ordered[0]!;
      return {
        name: first.name,
        container: first.container,
        table: first.table,
        columns: ordered.map((row) => row.column),
        referencedContainer: first.referencedContainer,
        referencedTable: first.referencedTable,
        referencedColumns: ordered.map((row) => row.referencedColumn),
      };
    });
}

function buildIndexes(rows: readonly CatalogIndexRow[]): readonly SchemaIndex[] {
  const grouped = new Map<string, CatalogIndexRow[]>();
  for (const row of rows) {
    const id = `${row.container}.${row.table}.${row.name}`;
    const existing = grouped.get(id);
    if (existing === undefined) grouped.set(id, [row]);
    else existing.push(row);
  }

  return [...grouped.entries()]
    .sort(([left], [right]) => compare(left, right))
    .map(([, group]) => {
      const ordered = [...group].sort((left, right) => left.ordinal - right.ordinal);
      const first = ordered[0]!;
      return {
        name: first.name,
        container: first.container,
        table: first.table,
        columns: ordered.map((row) => row.column),
        isUnique: first.isUnique,
      };
    });
}

function groupColumns(rows: readonly CatalogColumnRow[]): Map<string, CatalogColumnRow[]> {
  const grouped = new Map<string, CatalogColumnRow[]>();
  for (const row of rows) {
    const tableKey = key(row.container, row.table);
    const existing = grouped.get(tableKey);
    if (existing === undefined) grouped.set(tableKey, [row]);
    else existing.push(row);
  }

  for (const list of grouped.values()) {
    list.sort((left, right) => left.ordinal - right.ordinal || compare(left.name, right.name));
  }
  return grouped;
}

/** Case-insensitive composite key, because catalogue name casing differs between providers. */
function key(...parts: readonly string[]): string {
  return parts.join('.').toLowerCase();
}

function compare(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
