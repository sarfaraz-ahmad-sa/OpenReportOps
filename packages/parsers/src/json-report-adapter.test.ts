import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withLimits } from '@openreportops/shared';
import { normalizeIdentifier, tokenizeExpression, type ParseRequest } from '@openreportops/core';

import {
  FORMAT_SNIFF_BYTES,
  JsonReportDefinitionAdapter,
  KNOWN_FORMATS,
  REPORT_DEFINITION_FORMAT,
  findSensitiveKeys,
  routePath,
} from './index.js';

const adapter = new JsonReportDefinitionAdapter();

let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'oro-parser-'));
});

afterAll(() => {
  // The OS cleans the temporary tree; deleting it here would only risk masking a result.
});

async function writeFixture(name: string, contents: unknown): Promise<string> {
  const file = path.join(directory, name);
  await writeFile(
    file,
    typeof contents === 'string' ? contents : JSON.stringify(contents, null, 2),
    'utf8',
  );
  return file;
}

function request(absolutePath: string, overrides: Partial<ParseRequest> = {}): ParseRequest {
  return {
    absolutePath,
    root: directory,
    displayPath: path.relative(directory, absolutePath),
    limits: withLimits(),
    ...overrides,
  };
}

const minimalDocument = {
  format: REPORT_DEFINITION_FORMAT,
  formatVersion: '1.0',
  report: { name: 'Minimal' },
};

describe('format detection', () => {
  it('claims a file that declares the OpenReportOps format', async () => {
    const file = await writeFixture('claims.json', minimalDocument);
    await expect(adapter.canParse(request(file))).resolves.toBe(true);
  });

  it('does not claim unrelated JSON', async () => {
    const file = await writeFixture('package.json', { name: 'something-else', dependencies: {} });
    await expect(adapter.canParse(request(file))).resolves.toBe(false);
  });

  it('does not claim a non-json extension', async () => {
    const file = await writeFixture('report.rpt', minimalDocument);
    await expect(adapter.canParse(request(file))).resolves.toBe(false);
  });

  it('decides using a bounded prefix read', async () => {
    // A large file whose marker sits beyond the sniff window must not be claimed, which is
    // what keeps directory-wide routing to one small read per candidate.
    const padding = 'x'.repeat(FORMAT_SNIFF_BYTES + 64);
    const file = await writeFixture(
      'late-marker.json',
      `{"note":"${padding}","format":"${REPORT_DEFINITION_FORMAT}","formatVersion":"1.0","report":{"name":"Late"}}`,
    );
    await expect(adapter.canParse(request(file))).resolves.toBe(false);

    const parsed = await adapter.parse(request(file));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.diagnostics.map((entry) => entry.code)).toContain(
        'report.format.marker-misplaced',
      );
    }
  });

  it('reports an unsupported format rather than a generic failure', async () => {
    const file = await writeFixture('sheet.json', {
      format: 'someother.format',
      formatVersion: '1',
      report: { name: 'x' },
    });
    const decision = await routePath(file, [adapter]);
    expect(decision.status).toBe('unsupported');
    if (decision.status === 'unsupported') expect(decision.extension).toBe('json');
  });

  it('routes a valid definition to the adapter', async () => {
    const file = await writeFixture('routes.json', minimalDocument);
    const decision = await routePath(file, [adapter]);
    expect(decision).toEqual({ status: 'routed', adapter });
  });

  it('surfaces ambiguity instead of picking by registration order', async () => {
    const file = await writeFixture('ambiguous.json', minimalDocument);
    const decision = await routePath(file, [adapter, adapter]);
    expect(decision.status).toBe('ambiguous');
  });

  it('lists known formats including ones it cannot parse', () => {
    const rpt = KNOWN_FORMATS.find((format) => format.id === 'crystal-reports.rpt');
    expect(rpt?.parsed).toBe(false);
    expect(rpt?.note).toMatch(/does not parse/i);
  });
});

