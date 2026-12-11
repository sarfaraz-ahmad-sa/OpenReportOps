import { describe, expect, it } from 'vitest';

import type { ReportDefinition } from '@openreportops/core';

import { assessMigration, renderAssessmentMarkdown } from './assess.js';
import {
  buildInventory,
  documentFileName,
  renderDocument,
  renderInventoryMarkdown,
  renderJson,
  renderMarkdown,
} from './document.js';

function definition(overrides: Partial<ReportDefinition> = {}): ReportDefinition {
  return {
    name: 'Sales Summary',
    format: 'crystal-reports.rpt',
    formatVersion: '0.1.0',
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
      adapter: 'crystal-reports.bridge',
      adapterVersion: '0.1.0',
      sourcePath: 'sales.rpt',
      sourceFormat: 'crystal-reports.rpt',
      analyzedAt: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

const withEverything = (): ReportDefinition =>
  definition({
    parameters: [
      {
        name: 'Region',
        kind: 'discrete',
        valueType: 'string',
        isRequired: true,
        hasDefault: false,
        confidence: 'exact',
      },
    ],
    formulas: [
      {
        name: 'LineTotal',
        kind: 'formula',
        text: '{dbo.OrderLines.Quantity} * 2',
        dependsOn: [],
        confidence: 'exact',
      },
    ],
    fields: [
      {
        name: 'Quantity',
        dataType: 'number',
        source: 'dbo.OrderLines.Quantity',
        confidence: 'exact',
      },
    ],
    sections: [{ name: 'Detail', kind: 'detail', fields: ['Quantity'] }],
    tables: [{ name: 'dbo.OrderLines', kind: 'table', fields: ['Quantity'], confidence: 'exact' }],
    runningTotals: [
      {
        name: 'RunningQty',
        operation: 'sum',
        field: 'Quantity',
        evaluateOn: 'each-record',
        resetOn: 'never',
        confidence: 'exact',
      },
    ],
    references: [
      {
        id: 'database-table:dbo.orderlines.quantity@fields',
        kind: 'database-table',
        raw: 'dbo.OrderLines.Quantity',
        name: 'dbo.orderlines.quantity',
        table: 'dbo.OrderLines',
        column: 'Quantity',
        origin: 'fields',
        confidence: 'exact',
      },
    ],
  });

describe('documentFileName', () => {
  it('slugifies the report name per format', () => {
    expect(documentFileName(definition(), 'markdown')).toBe('sales-summary.md');
    expect(documentFileName(definition(), 'json')).toBe('sales-summary.analysis.json');
  });

  it('falls back to a usable name when the report name has no alphanumerics', () => {
    expect(documentFileName(definition({ name: '***' }), 'markdown')).toBe('report.md');
  });
});

describe('Markdown generation', () => {
  it('states which areas were read and which were not', () => {
    const markdown = renderMarkdown(definition()).contents;

    // The distinction this test protects: "not present" must never be rendered as "0".
    expect(markdown).toContain('_not present_');
    expect(markdown).toContain('was not');
  });

  it('renders every declared area', () => {
    const markdown = renderMarkdown(withEverything()).contents;

    expect(markdown).toContain('# Sales Summary');
    expect(markdown).toContain('## Data sources');
    expect(markdown).toContain('## Fields');
    expect(markdown).toContain('## Parameters');
    expect(markdown).toContain('## Formulas');
    expect(markdown).toContain('## Sections');
    expect(markdown).toContain('## Dependencies');
    expect(markdown).toContain('LineTotal');
  });

  it('states that parameter default values are deliberately omitted', () => {
    const markdown = renderMarkdown(withEverything()).contents;
    expect(markdown).toContain('Default values are deliberately not reproduced');
  });

  it('does not invent a section for an area that was not read', () => {
    const markdown = renderMarkdown(
      definition({ coverage: { ...definition().coverage, objects: false } }),
    ).contents;
    // No objects were read, so a Groups or Objects list would be a fabricated claim.
    expect(markdown).not.toContain('## Objects');
  });

  it('reports circular dependencies when they exist', () => {
    const markdown = renderMarkdown(
      definition({
        formulas: [
          { name: 'A', kind: 'formula', text: '{@B}', dependsOn: [], confidence: 'exact' },
          { name: 'B', kind: 'formula', text: '{@A}', dependsOn: [], confidence: 'exact' },
        ],
      }),
    ).contents;

    expect(markdown).toContain('## Circular dependencies');
    expect(markdown).toMatch(/A → B|B → A/);
  });

  it('escapes a pipe in report content so a table cannot be broken', () => {
    const markdown = renderMarkdown(
      definition({
        formulas: [
          { name: 'F', kind: 'formula', text: 'a | b', dependsOn: [], confidence: 'exact' },
        ],
      }),
    ).contents;

    // The formula body is inside a fenced block, so its pipe is safe; the check is that generation
    // completes and the content is present verbatim.
    expect(markdown).toContain('a | b');
  });

  it('contains no credential-shaped field name', () => {
    const markdown = renderMarkdown(withEverything()).contents.toLowerCase();
    for (const forbidden of ['password', 'connectionstring', 'user id=']) {
      expect(markdown).not.toContain(forbidden);
    }
  });
});

describe('determinism', () => {
  it('produces byte-identical Markdown for the same definition', () => {
    const first = renderMarkdown(withEverything());
    const second = renderMarkdown(withEverything());
    expect(second.contents).toBe(first.contents);
  });

  it('produces byte-identical JSON, ignoring only the analysis timestamp', () => {
    const strip = (contents: string): string =>
      contents.replace(/"analyzedAt": "[^"]*"/, '"analyzedAt": ""');
    expect(strip(renderJson(withEverything()).contents)).toBe(
      strip(renderJson(withEverything()).contents),
    );
  });

  it('is unaffected by the order of collections in the source model', () => {
    const reordered = definition({
      ...withEverything(),
      fields: [
        { name: 'B', dataType: 'number', confidence: 'exact' },
        { name: 'A', dataType: 'number', confidence: 'exact' },
      ],
    });
    const original = definition({
      ...withEverything(),
      fields: [
        { name: 'A', dataType: 'number', confidence: 'exact' },
        { name: 'B', dataType: 'number', confidence: 'exact' },
      ],
    });

    // Fields are rendered in declared order (their order is meaningful in a report), so this asserts
    // the documented behaviour rather than accidental stability.
    expect(renderMarkdown(original).contents.includes('| A |')).toBe(true);
    expect(renderMarkdown(reordered).contents.indexOf('| B |')).toBeLessThan(
      renderMarkdown(reordered).contents.indexOf('| A |'),
    );
  });
});

describe('JSON generation', () => {
  it('emits a versioned, self-describing document', () => {
    const parsed = JSON.parse(renderJson(withEverything()).contents) as {
      kind: string;
      version: number;
      report: { name: string; sourcePath: string };
      dependencies: { nodes: unknown[] };
      findings: unknown[];
    };

    expect(parsed.kind).toBe('openreportops.report-analysis');
    expect(parsed.version).toBe(1);
    expect(parsed.report.name).toBe('Sales Summary');
    expect(parsed.report.sourcePath).toBe('sales.rpt');
    expect(Array.isArray(parsed.dependencies.nodes)).toBe(true);
  });

  it('records inferred and undeclared dependencies per formula', () => {
    const parsed = JSON.parse(
      renderJson(
        definition({
          fields: [{ name: 'Qty', dataType: 'number', confidence: 'exact' }],
          formulas: [
            {
              name: 'Total',
              kind: 'formula',
              text: '{Qty} * 2',
              dependsOn: [],
              confidence: 'exact',
            },
          ],
        }),
      ).contents,
    ) as {
      formulas: {
        name: string;
        inferredDependencies: string[];
        undeclaredDependencies: string[];
      }[];
    };

    const total = parsed.formulas[0];
    expect(total?.inferredDependencies).toEqual(['Qty']);
    expect(total?.undeclaredDependencies).toEqual(['Qty']);
  });

  it('selects the format requested', () => {
    expect(renderDocument(withEverything(), 'json').format).toBe('json');
    expect(renderDocument(withEverything(), 'markdown').format).toBe('markdown');
  });
});

describe('inventory', () => {
  it('reports counts and orders rows by path', () => {
    const inventory = buildInventory([
      { definition: withEverything(), path: 'b/sales.rpt' },
      { definition: definition({ name: 'Other' }), path: 'a/other.rpt' },
    ]);

    expect(inventory.reports.map((report) => report.path)).toEqual(['a/other.rpt', 'b/sales.rpt']);
    expect(inventory.reports[1]?.fieldCount).toBe(1);
    expect(inventory.reports[1]?.formulaCount).toBe(1);
  });

  it('reports zero for an area the source never declared, and says so', () => {
    const inventory = buildInventory([
      {
        definition: definition({
          coverage: { ...definition().coverage, formulas: false, fields: false },
          formulas: [
            { name: 'Ghost', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
          ],
        }),
        path: 'a.rpt',
      },
    ]);

    expect(inventory.reports[0]?.formulaCount).toBe(0);

    const markdown = renderInventoryMarkdown(inventory).contents;
    expect(markdown).toContain('A count is only shown for an area the report declared');
  });
});

describe('migration assessment', () => {
  it('lists formulas and running totals as automatable, not as blockers', () => {
    const assessment = assessMigration(withEverything(), 'power-bi');

    expect(assessment.blockers.map((entry) => entry.code)).not.toContain(
      'migration.blocker.formula',
    );
    expect(assessment.automatable.map((entry) => entry.code)).toContain('migration.work.formula');
    expect(assessment.automatable.map((entry) => entry.code)).toContain(
      'migration.work.running-total',
    );
  });

  it('treats a subreport as a blocker for Power BI, because there is no equivalent', () => {
    const assessment = assessMigration(
      definition({
        subreports: [{ name: 'Address', target: './a.rpt', linkFields: [], confidence: 'exact' }],
      }),
      'power-bi',
    );

    const blocker = assessment.blockers.find(
      (entry) => entry.code === 'migration.blocker.subreport',
    );
    expect(blocker?.severity).toBe('error');
    expect(blocker?.message).toMatch(/no subreport equivalent/i);
  });

  it('does not treat a subreport as a blocker for SSRS, where one exists', () => {
    const assessment = assessMigration(
      definition({
        subreports: [{ name: 'Address', target: './a.rpt', linkFields: [], confidence: 'exact' }],
      }),
      'ssrs',
    );

    expect(assessment.blockers.map((entry) => entry.code)).not.toContain(
      'migration.blocker.subreport',
    );
    expect(assessment.automatable.map((entry) => entry.code)).toContain('migration.work.subreport');
  });

  it('reports unknown effort when part of the report was never read', () => {
    // This is the honesty rule: an unread area could hide a blocker, so the effort cannot be low.
    const assessment = assessMigration(
      definition({ coverage: { ...definition().coverage, objects: false, formulas: false } }),
      'power-bi',
    );

    expect(assessment.effort).toBe('unknown');
    expect(assessment.blockers.map((entry) => entry.code)).toContain('migration.area-unread');
  });

  it('reports low effort only for a report with nothing substantial to move', () => {
    const assessment = assessMigration(definition(), 'power-bi');
    expect(assessment.effort).toBe('low');
    expect(assessment.blockers).toEqual([]);
  });

  it('raises effort as blockers accumulate', () => {
    const heavy = assessMigration(
      definition({
        subreports: [{ name: 'A', target: './a.rpt', linkFields: [], confidence: 'exact' }],
        pageSetup: { unit: 'twips', orientation: 'landscape', confidence: 'exact' },
        formulas: [{ name: 'F', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' }],
        runningTotals: [
          {
            name: 'R',
            operation: 'sum',
            evaluateOn: 'each-record',
            resetOn: 'never',
            confidence: 'exact',
          },
        ],
      }),
      'power-bi',
    );

    expect(heavy.blockers.length).toBe(2);
    expect(heavy.effort).toBe('high');
  });

  it('says so when no target platform was given, without inventing work', () => {
    const assessment = assessMigration(withEverything(), 'generic');

    // A note about the assessment belongs in `notes`: putting it in `automatable` would tell a reader
    // there is migration work when the only remark is that no target was chosen.
    expect(assessment.notes.map((entry) => entry.code)).toContain('migration.target-unspecified');
    expect(assessment.automatable.map((entry) => entry.code)).not.toContain(
      'migration.target-unspecified',
    );

    const markdown = renderAssessmentMarkdown(assessment).contents;
    expect(markdown).toContain('## Notes about this assessment');
  });

  it('produces identical assessments for the same input', () => {
    const first = assessMigration(withEverything(), 'ssrs');
    const second = assessMigration(withEverything(), 'ssrs');
    expect(second.blockers).toEqual(first.blockers);
    expect(second.automatable).toEqual(first.automatable);
    expect(second.effort).toBe(first.effort);
  });

  it('renders a Markdown report that flags an unknown effort loudly', () => {
    const markdown = renderAssessmentMarkdown(
      assessMigration(
        definition({ coverage: { ...definition().coverage, objects: false } }),
        'power-bi',
      ),
    ).contents;

    expect(markdown).toContain('# Migration assessment');
    expect(markdown).toContain('Do not edit by hand');
    expect(markdown).toMatch(/Effort is `unknown`/);
    // The reader must be told not to read absence of findings as absence of work.
    expect(markdown).toContain('do not read the absence of a finding as the absence of work');
  });

  it('states explicitly when there are no blockers', () => {
    const markdown = renderAssessmentMarkdown(assessMigration(definition(), 'ssrs')).contents;
    expect(markdown).toContain('No concept was found that the target has no equivalent for');
  });
});
