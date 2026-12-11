import { describe, expect, it } from 'vitest';

import type {
  CatalogColumnRow,
  CatalogForeignKeyRow,
  CatalogIndexRow,
  CatalogPrimaryKeyRow,
  CatalogTableRow,
} from './schema-build.js';
import { buildSchemaSnapshot } from './schema-build.js';

/**
 * The snapshot builder is a pure function, which is the point: everything risky about schema capture
 * is testable here without a database, a driver, or a network. An adapter's job is then only to run a
 * fixed query and hand back rows.
 */

function input(overrides: Partial<Parameters<typeof buildSchemaSnapshot>[0]> = {}) {
  return {
    source: 'sql-server',
    database: 'Retail',
    capturedAt: '2026-01-01T00:00:00.000Z',
    tables: [] as readonly CatalogTableRow[],
    columns: [] as readonly CatalogColumnRow[],
    primaryKeys: [] as readonly CatalogPrimaryKeyRow[],
    foreignKeys: [] as readonly CatalogForeignKeyRow[],
    indexes: [] as readonly CatalogIndexRow[],
    limits: { maxTables: 100, maxColumnsPerTable: 50 },
    ...overrides,
  };
}

const column = (
  table: string,
  name: string,
  ordinal: number,
  dataType = 'int',
  container = 'dbo',
): CatalogColumnRow => ({
  container,
  table,
  name,
  dataType,
  isNullable: true,
  ordinal,
});

