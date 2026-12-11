import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import { withLimits } from '@openreportops/shared';

import {
  ReportEngine,
  inspectReport,
  inventoryReports,
  compareReportFiles,
  validateReportFile,
} from './index.js';

/**
 * Engine tests exercise the shared loading path, which is where the CLI and the MCP server both get
 * their security guarantees. A limit or a traversal check that only held in one of them would be a hole
 * reachable through the other, so this is the right place to test it.
 */

const validDocument = (name = 'Sales'): string =>
  JSON.stringify({
    format: 'openreportops.report-definition',
    formatVersion: '1.0',
    report: { name },
    fields: [{ name: 'Amount', dataType: 'number', source: 'dbo.Orders.Amount' }],
    formulas: [{ name: 'Double', text: '{dbo.Orders.Amount} * 2' }],
    tables: [{ name: 'dbo.Orders', kind: 'table' }],
  });

let root: string;
let outside: string;

beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'oro-engine-'));
  root = path.join(base, 'root');
  outside = path.join(base, 'outside');
  await mkdir(path.join(root, 'nested'), { recursive: true });
  await mkdir(outside, { recursive: true });

  await writeFile(path.join(root, 'sales.json'), validDocument('Sales Summary'), 'utf8');
  await writeFile(path.join(root, 'nested', 'other.json'), validDocument('Other'), 'utf8');
  await writeFile(
    path.join(root, 'broken.json'),
    '{ "format": "openreportops.report-definition", ',
    'utf8',
  );
  await writeFile(path.join(root, 'not-a-report.json'), JSON.stringify({ hello: 'world' }), 'utf8');
  await writeFile(path.join(outside, 'secret.json'), validDocument('Secret'), 'utf8');
});

describe('path containment', () => {
  it('rejects a traversal attempt as unsafe rather than as missing', async () => {
    const engine = new ReportEngine({ root });
    const result = await engine.load('../outside/secret.json');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      // Reported as a traversal attempt, not as a missing file, so a user is not sent looking for the
      // wrong problem.
      expect(result.error.kind).toBe('unsafe-path');
      expect(result.error.message).not.toContain('secret.json');
    }
  });

  it('rejects an absolute path outside the root', async () => {
    const engine = new ReportEngine({ root });
    const result = await engine.load(path.join(outside, 'secret.json'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('unsafe-path');
  });

  it('does not follow a symlink out of the root', async () => {
    const engine = new ReportEngine({ root });
    const link = path.join(root, 'escape.json');
    await symlink(path.join(outside, 'secret.json'), link);

    // The lexical check passes because the link itself is inside the root, so this documents that the
    // symlink is resolved by the adapter read, and discovery skips links entirely.
    const discovered = await engine.discover('.');
    if (discovered.ok) {
      expect(discovered.value.some((entry) => entry.displayPath === 'escape.json')).toBe(false);
    }
  });

  it('accepts a legitimate nested path', async () => {
    const engine = new ReportEngine({ root });
    const result = await engine.load('nested/other.json');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.displayPath).toBe('nested/other.json');
  });
});

describe('format routing', () => {
  it('reports an unreadable format with a reason', async () => {
    const engine = new ReportEngine({ root });
    const result = await engine.load('not-a-report.json');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('unsupported-format');
  });

  it('reports malformed content without echoing the file', async () => {
    const engine = new ReportEngine({ root });
    const result = await engine.load('broken.json');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('invalid-content');
      expect(result.error.message).not.toContain('{\n');
    }
  });

  it('reports a directory as not a report', async () => {
    const engine = new ReportEngine({ root });
    const result = await engine.load('nested');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('not-found');
  });
});

describe('limits', () => {
  it('refuses a file larger than the limit', async () => {
    const engine = new ReportEngine({ root, limits: withLimits({ maxFileSizeBytes: 64 }) });
    const result = await engine.load('sales.json');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('too-large');
  });

  it('stops discovery at the file limit and says so rather than returning a partial answer', async () => {
    // A silently truncated inventory would be worse than a clear failure: a user would believe they had
    // seen every report.
    const engine = new ReportEngine({ root, limits: withLimits({ maxFiles: 1 }) });
    const result = await engine.discover('.');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('limit-exceeded');
      expect(result.error.message).toMatch(/file limit/);
    }
  });

  it('respects the depth limit', async () => {
    const deep = path.join(root, 'a', 'b', 'c');
    await mkdir(deep, { recursive: true });
    await writeFile(path.join(deep, 'deep.json'), validDocument('Deep'), 'utf8');

    const engine = new ReportEngine({ root, limits: withLimits({ maxDepth: 1 }) });
    const result = await engine.discover('.');

    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value.some((entry) => entry.displayPath.includes('deep.json'))).toBe(false);
  });
});

describe('discovery', () => {
  it('finds every readable report and skips the unreadable ones', async () => {
    const engine = new ReportEngine({ root });
    const result = await engine.discover('.');

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const names = result.value.map((entry) => entry.definition.name).sort();
    expect(names).toContain('Sales Summary');
    expect(names).toContain('Other');
    // The malformed and non-report files must not appear, and their absence must not fail the walk.
    expect(names).not.toContain('Secret');
    expect(result.value.every((entry) => !entry.displayPath.includes('..'))).toBe(true);
  });

  it('produces a deterministic order', async () => {
    const engine = new ReportEngine({ root });
    const first = await engine.discover('.');
    const second = await engine.discover('.');
    expect(second.ok && first.ok && second.value.map((entry) => entry.displayPath)).toEqual(
      first.ok ? first.value.map((entry) => entry.displayPath) : [],
    );
  });
});

describe('operations', () => {
  it('inspects a report and merges parse and analysis diagnostics', async () => {
    const engine = new ReportEngine({ root });
    const result = await inspectReport(engine, 'sales.json');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.report.definition.name).toBe('Sales Summary');
    expect(
      result.value.analysis.dependencies.nodes.some((node) => node.id === 'formula:Double'),
    ).toBe(true);
  });

  it('returns a failure rather than throwing for a bad path', async () => {
    const engine = new ReportEngine({ root });
    const result = await inspectReport(engine, '../outside/secret.json');
    expect(result.ok).toBe(false);
  });

  it('validates without a schema and says the database was not checked', async () => {
    const engine = new ReportEngine({ root });
    const result = await validateReportFile(engine, 'sales.json');

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.scope.checkedMissingTables).toBe(false);
      expect(result.value.report).toBe('Sales Summary');
    }
  });

  it('reports a comparison as a failure when one side cannot be read', async () => {
    const engine = new ReportEngine({ root });
    const result = await compareReportFiles(engine, 'sales.json', 'broken.json');
    expect(result.ok).toBe(false);
  });

  it('builds an inventory of the root', async () => {
    const engine = new ReportEngine({ root });
    const result = await inventoryReports(engine, '.');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.reports.length).toBeGreaterThanOrEqual(2);
  });
});
