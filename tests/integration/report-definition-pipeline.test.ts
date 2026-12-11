import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { JsonReportDefinitionAdapter } from '@openreportops/parsers';
import { withLimits, type Diagnostic } from '@openreportops/shared';
import type { ReportDefinition } from '@openreportops/core';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REPORTS = path.join(REPO_ROOT, 'examples', 'report-definitions');
const adapter = new JsonReportDefinitionAdapter();

async function parseExample(
  fileName: string,
): Promise<{ definition: ReportDefinition; diagnostics: readonly Diagnostic[] }> {
  const absolutePath = path.join(REPORTS, fileName);
  const result = await adapter.parse({
    absolutePath,
    root: REPORTS,
    displayPath: fileName,
    limits: withLimits(),
  });
  if (!result.ok) throw new Error(`Expected ${fileName} to parse: ${result.error.message}`);
  return { definition: result.value.definition, diagnostics: result.value.diagnostics };
}

describe('examples parse through the real adapter', () => {
  it('normalizes the sales summary fixture completely', async () => {
    const { definition } = await parseExample('sales-summary.json');

    expect(definition.name).toBe('Sales Summary');
    expect(definition.format).toBe('openreportops.report-definition');
    expect(definition.formatVersion).toBe('1.0');
    expect(definition.provenance.adapter).toBe('openreportops.json');

    expect(definition.parameters.map((parameter) => parameter.name)).toEqual([
      'StartDate',
      'EndDate',
      'Region',
    ]);
    expect(definition.fields).toHaveLength(7);
    expect(definition.formulas.map((formula) => formula.name)).toEqual([
      'LineTotal',
      'DiscountMultiplier',
      'NetTotal',
    ]);
    expect(definition.sections.map((section) => section.kind)).toEqual([
      'report-header',
      'group-header',
      'detail',
      'group-footer',
      'report-footer',
    ]);
    expect(definition.subreports).toHaveLength(1);
    // `tables` holds every relation the report reads, so the declared view is folded in
    // alongside the tables that the legacy `dependencies` block listed.
    expect(definition.tables.map((table) => table.name)).toEqual([
      'dbo.Orders',
      'dbo.Customers',
      'dbo.OrderLines',
      'dbo.vActiveCustomers',
    ]);
    expect(definition.tables.find((table) => table.name === 'dbo.vActiveCustomers')?.kind).toBe(
      'view',
    );
  });

  it('reports coverage from the keys the document actually carries', async () => {
    const { definition } = await parseExample('sales-summary.json');
    // The fixture declares these areas...
    expect(definition.coverage.fields).toBe(true);
    expect(definition.coverage.formulas).toBe(true);
    expect(definition.coverage.parameters).toBe(true);
    // ...and does not declare these, so consumers must not read "absent" as "none".
    expect(definition.coverage.objects).toBe(false);
    expect(definition.coverage.groups).toBe(false);
    expect(definition.coverage.pageSetup).toBe(false);
    expect(definition.coverage.selectionFormula).toBe(false);
  });

  it('derives a column-level reference for every bound field', async () => {
    const { definition } = await parseExample('sales-summary.json');

    const channelDetail = definition.references.find(
      (reference) => reference.table === 'dbo.OrderLines' && reference.column === 'Quantity',
    );
    expect(channelDetail).toBeDefined();
    expect(channelDetail?.container).toBe('dbo');
    expect(channelDetail?.origin).toBe('fields');
    expect(channelDetail?.confidence).toBe('exact');
  });

  it('derives references from formula bodies and marks them as derived', async () => {
    const { definition } = await parseExample('sales-summary.json');

    const fromFormula = definition.references.filter(
      (reference) => reference.origin === 'LineTotal' && reference.confidence === 'derived',
    );
    expect(fromFormula.map((reference) => reference.name).sort()).toEqual([
      'dbo.OrderLines.Quantity',
      'dbo.OrderLines.UnitPrice',
    ]);
  });

  it('produces byte-identical output for an identical input', async () => {
    const first = await parseExample('sales-summary.json');
    const second = await parseExample('sales-summary.json');

    // `analyzedAt` is the only field that legitimately differs between runs.
    const strip = (definition: ReportDefinition): string =>
      JSON.stringify({ ...definition, provenance: { ...definition.provenance, analyzedAt: '' } });

    expect(strip(second.definition)).toBe(strip(first.definition));
  });

  it('flags the sample schema finding the fixture is designed to expose', async () => {
    const { definition } = await parseExample('sales-summary.json');
    const schema = JSON.parse(
      await readFile(
        path.join(REPO_ROOT, 'examples', 'sample-schemas', 'retail.schema-snapshot.json'),
        'utf8',
      ),
    ) as { tables: { name: string; columns: { name: string }[] }[] };

    const orderLines = schema.tables.find((table) => table.name === 'OrderLines');
    const schemaColumns = new Set(orderLines?.columns.map((column) => column.name) ?? []);

    const referenced = [
      ...new Set(
        definition.references
          .filter(
            (reference) => reference.table === 'dbo.OrderLines' && reference.column !== undefined,
          )
          .map((reference) => reference.column as string),
      ),
    ].sort();

    // The fixture references DiscountCategory, which the sample schema deliberately omits.
    // Phase 5 turns this into a validation finding; here it proves the reference survives
    // normalization with enough structure to be checked at all.
    expect(referenced).toEqual(['DiscountCategory', 'Quantity', 'UnitPrice']);
    expect(referenced.filter((column) => !schemaColumns.has(column))).toEqual(['DiscountCategory']);
  });

  it('warns about credential-shaped fields without leaking their values', async () => {
    const { definition, diagnostics } = await parseExample('credentials-sample.json');

    const codes = diagnostics.map((entry) => entry.code);
    expect(codes).toContain('report.credential.detected');

    const credentialDiagnostic = diagnostics.find(
      (entry) => entry.code === 'report.credential.detected',
    );
    expect(credentialDiagnostic?.location).toMatch(/connectionString/);

    // The secret must not appear anywhere in the normalized model or in the diagnostics.
    const serialized = `${JSON.stringify(definition)}${JSON.stringify(diagnostics)}`;
    expect(serialized).not.toContain('NOT_A_REAL_PASSWORD');
    expect(serialized).not.toContain('LegacyReportServer;');
    expect(serialized.toLowerCase()).not.toContain('user id=');
  });

  it('does not leak a secret placed in report metadata', async () => {
    // `report.metadata` accepts free-form scalars, so this is the one place a secret-shaped
    // value could reach the model if the key were copied without inspection.
    const result = await adapter.parse({
      absolutePath: path.join(REPORTS, 'credentials-sample.json'),
      root: REPORTS,
      displayPath: 'credentials-sample.json',
      limits: withLimits(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.value.definition.metadata)).not.toContain('connectionString');
    }
  });

  it('parses the subreport fixture the parent references', async () => {
    const { definition } = await parseExample('customer-address.json');
    expect(definition.sections).toHaveLength(1);
    expect(definition.tables.map((table) => table.name)).toEqual(['dbo.Customers']);
  });
});