describe('buildSchemaSnapshot', () => {
  it('attaches columns to their own table and orders them by ordinal', () => {
    const { snapshot } = buildSchemaSnapshot(
      input({
        tables: [
          { container: 'dbo', name: 'Orders', kind: 'table' },
          { container: 'dbo', name: 'Customers', kind: 'table' },
        ],
        // Deliberately out of order, and interleaved across tables.
        columns: [
          column('Orders', 'Total', 3, 'decimal'),
          column('Customers', 'Name', 2),
          column('Orders', 'OrderId', 1),
          column('Customers', 'Id', 1),
        ],
      }),
    );

    expect(snapshot.tables.map((table) => table.name)).toEqual(['Customers', 'Orders']);
    expect(snapshot.tables[1]?.columns.map((entry) => entry.name)).toEqual(['OrderId', 'Total']);
    // Each table must have only its own columns; a naive flat map would attach all four to both.
    expect(snapshot.tables[0]?.columns).toHaveLength(2);
  });

  it('marks primary key columns and leaves others unmarked', () => {
    const { snapshot } = buildSchemaSnapshot(
      input({
        tables: [{ container: 'dbo', name: 'Orders', kind: 'table' }],
        columns: [column('Orders', 'OrderId', 1), column('Orders', 'Notes', 2)],
        primaryKeys: [{ container: 'dbo', table: 'Orders', column: 'OrderId' }],
      }),
    );

    const columns = snapshot.tables[0]?.columns ?? [];
    expect(columns.find((entry) => entry.name === 'OrderId')?.isPrimaryKey).toBe(true);
    expect(columns.find((entry) => entry.name === 'Notes')?.isPrimaryKey).toBe(false);
  });

  it('matches names case-insensitively, because catalogue casing differs by provider', () => {
    const { snapshot } = buildSchemaSnapshot(
      input({
        tables: [{ container: 'PUBLIC', name: 'ORDERS', kind: 'table' }],
        columns: [{ ...column('orders', 'orderid', 1, 'int', 'public'), isNullable: false }],
        primaryKeys: [{ container: 'public', table: 'orders', column: 'ORDERID' }],
      }),
    );

    const columns = snapshot.tables[0]?.columns ?? [];
    expect(columns).toHaveLength(1);
    expect(columns[0]?.isPrimaryKey).toBe(true);
  });

  it('carries type detail only when the catalogue supplied it', () => {
    const { snapshot } = buildSchemaSnapshot(
      input({
        tables: [{ container: 'dbo', name: 'Orders', kind: 'table' }],
        columns: [
          { ...column('Orders', 'Notes', 1, 'nvarchar'), maxLength: 200 },
          column('Orders', 'Total', 2, 'decimal'),
        ],
      }),
    );

    const notes = snapshot.tables[0]?.columns[0];
    const total = snapshot.tables[0]?.columns[1];
    expect(notes?.maxLength).toBe(200);
    // Absent, not zero: reporting 0 would be a different claim than "not reported".
    expect(total).not.toHaveProperty('maxLength');
  });

  it('is byte-identical for the same catalogue regardless of row order', () => {
    const tables = [
      { container: 'dbo', name: 'Orders', kind: 'table' as const },
      { container: 'dbo', name: 'Customers', kind: 'table' as const },
    ];
    const columns = [column('Orders', 'A', 1), column('Customers', 'B', 1)];

    const first = buildSchemaSnapshot(input({ tables, columns }));
    const second = buildSchemaSnapshot(
      input({ tables: [...tables].reverse(), columns: [...columns].reverse() }),
    );

    expect(JSON.stringify(second.snapshot)).toBe(JSON.stringify(first.snapshot));
  });

  it('groups a composite foreign key back into one constraint with column order preserved', () => {
    const keyRows: CatalogForeignKeyRow[] = [
      {
        name: 'FK_Line_Order',
        container: 'dbo',
        table: 'OrderLines',
        column: 'OrderId',
        referencedContainer: 'dbo',
        referencedTable: 'Orders',
        referencedColumn: 'OrderId',
        ordinal: 2,
      },
      {
        name: 'FK_Line_Order',
        container: 'dbo',
        table: 'OrderLines',
        column: 'OrderId2',
        referencedContainer: 'dbo',
        referencedTable: 'Orders',
        referencedColumn: 'OrderId2',
        ordinal: 1,
      },
    ];

    const { snapshot } = buildSchemaSnapshot(input({ foreignKeys: keyRows }));

    expect(snapshot.foreignKeys).toHaveLength(1);
    // Ordinal 1 must come first, so the column pairing stays correct.
    expect(snapshot.foreignKeys[0]?.columns).toEqual(['OrderId2', 'OrderId']);
    expect(snapshot.foreignKeys[0]?.referencedColumns).toEqual(['OrderId2', 'OrderId']);
  });

  it('groups a composite index and records uniqueness', () => {
    const indexRows: CatalogIndexRow[] = [
      {
        name: 'IX_Orders',
        container: 'dbo',
        table: 'Orders',
        column: 'B',
        isUnique: true,
        ordinal: 2,
      },
      {
        name: 'IX_Orders',
        container: 'dbo',
        table: 'Orders',
        column: 'A',
        isUnique: true,
        ordinal: 1,
      },
    ];

    const { snapshot } = buildSchemaSnapshot(input({ indexes: indexRows }));

    expect(snapshot.indexes).toHaveLength(1);
    expect(snapshot.indexes[0]?.columns).toEqual(['A', 'B']);
    expect(snapshot.indexes[0]?.isUnique).toBe(true);
  });

  it('reports a truncated catalogue rather than silently dropping tables', () => {
    const tables: CatalogTableRow[] = Array.from({ length: 5 }, (_, index) => ({
      container: 'dbo',
      name: `Table${index}`,
      kind: 'table' as const,
    }));

    const { snapshot, diagnostics } = buildSchemaSnapshot(
      input({ tables, limits: { maxTables: 2, maxColumnsPerTable: 50 } }),
    );

    expect(snapshot.tables).toHaveLength(2);
    const truncated = diagnostics.find((entry) => entry.code === 'database.snapshot.truncated');
    expect(truncated?.severity).toBe('warning');
    // The count matters: "3 more" tells a user whether raising the limit is worth it.
    expect(truncated?.message).toMatch(/3 more table/);
  });

  it('reports per-table column truncation and names the table', () => {
    const { snapshot, diagnostics } = buildSchemaSnapshot(
      input({
        tables: [{ container: 'dbo', name: 'Wide', kind: 'table' }],
        columns: [column('Wide', 'A', 1), column('Wide', 'B', 2), column('Wide', 'C', 3)],
        limits: { maxTables: 100, maxColumnsPerTable: 2 },
      }),
    );

    expect(snapshot.tables[0]?.columns).toHaveLength(2);
    const truncated = diagnostics.find(
      (entry) => entry.code === 'database.snapshot.columns-truncated',
    );
    expect(truncated?.location).toBe('dbo.Wide');
    expect(truncated?.message).toMatch(/3 columns/);
  });

  it('explains columns whose table was not captured', () => {
    const { diagnostics } = buildSchemaSnapshot(
      input({
        tables: [{ container: 'dbo', name: 'Orders', kind: 'table' }],
        columns: [column('Orders', 'Id', 1), column('Other', 'X', 1)],
      }),
    );

    const orphaned = diagnostics.find(
      (entry) => entry.code === 'database.snapshot.columns-unattributed',
    );
    expect(orphaned?.message).toMatch(/1 column/);
  });

  it('produces a snapshot that states its own kind and version', () => {
    const { snapshot } = buildSchemaSnapshot(input());
    expect(snapshot.kind).toBe('openreportops.schema-snapshot');
    expect(snapshot.version).toBe(1);
    expect(snapshot.source).toBe('sql-server');
    expect(snapshot.database).toBe('Retail');
  });

  it('contains no credential-shaped field anywhere in the output', () => {
    const { snapshot } = buildSchemaSnapshot(
      input({
        tables: [{ container: 'dbo', name: 'Orders', kind: 'table' }],
        columns: [column('Orders', 'Id', 1)],
      }),
    );

    const serialized = JSON.stringify(snapshot).toLowerCase();
    for (const forbidden of ['password', 'connectionstring', 'user id', 'pwd', 'secret']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('reports a view as a view, so a validator can treat it differently from a table', () => {
    const { snapshot } = buildSchemaSnapshot(
      input({ tables: [{ container: 'dbo', name: 'vActive', kind: 'view' }] }),
    );
    expect(snapshot.tables[0]?.kind).toBe('view');
  });
});
