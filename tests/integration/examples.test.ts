import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { withLimits, DEFAULT_LIMITS, type ResourceLimits } from '@openreportops/shared';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const EXAMPLES = path.join(REPO_ROOT, 'examples');

async function readJson(relativePath: string): Promise<unknown> {
  const contents = await readFile(path.join(EXAMPLES, relativePath), 'utf8');
  return JSON.parse(contents);
}

/**
 * These tests guard the example artifacts that documentation, tutorials, and later
 * phases depend on. They assert the fixtures are still well-formed and that the
 * deliberately-broken ones stay broken, so a later test cannot accidentally "fix"
 * a fixture and silently invalidate the scenario it exists to cover.
 */
describe('example report definitions', () => {
  it('parses the sales summary fixture as JSON', async () => {
    const parsed = await readJson('report-definitions/sales-summary.json');
    expect(parsed).toMatchObject({
      format: 'openreportops.report-definition',
      report: { name: 'Sales Summary' },
    });
  });

  it('keeps the sales summary fixture self-consistent', async () => {
    const report = (await readJson('report-definitions/sales-summary.json')) as {
      fields: { name: string; source?: string }[];
      formulas: { name: string; text: string }[];
      sections: { name: string; fields: string[] }[];
      subreports: { target: string }[];
      dependencies: { tables: { name: string }[] };
    };

    const fieldNames = new Set(report.fields.map((field) => field.name));
    const formulaNames = new Set(report.formulas.map((formula) => formula.name));
    const known = new Set([...fieldNames, ...formulaNames]);

    // Every field a section renders must exist as a field or formula, otherwise the
    // example teaches users something that would fail validation.
    for (const section of report.sections) {
      for (const rendered of section.fields) {
        const isAggregate =
          rendered.startsWith('SumOf') || rendered === 'Title' || rendered === 'GrandTotal';
        if (!isAggregate) {
          expect(known, `section ${section.name} renders unknown field ${rendered}`).toContain(
            rendered,
          );
        }
      }
    }

    // The fixture must contain a dedicated-table dependency for each table it uses.
    const declaredTables = new Set(report.dependencies.tables.map((table) => table.name));
    for (const field of report.fields) {
      if (field.source?.includes('.')) {
        const table = field.source.split('.').slice(0, 2).join('.');
        expect(declaredTables).toContain(table);
      }
    }
  });

  it('keeps the malformed fixture malformed', async () => {
    await expect(readJson('report-definitions/malformed.json')).rejects.toThrow();
  });

  it('documents a missing column scenario in the sample schema', async () => {
    const schema = (await readJson('sample-schemas/retail.schema-snapshot.json')) as {
      tables: { name: string; columns: { name: string }[] }[];
    };
    const orderLines = schema.tables.find((table) => table.name === 'OrderLines');
    expect(orderLines).toBeDefined();
    const columnNames = orderLines!.columns.map((column) => column.name);
    expect(columnNames).not.toContain('DiscountCategory');
  });
});

describe('sample schema snapshot', () => {
  it('matches the SchemaSnapshot contract shape', async () => {
    const schema = (await readJson('sample-schemas/retail.schema-snapshot.json')) as Record<
      string,
      unknown
    >;
    expect(schema.kind).toBe('openreportops.schema-snapshot');
    expect(schema.version).toBe(1);
    expect(typeof schema.capturedAt).toBe('string');
    expect(Array.isArray(schema.tables)).toBe(true);
  });

  it('contains no credential-bearing field names', async () => {
    const raw = await readFile(
      path.join(EXAMPLES, 'sample-schemas/retail.schema-snapshot.json'),
      'utf8',
    );
    for (const forbidden of ['password', 'pwd', 'connectionString', 'user id', 'secret', 'token']) {
      expect(raw.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });
});

describe('resource limit defaults used by examples', () => {
  it('keeps every example file well under the default size limit', async () => {
    const files = [
      'report-definitions/sales-summary.json',
      'report-definitions/customer-address.json',
      'sample-schemas/retail.schema-snapshot.json',
    ];
    for (const file of files) {
      const { size } = await readFile(path.join(EXAMPLES, file)).then((buffer) => ({
        size: buffer.byteLength,
      }));
      expect(size, file).toBeLessThan(DEFAULT_LIMITS.maxFileSizeBytes);
    }
  });

  it('exposes a limits object that callers can narrow', () => {
    const narrowed: ResourceLimits = withLimits({ maxDepth: 1 });
    expect(narrowed.maxDepth).toBe(1);
    expect(narrowed.maxFiles).toBe(DEFAULT_LIMITS.maxFiles);
  });
});