describe('parse failures', () => {
  it('rejects malformed JSON with a message that names the problem', async () => {
    const file = await writeFixture('broken.json', '{ "format": "x", ');
    const result = await adapter.parse(request(file));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('invalid-content');
      expect(result.error.message).toMatch(/not valid JSON/);
    }
  });

  it('rejects a top-level array', async () => {
    const file = await writeFixture('array.json', '[]');
    const result = await adapter.parse(request(file));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toMatch(/top level/);
  });

  it('rejects a document missing required keys and names the offending path', async () => {
    const file = await writeFixture('incomplete.json', {
      format: REPORT_DEFINITION_FORMAT,
      formatVersion: '1.0',
    });
    const result = await adapter.parse(request(file));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toMatch(/report/);
  });

  it('rejects an unsupported format version', async () => {
    const file = await writeFixture('v2.json', { ...minimalDocument, formatVersion: '2.0' });
    const result = await adapter.parse(request(file));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('unsupported-format');
      expect(result.error.message).toMatch(/1\.0/);
    }
  });

  it('refuses a file larger than the limit without reading it fully', async () => {
    const file = await writeFixture('big.json', minimalDocument);
    const result = await adapter.parse(
      request(file, { limits: withLimits({ maxFileSizeBytes: 16 }) }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('too-large');
      expect(result.error.message).toMatch(/limit/);
    }
  });

  it('reports a missing file as invalid content', async () => {
    const result = await adapter.parse(request(path.join(directory, 'does-not-exist.json')));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('invalid-content');
  });

  it('never echoes file contents or paths in a failure message', async () => {
    const file = await writeFixture('secret-ish.json', {
      format: REPORT_DEFINITION_FORMAT,
      password: 'hunter2hunter2',
    });
    const result = await adapter.parse(request(file));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).not.toContain('hunter2');
  });
});

describe('expression tokenizing', () => {
  it('extracts field, formula, parameter, and running-total tokens with positions', () => {
    const tokens = tokenizeExpression(
      '{@LineTotal} * {dbo.OrderLines.Quantity} + {?Tax} + {#RunningTotal}',
    );
    expect(tokens.map((token) => token.kind)).toEqual([
      'formula',
      'database-field',
      'parameter',
      'running-total',
    ]);
    expect(tokens.map((token) => token.reference)).toEqual([
      'LineTotal',
      'dbo.OrderLines.Quantity',
      'Tax',
      'RunningTotal',
    ]);
    expect(tokens[1]?.container).toBe('dbo.OrderLines');
    expect(tokens[1]?.member).toBe('Quantity');
    expect(tokens[0]?.start).toBe(0);
  });

  it('ignores empty, escaped, and unbalanced braces', () => {
    expect(tokenizeExpression('{} and \\{literal} and {unbalanced')).toEqual([]);
  });

  it('does not consume an over-long expression', () => {
    expect(tokenizeExpression('{a}'.repeat(60_000))).toEqual([]);
  });

  it('never evaluates the expression it tokenizes', () => {
    // A formula that would have side effects if evaluated is just text to the tokenizer.
    const tokens = tokenizeExpression('{@x} + require("node:child_process").execSync("id")');
    expect(tokens.map((token) => token.reference)).toEqual(['x']);
  });

  it('normalizes quoted identifiers so platforms compare equal', () => {
    expect(normalizeIdentifier('[dbo].[Orders]')).toBe('dbo.Orders');
    expect(normalizeIdentifier('"dbo"."Orders"')).toBe('dbo.Orders');
    expect(normalizeIdentifier('`dbo`.`Orders`')).toBe('dbo.Orders');
  });
});

describe('sensitive key detection', () => {
  it('finds secrets at any depth and reports only their location', () => {
    const found = findSensitiveKeys({
      dataSources: [{ kind: 'sql-server', connectionString: 'Server=x;Password=y' }],
      nested: { deep: { apiKey: 'abc' } },
    });
    expect(found).toEqual(['/dataSources/0/connectionString', '/nested/deep/apiKey']);
    for (const entry of found) expect(entry).not.toMatch(/Server=x|abc/);
  });

  it('ignores innocuous keys and survives hostile shapes', () => {
    expect(findSensitiveKeys({ name: 'Sales', server: 'example.invalid' })).toEqual([]);
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(() => findSensitiveKeys(circular)).not.toThrow();
  });
});
