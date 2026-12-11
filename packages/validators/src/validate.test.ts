import { describe, expect, it } from 'vitest';

import type { ReportDefinition, SchemaSnapshot, SchemaTable } from '@openreportops/core';

import {
  checkDataTypes,
  checkStructuralIntegrity,
  checkUnusedParameters,
  validateReport,
} from './validate.js';

/**
 * Validation must never overstate what it checked. These tests are as much about that claim as about
 * the findings themselves: several assert that a check which *could not* run is reported as not run.
 */

function definition(overrides: Partial<ReportDefinition> = {}): ReportDefinition {
  return {
    name: 'Sales Summary',
    format: 'openreportops.report-definition',
    formatVersion: '1.0',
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
      sourcePath: 'sales.json',
      sourceFormat: 'openreportops.report-definition',
      analyzedAt: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

function table(name: string, columns: readonly string[], container = 'dbo'): SchemaTable {
  return {
    container,
    name,
    kind: 'table',
    columns: columns.map((column, index) => ({
      name: column,
      dataType: 'int',
      isNullable: true,
      isPrimaryKey: index === 0,
      ordinal: index + 1,
    })),
  };
}

function snapshot(tables: readonly SchemaTable[]): SchemaSnapshot {
  return {
    kind: 'openreportops.schema-snapshot',
    version: 1,
    source: 'sql-server',
    database: 'Retail',
    capturedAt: '2026-01-01T00:00:00.000Z',
    tables,
    foreignKeys: [],
    indexes: [],
  };
}

describe('scope reporting', () => {
  it('reports database checks as not performed when there is no schema', () => {
    const result = validateReport({ definition: definition(), path: 'sales.json' });

    // This is the central guarantee: "no errors" must not be read as "the database was checked".
    expect(result.scope.checkedMissingTables).toBe(false);
    expect(result.scope.checkedMissingColumns).toBe(false);
    expect(result.scope.schemaSources).toEqual([]);
  });

  it('reports database checks as performed only when a schema was supplied', () => {
    const result = validateReport({
      definition: definition(),
      path: 'sales.json',
      schema: snapshot([table('Orders', ['OrderId'])]),
    });

    expect(result.scope.checkedMissingTables).toBe(true);
    expect(result.scope.checkedMissingColumns).toBe(true);
    // The source is named, never a connection string.
    expect(result.scope.schemaSources).toEqual(['sql-server']);
  });
});

describe('structural integrity', () => {
  it('reports an object bound to something the report does not define', () => {
    const found = checkStructuralIntegrity(
      definition({
        objects: [
          {
            name: 'Total1',
            kind: 'formula',
            section: 'Detail',
            boundTo: 'Ghost',
            confidence: 'exact',
          },
        ],
      }),
    );
    expect(found.map((entry) => entry.code)).toContain('report.object.binding-unknown');
    expect(found[0]?.severity).toBe('warning');
  });

  it('does not treat an aggregate rendering as an unknown field', () => {
    const found = checkStructuralIntegrity(
      definition({
        sections: [{ name: 'GroupFooter1', kind: 'group-footer', fields: ['SumOfNetTotal'] }],
      }),
    );
    expect(found).toEqual([]);
  });

  it('flags a section rendering a probable typo as informational, not as an error', () => {
    const found = checkStructuralIntegrity(
      definition({
        fields: [{ name: 'Quantity', dataType: 'number', confidence: 'exact' }],
        sections: [{ name: 'Detail', kind: 'detail', fields: ['Quantiy'] }],
      }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('info');
  });

  it('ignores object placement when the source never declared objects', () => {
    // Reporting a placement problem here would be reading absent data as faulty data.
    const found = checkStructuralIntegrity(
      definition({
        coverage: { ...definition().coverage, objects: false },
        objects: [{ name: 'X', kind: 'text', section: 'NoSuchSection', confidence: 'exact' }],
      }),
    );
    expect(found.map((entry) => entry.code)).not.toContain('report.object.section-unknown');
  });

  it('reports a subreport that nothing places in a section', () => {
    const found = checkStructuralIntegrity(
      definition({
        subreports: [{ name: 'Address', target: './a.json', linkFields: [], confidence: 'exact' }],
      }),
    );
    expect(found.map((entry) => entry.code)).toContain('report.subreport.not-placed');
  });
});

describe('reference checks against a schema', () => {
  const ordersReference = {
    id: 'database-table:dbo.orders.orderid@fields',
    kind: 'database-table' as const,
    raw: 'dbo.Orders.OrderId',
    name: 'dbo.orders.orderid',
    table: 'dbo.Orders',
    column: 'OrderId',
    origin: 'fields',
    confidence: 'exact' as const,
  };

  it('accepts a column that exists', () => {
    const result = validateReport({
      definition: definition({ references: [ordersReference] }),
      path: 'sales.json',
      schema: snapshot([table('Orders', ['OrderId', 'Total'])]),
    });
    expect(result.summary.errors).toBe(0);
  });

  it('reports a column the schema does not have, and lists what it does have', () => {
    const result = validateReport({
      definition: definition({ references: [ordersReference] }),
      path: 'sales.json',
      schema: snapshot([table('Orders', ['Total', 'CustomerId'])]),
    });

    const finding = result.diagnostics.find(
      (entry) => entry.code === 'report.reference.column-missing',
    );
    expect(finding?.severity).toBe('error');
    expect(finding?.message).toContain('OrderId');
    // A list of available columns turns a dead end into something actionable.
    expect(finding?.hint).toContain('Total');
  });

  it('reports a missing table rather than a missing column', () => {
    const result = validateReport({
      definition: definition({ references: [ordersReference] }),
      path: 'sales.json',
      schema: snapshot([table('Customers', ['Id'])]),
    });

    expect(result.diagnostics.map((entry) => entry.code)).toContain(
      'report.reference.table-missing',
    );
    expect(result.diagnostics.map((entry) => entry.code)).not.toContain(
      'report.reference.column-missing',
    );
  });

  it('reports an ambiguous bare table name rather than guessing a schema', () => {
    // A report that writes `Orders` when two schemas both have one must be told to qualify it, not
    // silently checked against whichever came first.
    const result = validateReport({
      definition: definition({
        references: [
          {
            id: 'database-table:orders@dependencies',
            kind: 'database-table',
            raw: 'Orders',
            name: 'orders',
            origin: 'dependencies',
            confidence: 'exact',
          },
        ],
      }),
      path: 'sales.json',
      schema: snapshot([table('Orders', ['Id'], 'dbo'), table('Orders', ['Id'], 'sales')]),
    });

    const finding = result.diagnostics.find(
      (entry) => entry.code === 'report.reference.table-ambiguous',
    );
    expect(finding?.severity).toBe('error');
    expect(finding?.hint).toMatch(/schema name/);
  });

  it('checks internal formula references with no schema at all', () => {
    const result = validateReport({
      definition: definition({
        formulas: [
          {
            name: 'Total',
            kind: 'formula',
            text: '{@Missing}',
            dependsOn: [],
            confidence: 'exact',
          },
        ],
        references: [
          {
            id: 'expression-field:missing@Total',
            kind: 'expression-field',
            raw: '@Missing',
            name: 'missing',
            origin: 'Total',
            confidence: 'derived',
          },
        ],
      }),
      path: 'sales.json',
    });

    // A dangling formula is a defect regardless of any database, so it is an error without a snapshot.
    const finding = result.diagnostics.find(
      (entry) => entry.code === 'report.reference.formula-missing',
    );
    expect(finding?.severity).toBe('error');
  });

  it('reports an unresolved reference as a warning, because it may be valid but unreadable', () => {
    const result = validateReport({
      definition: definition({
        references: [
          {
            id: 'unresolved:weird@formula',
            kind: 'unresolved',
            raw: 'weird thing',
            name: 'weird thing',
            origin: 'Formula1',
            confidence: 'heuristic',
          },
        ],
      }),
      path: 'sales.json',
      schema: snapshot([]),
    });

    expect(
      result.diagnostics.find((entry) => entry.code === 'report.reference.unresolved')?.severity,
    ).toBe('warning');
  });
});

describe('data type checks', () => {
  const dateColumnTable: SchemaTable = {
    container: 'dbo',
    name: 'Orders',
    kind: 'table',
    columns: [
      {
        name: 'OrderDate',
        dataType: 'datetime2',
        isNullable: false,
        isPrimaryKey: false,
        ordinal: 1,
      },
      {
        name: 'Total',
        dataType: 'decimal(18,2)',
        isNullable: true,
        isPrimaryKey: false,
        ordinal: 2,
      },
    ],
  };

  it('is off by default, because a coarse report type maps to many SQL types', () => {
    const result = validateReport({
      definition: definition({
        fields: [
          {
            name: 'OrderDate',
            dataType: 'number',
            source: 'dbo.Orders.OrderDate',
            confidence: 'exact',
          },
        ],
      }),
      path: 'sales.json',
      schema: snapshot([dateColumnTable]),
    });
    expect(result.diagnostics).toEqual([]);
  });

  it('reports a categorical disagreement when enabled', () => {
    const found = checkDataTypes(
      definition({
        fields: [
          {
            name: 'OrderDate',
            dataType: 'number',
            source: 'dbo.Orders.OrderDate',
            confidence: 'exact',
          },
        ],
      }),
      snapshot([dateColumnTable]),
    );

    expect(found).toHaveLength(1);
    expect(found[0]?.code).toBe('report.field.type-mismatch');
    // The hint acknowledges the common legitimate case rather than implying a defect.
    expect(found[0]?.hint).toMatch(/conversion/);
  });

  it('does not report a compatible numeric mapping', () => {
    const found = checkDataTypes(
      definition({
        fields: [
          { name: 'Total', dataType: 'number', source: 'dbo.Orders.Total', confidence: 'exact' },
        ],
      }),
      snapshot([dateColumnTable]),
    );
    expect(found).toEqual([]);
  });
});

describe('unused parameters', () => {
  it('reports a parameter nothing uses, at info severity', () => {
    const found = checkUnusedParameters(
      definition({
        parameters: [
          {
            name: 'Region',
            kind: 'discrete',
            valueType: 'string',
            isRequired: false,
            hasDefault: false,
            confidence: 'exact',
          },
        ],
      }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('info');
  });

  it('recognises a parameter used from a formula, a selection formula, or a reference', () => {
    const parameter = {
      name: 'Region',
      kind: 'discrete' as const,
      valueType: 'string' as const,
      isRequired: false,
      hasDefault: false,
      confidence: 'exact' as const,
    };

    expect(
      checkUnusedParameters(
        definition({
          parameters: [parameter],
          formulas: [
            {
              name: 'F',
              kind: 'formula',
              text: '{?Region} = "A"',
              dependsOn: [],
              confidence: 'exact',
            },
          ],
        }),
      ),
    ).toEqual([]);

    expect(
      checkUnusedParameters(
        definition({ parameters: [parameter], selectionFormula: '{?Region} = "A"' }),
      ),
    ).toEqual([]);

    expect(
      checkUnusedParameters(
        definition({
          parameters: [parameter],
          references: [
            {
              id: 'parameter:region@selectionFormula',
              kind: 'parameter',
              raw: '?Region',
              name: 'region',
              origin: 'selectionFormula',
              confidence: 'derived',
            },
          ],
        }),
      ),
    ).toEqual([]);
  });
});

describe('determinism and ordering', () => {
  it('orders by severity, then code, so two runs are identical', () => {
    const result = validateReport({
      definition: definition({
        formulas: [
          {
            name: 'Total',
            kind: 'formula',
            text: '{@Missing}',
            dependsOn: [],
            confidence: 'exact',
          },
        ],
        references: [
          {
            id: 'expression-field:missing@Total',
            kind: 'expression-field',
            raw: '@Missing',
            name: 'missing',
            origin: 'Total',
            confidence: 'derived',
          },
        ],
        sections: [{ name: 'Detail', kind: 'detail', fields: ['Typo'] }],
      }),
      path: 'sales.json',
    });

    const severities = result.diagnostics.map((entry) => entry.severity);
    expect(severities).toEqual([...severities].sort((left, right) => rank(left) - rank(right)));
    expect(
      result.diagnostics.find((entry) => entry.code === 'report.reference.formula-missing')
        ?.severity,
    ).toBe('error');
  });

  it('produces identical output for two runs over the same input', () => {
    const input = definition({
      parameters: [
        {
          name: 'Unused',
          kind: 'discrete',
          valueType: 'string',
          isRequired: false,
          hasDefault: false,
          confidence: 'exact',
        },
      ],
      sections: [{ name: 'Detail', kind: 'detail', fields: ['Typo'] }],
    });
    expect(validateReport({ definition: input, path: 'a.json' })).toEqual(
      validateReport({ definition: { ...input }, path: 'a.json' }),
    );
  });

  it('summarises counts that match the diagnostics', () => {
    const result = validateReport({
      definition: definition({
        references: [
          {
            id: 'expression-field:x@F',
            kind: 'expression-field',
            raw: '@X',
            name: 'x',
            origin: 'F',
            confidence: 'derived',
          },
        ],
      }),
      path: 'sales.json',
    });

    expect(result.summary.errors).toBe(
      result.diagnostics.filter((entry) => entry.severity === 'error').length,
    );
    expect(result.summary.errors).toBeGreaterThan(0);
  });
});

function rank(severity: string): number {
  return severity === 'error' ? 0 : severity === 'warning' ? 1 : 2;
}
