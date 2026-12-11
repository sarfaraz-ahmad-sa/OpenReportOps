import { describe, expect, it } from 'vitest';

import type { ReportDefinition } from '@openreportops/core';

import { analyzeReport } from './analyze.js';
import { buildDependencyGraph, findCycles } from './dependency-graph.js';
import { compareText, sorted } from './ordering.js';
import { analyzeAssetUsage, analyzeFormulas, summaryTargetOf } from './usage.js';
import { compareReports, normalizeExpression } from './compare.js';
import type { DependencyEdge, DependencyNode } from './types.js';

/** Minimal definition builder so each test states only what it is about. */
function definition(overrides: Partial<ReportDefinition> = {}): ReportDefinition {
  return {
    name: 'Test',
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
      sourcePath: 'test.json',
      sourceFormat: 'openreportops.report-definition',
      analyzedAt: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('ordering', () => {
  it('is locale independent, so output cannot vary by host', () => {
    // A locale-aware comparator places these differently under some ICU data, which would
    // make generated documentation differ between machines.
    const values = ['Z', 'a', 'B', '_', '0'];
    expect(sorted(values)).toEqual([...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(compareText('a', 'a')).toBe(0);
    expect(compareText('a', 'b')).toBe(-1);
    expect(compareText('b', 'a')).toBe(1);
  });
});

describe('findCycles', () => {
  const node = (id: string): DependencyNode => ({ id, kind: 'formula', label: id, resolved: true });
  const edge = (from: string, to: string): DependencyEdge => ({ from, to, kind: 'depends-on' });

  it('reports a two-node cycle once, rotated to start at the smallest id', () => {
    const cycles = findCycles([node('b'), node('a')], [edge('a', 'b'), edge('b', 'a')]);
    expect(cycles).toEqual([['a', 'b']]);
  });

  it('reports a self-reference', () => {
    expect(findCycles([node('a')], [edge('a', 'a')])).toEqual([['a']]);
  });

  it('returns nothing for a diamond, which is not a cycle', () => {
    expect(
      findCycles(
        [node('a'), node('b'), node('c')],
        [edge('a', 'b'), edge('b', 'c'), edge('a', 'c')],
      ),
    ).toEqual([]);
  });

  it('terminates on a long chain instead of overflowing the stack', () => {
    const nodes = Array.from({ length: 5_000 }, (_, index) => node(String(index)));
    const edges = Array.from({ length: 4_999 }, (_, index) =>
      edge(String(index), String(index + 1)),
    );
    expect(findCycles(nodes, edges)).toEqual([]);
  });

  it('ignores edges to unknown nodes', () => {
    expect(findCycles([node('a')], [edge('a', 'ghost'), edge('ghost', 'a')])).toEqual([]);
  });

  it('is deterministic regardless of input order', () => {
    const nodes = [node('a'), node('b'), node('c')];
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')];
    const forward = findCycles(nodes, edges);
    const reversed = findCycles([...nodes].reverse(), [...edges].reverse());
    expect(reversed).toEqual(forward);
  });
});

describe('buildDependencyGraph', () => {
  it('links a field to its source table', () => {
    const graph = buildDependencyGraph(
      definition({
        tables: [{ name: 'dbo.Orders', kind: 'table', fields: [], confidence: 'exact' }],
        fields: [
          {
            name: 'OrderId',
            dataType: 'number',
            source: 'dbo.Orders.OrderId',
            confidence: 'exact',
          },
        ],
      }),
    );
    expect(graph.edges).toContainEqual({
      from: 'field:OrderId',
      to: 'table:dbo.Orders',
      kind: 'binds-to',
    });
    expect(graph.nodes.find((entry) => entry.id === 'table:dbo.Orders')?.resolved).toBe(true);
  });

  it('marks a table that the report never declared as unresolved', () => {
    const graph = buildDependencyGraph(
      definition({
        fields: [
          {
            name: 'OrderId',
            dataType: 'number',
            source: 'dbo.Orders.OrderId',
            confidence: 'exact',
          },
        ],
      }),
    );
    expect(graph.nodes.find((entry) => entry.id === 'table:dbo.Orders')?.resolved).toBe(false);
  });

  it('links formulas to the formulas and fields they reference', () => {
    const graph = buildDependencyGraph(
      definition({
        fields: [{ name: 'Quantity', dataType: 'number', confidence: 'exact' }],
        formulas: [
          {
            name: 'A',
            kind: 'formula',
            text: '{@B} + {Quantity}',
            dependsOn: [],
            confidence: 'exact',
          },
          { name: 'B', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
        ],
      }),
    );
    const edges = graph.edges.filter((entry) => entry.from === 'formula:A');
    expect(edges).toContainEqual({ from: 'formula:A', to: 'formula:B', kind: 'depends-on' });
    expect(edges).toContainEqual({ from: 'formula:A', to: 'field:Quantity', kind: 'depends-on' });
  });

  it('does not treat a database column reference as a formula dependency', () => {
    // Otherwise every field reference would look like a formula cycle candidate.
    const graph = buildDependencyGraph(
      definition({
        formulas: [
          {
            name: 'Total',
            kind: 'formula',
            text: '{dbo.OrderLines.Quantity}',
            dependsOn: [],
            confidence: 'exact',
          },
        ],
      }),
    );
    expect(graph.edges).toContainEqual({
      from: 'formula:Total',
      to: 'table:dbo.OrderLines',
      kind: 'binds-to',
    });
    expect(graph.nodes.some((entry) => entry.id === 'field:dbo.OrderLines.Quantity')).toBe(false);
  });

  it('links sections and subreports, including their link fields', () => {
    const graph = buildDependencyGraph(
      definition({
        fields: [{ name: 'CustomerName', dataType: 'string', confidence: 'exact' }],
        sections: [{ name: 'Detail', kind: 'detail', fields: ['CustomerName'] }],
        subreports: [
          {
            name: 'Address',
            target: './address.json',
            linkFields: ['CustomerName'],
            confidence: 'exact',
          },
        ],
      }),
    );
    expect(graph.edges).toContainEqual({
      from: 'section:Detail',
      to: 'field:CustomerName',
      kind: 'binds-to',
    });
    expect(graph.edges).toContainEqual({
      from: 'subreport:Address',
      to: 'field:CustomerName',
      kind: 'links-to',
    });
  });

  it('detects a formula cycle introduced by the report', () => {
    const graph = buildDependencyGraph(
      definition({
        formulas: [
          { name: 'A', kind: 'formula', text: '{@B}', dependsOn: [], confidence: 'exact' },
          { name: 'B', kind: 'formula', text: '{@A}', dependsOn: [], confidence: 'exact' },
        ],
      }),
    );
    expect(graph.cycles).toEqual([['formula:A', 'formula:B']]);
  });

  it('is deterministic and produces a stable node order', () => {
    const first = buildDependencyGraph(
      definition({
        tables: [
          { name: 'z.Table', kind: 'table', fields: [], confidence: 'exact' },
          { name: 'a.Table', kind: 'table', fields: [], confidence: 'exact' },
        ],
      }),
    );
    const second = buildDependencyGraph(
      definition({
        tables: [
          { name: 'a.Table', kind: 'table', fields: [], confidence: 'exact' },
          { name: 'z.Table', kind: 'table', fields: [], confidence: 'exact' },
        ],
      }),
    );
    expect(second).toEqual(first);
  });
});

describe('summary conventions', () => {
  it('recognises aggregate renderings', () => {
    expect(summaryTargetOf('SumOfNetTotal')).toBe('NetTotal');
    expect(summaryTargetOf('DistinctCountOfCustomerName')).toBe('CustomerName');
    expect(summaryTargetOf('NetTotal')).toBeUndefined();
    expect(summaryTargetOf('SumOf')).toBeUndefined();
  });

  it('counts a summary rendering as usage of the underlying formula', () => {
    const usage = analyzeAssetUsage(
      definition({
        formulas: [
          { name: 'NetTotal', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
        ],
        sections: [{ name: 'GroupFooter1', kind: 'group-footer', fields: ['SumOfNetTotal'] }],
      }),
      ['NetTotal'],
    );
    expect(usage[0]?.sites).toEqual([
      { where: 'GroupFooter1', context: 'section', usage: 'summarised as SumOfNetTotal' },
    ]);
  });
});

describe('analyzeAssetUsage', () => {
  it('finds every site a formula is used from', () => {
    const usage = analyzeAssetUsage(
      definition({
        formulas: [
          { name: 'Label', kind: 'formula', text: '"x"', dependsOn: [], confidence: 'exact' },
          {
            name: 'Wrapper',
            kind: 'formula',
            text: '{@Label}',
            dependsOn: [],
            confidence: 'exact',
          },
        ],
        sections: [{ name: 'Detail', kind: 'detail', fields: ['Label'] }],
        objects: [
          {
            name: 'Text1',
            kind: 'text',
            section: 'Detail',
            text: 'Label: {@Label}',
            confidence: 'exact',
          },
        ],
      }),
      ['Label'],
    );
    expect(usage[0]?.sites.map((site) => site.usage).sort()).toEqual([
      'embedded in text',
      'referenced by formula',
      'renders',
    ]);
  });

  it('reports nothing for an asset that is never used', () => {
    const usage = analyzeAssetUsage(definition(), ['Nothing']);
    expect(usage).toEqual([{ name: 'Nothing', sites: [] }]);
  });

  it('deduplicates identical sites', () => {
    const usage = analyzeAssetUsage(
      definition({
        sections: [
          { name: 'Detail', kind: 'detail', fields: ['Qty'] },
          { name: 'Detail', kind: 'detail', fields: ['Qty'] },
        ],
      }),
      ['Qty'],
    );
    expect(usage[0]?.sites).toHaveLength(1);
  });
});

describe('analyzeFormulas', () => {
  it('separates declared dependencies from inferred ones', () => {
    const formulas = analyzeFormulas(
      definition({
        fields: [{ name: 'Qty', dataType: 'number', confidence: 'exact' }],
        formulas: [
          {
            name: 'Total',
            kind: 'formula',
            text: '{Qty} * 2',
            dependsOn: ['Ghost'],
            confidence: 'exact',
          },
          {
            name: 'Other',
            kind: 'formula',
            text: '{@Total}',
            dependsOn: ['Total'],
            confidence: 'exact',
          },
        ],
      }),
    );

    const total = formulas.find((formula) => formula.name === 'Total');
    expect(total?.inferred).toEqual(['Qty']);
    expect(total?.declaredExtra).toEqual(['Ghost']);
    expect(total?.undeclared).toEqual(['Qty']);

    const other = formulas.find((formula) => formula.name === 'Other');
    expect(other?.inferred).toEqual(['Total']);
    expect(other?.undeclared).toEqual([]);
  });

  it('computes nesting depth and flags a cycle as depth -1', () => {
    const formulas = analyzeFormulas(
      definition({
        formulas: [
          { name: 'Base', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
          { name: 'Mid', kind: 'formula', text: '{@Base}', dependsOn: [], confidence: 'exact' },
          { name: 'Top', kind: 'formula', text: '{@Mid}', dependsOn: [], confidence: 'exact' },
          { name: 'Loop', kind: 'formula', text: '{@Loop2}', dependsOn: [], confidence: 'exact' },
          { name: 'Loop2', kind: 'formula', text: '{@Loop}', dependsOn: [], confidence: 'exact' },
        ],
      }),
    );
    const depth = (name: string): number | undefined =>
      formulas.find((entry) => entry.name === name)?.depth;
    expect(depth('Base')).toBe(1);
    expect(depth('Mid')).toBe(2);
    expect(depth('Top')).toBe(3);
    expect(depth('Loop')).toBe(-1);
  });
});

describe('analyzeReport', () => {
  it('produces identical output for identical input', () => {
    const input = definition({
      tables: [{ name: 'dbo.Orders', kind: 'table', fields: [], confidence: 'exact' }],
      fields: [
        { name: 'OrderId', dataType: 'number', source: 'dbo.Orders.OrderId', confidence: 'exact' },
      ],
      formulas: [
        { name: 'A', kind: 'formula', text: '{@B}', dependsOn: [], confidence: 'exact' },
        { name: 'B', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
      ],
      sections: [{ name: 'Detail', kind: 'detail', fields: ['OrderId'] }],
    });
    expect(analyzeReport({ ...input })).toEqual(analyzeReport({ ...input }));
  });

  it('reports a formula cycle as an error', () => {
    const report = analyzeReport(
      definition({
        formulas: [
          { name: 'A', kind: 'formula', text: '{@B}', dependsOn: [], confidence: 'exact' },
          { name: 'B', kind: 'formula', text: '{@A}', dependsOn: [], confidence: 'exact' },
        ],
      }),
    );
    const cycle = report.diagnostics.find((entry) => entry.code === 'report.formula.cycle');
    expect(cycle?.severity).toBe('error');
    expect(cycle?.message).toMatch(/A -> B|B -> A/);
  });

  it('warns about a reference to a formula that does not exist', () => {
    const report = analyzeReport(
      definition({
        formulas: [
          { name: 'A', kind: 'formula', text: '{@Missing}', dependsOn: [], confidence: 'exact' },
        ],
      }),
    );
    expect(report.diagnostics.map((entry) => entry.code)).toContain(
      'report.formula.reference-unknown',
    );
  });

  it('does not claim a formula is unused when object placement was never declared', () => {
    // Reporting disuse here would be reading absent data as empty data.
    const report = analyzeReport(
      definition({
        coverage: { ...definition().coverage, objects: false },
        formulas: [{ name: 'A', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' }],
      }),
    );
    expect(report.diagnostics.map((entry) => entry.code)).not.toContain('report.formula.unused');
  });

  it('reports an unused formula once placement is known', () => {
    const report = analyzeReport(
      definition({
        formulas: [{ name: 'A', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' }],
      }),
    );
    expect(report.diagnostics.map((entry) => entry.code)).toContain('report.formula.unused');
  });

  it('does not flag a formula that a section renders', () => {
    const report = analyzeReport(
      definition({
        formulas: [{ name: 'A', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' }],
        sections: [{ name: 'Detail', kind: 'detail', fields: ['A'] }],
      }),
    );
    expect(report.diagnostics.map((entry) => entry.code)).not.toContain('report.formula.unused');
  });
});

describe('normalizeExpression', () => {
  it('removes insignificant whitespace outside braces and literals', () => {
    expect(normalizeExpression('{a}\n  +\n\t{b}')).toBe('{a}+{b}');
    expect(normalizeExpression('{a} * {b}')).toBe('{a}*{b}');
    expect(normalizeExpression('  ')).toBe('');
  });

  it('preserves whitespace that is significant', () => {
    // A reference name can contain a space, and a string literal is not equal to a
    // whitespace-collapsed version of itself.
    expect(normalizeExpression('{db.Customer Name}')).toBe('{db.Customer Name}');
    expect(normalizeExpression('"a  b"')).toBe('"a  b"');
  });
});

describe('compareReports', () => {
  const base = definition({ name: 'Report' });

  it('reports no differences for identical definitions', () => {
    const report = compareReports(
      { definition: base, path: 'a.json' },
      { definition: { ...base }, path: 'b.json' },
    );
    expect(report.differences).toEqual([]);
    expect(report.summary).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it('detects added and removed formulas', () => {
    const report = compareReports(
      {
        definition: definition({
          formulas: [
            { name: 'Keep', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
            { name: 'Gone', kind: 'formula', text: '2', dependsOn: [], confidence: 'exact' },
          ],
        }),
        path: 'a.json',
      },
      {
        definition: definition({
          formulas: [
            { name: 'Keep', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
            { name: 'New', kind: 'formula', text: '3', dependsOn: [], confidence: 'exact' },
          ],
        }),
        path: 'b.json',
      },
    );
    expect(report.differences).toEqual([
      { change: 'removed', kind: 'formula', name: 'Gone', before: 'kind=formula; text=2' },
      { change: 'added', kind: 'formula', name: 'New', after: 'kind=formula; text=3' },
    ]);
  });

  it('identifies which attribute of a formula changed', () => {
    const report = compareReports(
      {
        definition: definition({
          formulas: [
            {
              name: 'Total',
              kind: 'formula',
              text: '{a} * 1.0',
              dependsOn: [],
              confidence: 'exact',
            },
          ],
        }),
        path: 'a.json',
      },
      {
        definition: definition({
          formulas: [
            {
              name: 'Total',
              kind: 'formula',
              text: '{a} * 1.2',
              dependsOn: [],
              confidence: 'exact',
            },
          ],
        }),
        path: 'b.json',
      },
    );
    expect(report.differences).toEqual([
      {
        change: 'changed',
        kind: 'formula',
        name: 'Total',
        property: 'text',
        before: '{a}*1.0',
        after: '{a}*1.2',
      },
    ]);
  });

  it('ignores reindentation of an expression', () => {
    const report = compareReports(
      {
        definition: definition({
          formulas: [
            { name: 'F', kind: 'formula', text: '{a}+{b}', dependsOn: [], confidence: 'exact' },
          ],
        }),
        path: 'a.json',
      },
      {
        definition: definition({
          formulas: [
            {
              name: 'F',
              kind: 'formula',
              text: '{a}\n  + {b}',
              dependsOn: [],
              confidence: 'exact',
            },
          ],
        }),
        path: 'b.json',
      },
    );
    expect(report.differences).toEqual([]);
  });

  it('detects parameter, table, and property changes', () => {
    const report = compareReports(
      {
        definition: definition({
          name: 'Before',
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
          tables: [{ name: 'dbo.Orders', kind: 'table', fields: [], confidence: 'exact' }],
        }),
        path: 'a.json',
      },
      {
        definition: definition({
          name: 'After',
          parameters: [
            {
              name: 'Region',
              kind: 'multi-value',
              valueType: 'string',
              isRequired: true,
              hasDefault: true,
              confidence: 'exact',
            },
          ],
          tables: [{ name: 'dbo.OrderLines', kind: 'table', fields: [], confidence: 'exact' }],
        }),
        path: 'b.json',
      },
    );
    const kinds = report.differences.map(
      (difference) =>
        `${difference.kind}:${difference.name}:${difference.property ?? difference.change}`,
    );
    expect(kinds).toContain('parameter:Region:kind');
    expect(kinds).toContain('parameter:Region:required');
    expect(kinds).toContain('table:dbo.OrderLines:added');
    expect(kinds).toContain('table:dbo.Orders:removed');
    expect(kinds).toContain('property:name:name');
    expect(report.left).toEqual({ name: 'Before', path: 'a.json' });
    expect(report.right).toEqual({ name: 'After', path: 'b.json' });
  });

  it('detects an object layout change by geometry', () => {
    const report = compareReports(
      {
        definition: definition({
          objects: [
            {
              name: 'Title',
              kind: 'text',
              section: 'ReportHeader',
              text: 'Sales',
              geometry: { x: 0, y: 0, width: 100, height: 20, unit: 'twips' },
              confidence: 'exact',
            },
          ],
        }),
        path: 'a.json',
      },
      {
        definition: definition({
          objects: [
            {
              name: 'Title',
              kind: 'text',
              section: 'ReportHeader',
              text: 'Sales',
              geometry: { x: 40, y: 0, width: 100, height: 20, unit: 'twips' },
              confidence: 'exact',
            },
          ],
        }),
        path: 'b.json',
      },
    );
    expect(report.differences).toEqual([
      {
        change: 'changed',
        kind: 'object',
        name: 'Title',
        property: 'geometry',
        before: '0,0,100,20,twips',
        after: '40,0,100,20,twips',
      },
    ]);
  });

  it('orders differences deterministically', () => {
    const report = compareReports(
      { definition: definition(), path: 'a.json' },
      {
        definition: definition({
          name: 'Changed',
          tables: [
            { name: 'z.Table', kind: 'table', fields: [], confidence: 'exact' },
            { name: 'a.Table', kind: 'table', fields: [], confidence: 'exact' },
          ],
          formulas: [{ name: 'M', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' }],
        }),
        path: 'b.json',
      },
    );
    const keys = report.differences.map(
      (difference) => `${difference.kind}|${difference.name}|${difference.property ?? ''}`,
    );
    expect(keys).toEqual([...keys].sort());
  });
});
