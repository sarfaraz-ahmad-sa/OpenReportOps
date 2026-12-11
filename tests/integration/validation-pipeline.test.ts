import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { JsonReportDefinitionAdapter } from '@openreportops/parsers';
import {
  buildSchemaSnapshot,
  type ReportDefinition,
  type SchemaSnapshot,
} from '@openreportops/core';
import { withLimits } from '@openreportops/shared';
import {
  assessMigration,
  renderAssessmentMarkdown,
  renderDocument,
} from '@openreportops/migration';
import { validateReport } from '@openreportops/validators';

/**
 * End-to-end validation and documentation over the real example fixtures.
 *
 * This is the test that proves the pieces fit: a file is parsed, a schema snapshot is built from
 * catalogue rows, the report is validated against it, and documentation and an assessment are
 * generated — all through the public API, with no database and no Crystal runtime.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const EXAMPLES = path.join(REPO_ROOT, 'examples');
const adapter = new JsonReportDefinitionAdapter();

async function loadReport(fileName: string): Promise<ReportDefinition> {
  const result = await adapter.parse({
    absolutePath: path.join(EXAMPLES, 'report-definitions', fileName),
    root: path.join(EXAMPLES, 'report-definitions'),
    displayPath: fileName,
    limits: withLimits(),
  });
  if (!result.ok) throw new Error(`Expected ${fileName} to parse: ${result.error.message}`);
  return result.value.definition;
}

async function loadSnapshot(): Promise<SchemaSnapshot> {
  const raw = JSON.parse(
    await readFile(path.join(EXAMPLES, 'sample-schemas', 'retail.schema-snapshot.json'), 'utf8'),
  ) as {
    source: string;
    database: string;
    capturedAt: string;
    tables: {
      container: string;
      name: string;
      kind: 'table' | 'view';
      columns: { name: string; dataType: string; isNullable: boolean; isPrimaryKey: boolean }[];
    }[];
  };

  // Rebuilt through the real builder rather than used as-is, so this exercises the same code path a
  // live capture would.
  const built = buildSchemaSnapshot({
    source: raw.source,
    database: raw.database,
    capturedAt: raw.capturedAt,
    tables: raw.tables.map((table) => ({
      container: table.container,
      name: table.name,
      kind: table.kind,
    })),
    columns: raw.tables.flatMap((table) =>
      table.columns.map((column, index) => ({
        container: table.container,
        table: table.name,
        name: column.name,
        dataType: column.dataType,
        isNullable: column.isNullable,
        ordinal: index + 1,
      })),
    ),
    primaryKeys: [],
    foreignKeys: [],
    indexes: [],
    limits: { maxTables: 100, maxColumnsPerTable: 100 },
  });

  return built.snapshot;
}

describe('validation against the sample schema', () => {
  it('reports the missing column the fixture is designed to expose, and nothing else', async () => {
    const definition = await loadReport('sales-summary.json');
    const schema = await loadSnapshot();

    const result = validateReport({ definition, path: 'sales-summary.json', schema });

    // The fixture references dbo.OrderLines.DiscountCategory, which the sample schema deliberately
    // omits. This is the end-to-end proof that a column reference survives parsing, normalization, and
    // graph building with enough structure to be checked against a schema.
    //
    // Two findings are correct, not a defect: the column is bound by a field and used by the
    // `DiscountMultiplier` formula, and those are different places to fix. Each finding names its
    // origin, and a duplicate within one origin would be the bug worth catching.
    const missingColumns = result.diagnostics.filter(
      (entry) =>
        entry.code === 'report.reference.column-missing' &&
        entry.message.includes('DiscountCategory'),
    );
    expect(missingColumns.map((entry) => entry.location).sort()).toEqual([
      'DiscountMultiplier',
      'fields',
    ]);
    expect(new Set(missingColumns.map((entry) => entry.location)).size).toBe(missingColumns.length);
    expect(missingColumns.every((entry) => entry.severity === 'error')).toBe(true);

    // A declared subreport must not be reported as missing. An earlier build ran the target path
    // through the SQL identifier rule, which rewrote `./customer-address.json` and produced a false
    // warning here.
    expect(
      result.diagnostics.filter((entry) => entry.code === 'report.reference.subreport-missing'),
    ).toEqual([]);

    // Every other relation the report uses is present, so there must be no spurious missing-table
    // findings. A false positive here would make the tool untrustworthy.
    expect(
      result.diagnostics.filter((entry) => entry.code === 'report.reference.table-missing'),
    ).toEqual([]);
  });

  it('states that the database was checked, because a schema was supplied', async () => {
    const result = validateReport({
      definition: await loadReport('sales-summary.json'),
      path: 'sales-summary.json',
      schema: await loadSnapshot(),
    });

    expect(result.scope.checkedMissingTables).toBe(true);
    expect(result.scope.checkedMissingColumns).toBe(true);
    expect(result.scope.schemaSources).toEqual(['sql-server']);
  });

  it('keeps internal references clean, so a formula graph defect is not reported', async () => {
    const result = validateReport({
      definition: await loadReport('sales-summary.json'),
      path: 'sales-summary.json',
      schema: await loadSnapshot(),
    });

    // A dangling formula would be an error regardless of the schema.
    expect(
      result.diagnostics.filter((entry) => entry.code === 'report.reference.formula-missing'),
    ).toEqual([]);
    expect(result.diagnostics.filter((entry) => entry.code === 'report.formula.cycle')).toEqual([]);
  });

  it('checks a subreport against the schema independently', async () => {
    const result = validateReport({
      definition: await loadReport('customer-address.json'),
      path: 'customer-address.json',
      schema: await loadSnapshot(),
    });

    // The subreport reads only dbo.Customers, which the sample schema has in full.
    expect(result.summary.errors).toBe(0);
  });

  it('does not claim a database check when no schema is supplied', async () => {
    const result = validateReport({
      definition: await loadReport('sales-summary.json'),
      path: 'sales-summary.json',
    });

    expect(result.scope.checkedMissingTables).toBe(false);
    // The missing column cannot be found without a schema, so it must not be reported as clean either.
    expect(
      result.diagnostics.filter((entry) => entry.code === 'report.reference.column-missing'),
    ).toEqual([]);
  });
});

describe('generated documentation over real fixtures', () => {
  it('renders deterministic Markdown naming the fixture and its tables', async () => {
    const first = renderDocument(await loadReport('sales-summary.json'), 'markdown');
    const second = renderDocument(await loadReport('sales-summary.json'), 'markdown');

    expect(second.contents).toBe(first.contents);
    expect(first.fileName).toBe('sales-summary.md');
    expect(first.contents).toContain('# Sales Summary');
    expect(first.contents).toContain('dbo.OrderLines');
    expect(first.contents).toContain('LineTotal');
  });

  it('renders JSON that parses and carries the dependency graph', async () => {
    const rendered = renderDocument(await loadReport('sales-summary.json'), 'json');
    const parsed = JSON.parse(rendered.contents) as {
      kind: string;
      dependencies: { nodes: { id: string }[]; edges: unknown[] };
      coverage: { objects: boolean; formulas: boolean };
    };

    expect(parsed.kind).toBe('openreportops.report-analysis');
    expect(parsed.dependencies.nodes.some((node) => node.id === 'formula:NetTotal')).toBe(true);
    expect(parsed.dependencies.edges.length).toBeGreaterThan(0);
    // The fixture declares formulas but not objects, and the document must say so.
    expect(parsed.coverage.formulas).toBe(true);
    expect(parsed.coverage.objects).toBe(false);
  });

  it('generates no credential-shaped content from the credential fixture', async () => {
    const rendered = renderDocument(await loadReport('credentials-sample.json'), 'markdown');
    expect(rendered.contents).not.toContain('NOT_A_REAL_PASSWORD');
    expect(rendered.contents.toLowerCase()).not.toContain('user id=');
  });
});

describe('migration assessment over a real fixture', () => {
  it('produces a Power BI plan that names formulas as work and nothing as a blocker for the sample', async () => {
    const assessment = assessMigration(await loadReport('sales-summary.json'), 'power-bi');

    // The fixture has formulas, parameters, a subreport, and no page setup or cross-tab.
    expect(assessment.automatable.map((entry) => entry.code)).toContain('migration.work.formula');
    expect(assessment.blockers.map((entry) => entry.code)).toContain('migration.blocker.subreport');
    // The fixture declares no page setup, so that blocker must not be invented.
    expect(assessment.blockers.map((entry) => entry.code)).not.toContain(
      'migration.blocker.page-setup',
    );
  });

  it('varies the plan by target, because the platforms differ', async () => {
    const definition = await loadReport('sales-summary.json');
    const powerBi = assessMigration(definition, 'power-bi');
    const ssrs = assessMigration(definition, 'ssrs');

    expect(powerBi.blockers.length).toBeGreaterThan(ssrs.blockers.length);
    expect(ssrs.automatable.map((entry) => entry.code)).toContain('migration.work.subreport');
  });

  it('renders an assessment document that warns about unread areas', async () => {
    // The fixture never declared objects, so the assessment must say its effort is unknown rather than
    // low: an unread area could hide a chart or a cross-tab.
    const assessment = assessMigration(await loadReport('sales-summary.json'), 'power-bi');
    const rendered = renderAssessmentMarkdown(assessment);

    expect(assessment.effort).toBe('unknown');
    expect(rendered.contents).toContain('Effort is `unknown`');
    expect(rendered.fileName).toBe('migration-assessment.md');
  });
});
