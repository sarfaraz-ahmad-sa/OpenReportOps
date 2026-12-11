import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { compareReports, analyzeReport } from '@openreportops/analyzers';
import { JsonReportDefinitionAdapter } from '@openreportops/parsers';
import type { ReportDefinition } from '@openreportops/core';
import { withLimits } from '@openreportops/shared';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REPORTS = path.join(REPO_ROOT, 'examples', 'report-definitions');
const adapter = new JsonReportDefinitionAdapter();

async function load(fileName: string): Promise<ReportDefinition> {
  const result = await adapter.parse({
    absolutePath: path.join(REPORTS, fileName),
    root: REPORTS,
    displayPath: fileName,
    limits: withLimits(),
  });
  if (!result.ok) throw new Error(`Expected ${fileName} to parse: ${result.error.message}`);
  return result.value.definition;
}

describe('analysis over the example fixtures', () => {
  it('builds a graph that links formulas, fields, tables, and sections', async () => {
    const definition = await load('sales-summary.json');
    const report = analyzeReport(definition);

    // The two intermediate formulas feed NetTotal, which the fixture never renders itself.
    const netTotal = report.formulas.find((formula) => formula.name === 'NetTotal');
    expect(netTotal?.inferred).toEqual(['DiscountMultiplier', 'LineTotal']);
    expect(netTotal?.depth).toBe(2);
    expect(report.formulas.find((formula) => formula.name === 'LineTotal')?.depth).toBe(1);

    expect(report.dependencies.nodes.some((node) => node.id === 'table:dbo.OrderLines')).toBe(true);
    expect(report.dependencies.nodes.some((node) => node.id === 'section:Detail')).toBe(true);
    expect(report.dependencies.cycles).toEqual([]);
  });

  it('derives the formula-to-table bindings from expression text', async () => {
    const report = analyzeReport(await load('sales-summary.json'));
    const bindings = report.dependencies.edges.filter(
      (edge) => edge.from === 'formula:LineTotal' && edge.kind === 'binds-to',
    );
    expect(bindings.map((edge) => edge.to).sort()).toEqual(['table:dbo.OrderLines']);
  });

  it('does not report the intermediate formulas as unused', async () => {
    // `SumOfNetTotal` in the group footer is a summary rendering of `NetTotal`, so the
    // summary convention has to keep it, and `LineTotal`/`DiscountMultiplier` are used by
    // `NetTotal`. Reporting any of them as unused would be a false positive.
    const report = analyzeReport(await load('sales-summary.json'));
    const unused = report.diagnostics
      .filter((diagnostic) => diagnostic.code === 'report.formula.unused')
      .map((diagnostic) => diagnostic.location);
    expect(unused).toEqual([]);
  });

  it('records no error-severity diagnostics for a well-formed fixture', async () => {
    const report = analyzeReport(await load('sales-summary.json'));
    expect(report.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
  });

  it('produces byte-identical analysis for the same file', async () => {
    const first = analyzeReport(await load('sales-summary.json'));
    const second = analyzeReport(await load('sales-summary.json'));

    // Provenance carries the analysis timestamp, so it is excluded from the comparison.
    const strip = (value: typeof first): string =>
      JSON.stringify({
        ...value,
        definition: {
          ...value.definition,
          provenance: { ...value.definition.provenance, analyzedAt: '' },
        },
      });
    expect(strip(second)).toBe(strip(first));
  });

  it('compares a report against itself with no differences', async () => {
    const definition = await load('sales-summary.json');
    const comparison = compareReports(
      { definition, path: 'a.json' },
      { definition: await load('sales-summary.json'), path: 'b.json' },
    );
    expect(comparison.differences).toEqual([]);
    expect(comparison.summary).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it('detects a real edit between the parent and its subreport', async () => {
    // Both fixtures share the field name CustomerName but differ everywhere else, so this
    // exercises the diff against real parsed data rather than a hand-built model.
    const comparison = compareReports(
      { definition: await load('sales-summary.json'), path: 'sales-summary.json' },
      { definition: await load('customer-address.json'), path: 'customer-address.json' },
    );

    const removedFormulas = comparison.differences.filter(
      (difference) => difference.kind === 'formula' && difference.change === 'removed',
    );
    expect(removedFormulas.map((difference) => difference.name)).toEqual([
      'DiscountMultiplier',
      'LineTotal',
      'NetTotal',
    ]);
    expect(comparison.summary.removed).toBeGreaterThan(0);
    // The diff must stay a pure function of both sides, with no diagnostics to explain away.
    expect(comparison.diagnostics).toEqual([]);
  });
});
