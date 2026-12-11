import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ReportEngine } from '@openreportops/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PROMPT_NAMES } from './prompts.js';
import { RESOURCE_URIS } from './resources.js';
import { createServer, TOOL_NAMES } from './server.js';

/**
 * End-to-end MCP tests.
 *
 * These drive the server with the official SDK client over a real transport pair, which is what makes
 * them worth having: a hand-written test that called the tool functions directly would never catch a
 * registration mistake, a schema that the client rejects, or a result shape the protocol cannot carry.
 *
 * In-memory transport is used rather than stdio so the test can run in-process and stay fast. The stdio
 * path is covered separately by the CLI smoke test, which starts the real process.
 */

const report = (name: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    format: 'openreportops.report-definition',
    formatVersion: '1.0',
    report: { name },
    parameters: [{ name: 'Region', valueType: 'string', required: true }],
    fields: [{ name: 'Amount', dataType: 'number', source: 'dbo.Orders.Amount' }],
    formulas: [{ name: 'Double', text: '{dbo.Orders.Amount} * 2' }],
    tables: [{ name: 'dbo.Orders', kind: 'table' }],
    sections: [{ name: 'Detail', kind: 'detail', fields: ['Amount'] }],
    ...extra,
  });

/**
 * Extracts the text of a resource content entry.
 *
 * The protocol allows either `text` or `blob`, so the helper narrows rather than assuming: a resource
 * that returned a blob would otherwise be read as an empty object and the assertion would pass for the
 * wrong reason.
 */
function resourceText(entry: unknown): string {
  if (typeof entry === 'object' && entry !== null && 'text' in entry) {
    const text = (entry as { text?: unknown }).text;
    return typeof text === 'string' ? text : '{}';
  }
  return '{}';
}

/** Reads the structured payload from a tool result, failing loudly when the shape is wrong. */
function payloadOf(result: unknown): Record<string, unknown> {
  const structured = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
  if (structured === undefined) throw new Error('expected structuredContent on the tool result');
  return structured;
}

let root: string;
let client: Client;

beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'oro-mcp-'));
  root = path.join(base, 'root');
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'sales.json'), report('Sales Summary'), 'utf8');
  await writeFile(path.join(root, 'other.json'), report('Other Report'), 'utf8');
  await writeFile(
    path.join(root, 'broken.json'),
    '{ "format": "openreportops.report-definition", ',
    'utf8',
  );

  const server = createServer(new ReportEngine({ root }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'openreportops-test', version: '0.0.0' });

  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
});

afterAll(async () => {
  await client.close();
});

describe('tool registration', () => {
  it('exposes every documented tool', async () => {
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();

    expect(names).toEqual([...TOOL_NAMES].sort());
  });

  it('gives every tool a description and a valid input schema', async () => {
    const listed = await client.listTools();

    for (const tool of listed.tools) {
      // A tool with no description is unusable: a model decides whether to call it from that text.
      expect(tool.description, tool.name).toBeTruthy();
      expect(tool.inputSchema, tool.name).toBeDefined();
      // Read-only is declared, so a client can reason about side effects without trusting prose.
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    }
  });
});

describe('inspection tools', () => {
  it('inspects a report and reports coverage alongside counts', async () => {
    const result = payloadOf(
      await client.callTool({ name: 'report_inspect', arguments: { path: 'sales.json' } }),
    );

    expect(result['ok']).toBe(true);
    const payload = result['result'] as {
      report: { name: string };
      coverage: { objects: boolean };
      counts: { formulas: number };
    };

    expect(payload.report.name).toBe('Sales Summary');
    expect(payload.counts.formulas).toBe(1);
    // The fixture declares no objects, and coverage must say so rather than implying there are none.
    expect(payload.coverage.objects).toBe(false);
  });

  it('returns each asset list with its own coverage flag', async () => {
    const formulas = payloadOf(
      await client.callTool({ name: 'report_get_formulas', arguments: { path: 'sales.json' } }),
    );
    const payload = formulas['result'] as {
      coverageFormulas: boolean;
      formulas: { text: string }[];
    };

    expect(payload.coverageFormulas).toBe(true);
    expect(payload.formulas[0]?.text).toBe('{dbo.Orders.Amount} * 2');
  });

  it('lists every readable report and skips the unreadable one', async () => {
    const result = payloadOf(await client.callTool({ name: 'report_inventory', arguments: {} }));
    const payload = result['result'] as { count: number; reports: { name: string }[] };

    expect(payload.count).toBe(2);
    expect(payload.reports.map((entry) => entry.name).sort()).toEqual([
      'Other Report',
      'Sales Summary',
    ]);
  });

  it('answers the dependency question with a graph', async () => {
    const result = payloadOf(
      await client.callTool({ name: 'report_get_dependencies', arguments: { path: 'sales.json' } }),
    );
    const payload = result['result'] as { nodes: { id: string }[]; edges: unknown[] };

    expect(payload.nodes.some((node) => node.id === 'formula:Double')).toBe(true);
    expect(payload.edges.length).toBeGreaterThan(0);
  });

  it('returns metadata without any connection detail', async () => {
    const result = payloadOf(
      await client.callTool({ name: 'report_get_metadata', arguments: { path: 'sales.json' } }),
    );
    const serialized = JSON.stringify(result).toLowerCase();

    expect(serialized).not.toContain('password');
    expect(serialized).not.toContain('connectionstring');
  });
});

describe('validation tools', () => {
  it('states that database checks were not performed when no schema was supplied', async () => {
    const result = payloadOf(
      await client.callTool({ name: 'report_validate', arguments: { path: 'sales.json' } }),
    );
    const payload = result['result'] as {
      scope: { checkedMissingTables: boolean; checkedMissingColumns: boolean };
    };

    // The central guarantee, asserted through the real protocol: "no errors" must not become
    // "the database was verified".
    expect(payload.scope.checkedMissingTables).toBe(false);
    expect(payload.scope.checkedMissingColumns).toBe(false);
  });

  it('reports a column missing from a supplied snapshot', async () => {
    const schema = {
      kind: 'openreportops.schema-snapshot',
      version: 1,
      source: 'sql-server',
      capturedAt: '2026-01-01T00:00:00.000Z',
      tables: [
        {
          container: 'dbo',
          name: 'Orders',
          kind: 'table',
          columns: [
            { name: 'OrderId', dataType: 'int', isNullable: false, isPrimaryKey: true, ordinal: 1 },
            // `Amount` is deliberately absent.
          ],
        },
      ],
    };

    const result = payloadOf(
      await client.callTool({ name: 'report_validate', arguments: { path: 'sales.json', schema } }),
    );
    const payload = result['result'] as {
      scope: { checkedMissingColumns: boolean };
      findings: { code: string; message: string }[];
    };

    expect(payload.scope.checkedMissingColumns).toBe(true);
    expect(payload.findings.some((entry) => entry.code === 'report.reference.column-missing')).toBe(
      true,
    );
  });

  it('answers database verification with checked: false rather than an empty pass', async () => {
    const result = payloadOf(
      await client.callTool({ name: 'report_verify_database', arguments: { path: 'sales.json' } }),
    );
    const payload = result['result'] as { checked: boolean; reason: string };

    expect(payload.checked).toBe(false);
    expect(payload.reason).toMatch(/not performed/);
  });

  it('keeps dependency findings narrow', async () => {
    const result = payloadOf(
      await client.callTool({
        name: 'report_check_dependencies',
        arguments: { path: 'sales.json' },
      }),
    );
    const payload = result['result'] as { cycles: unknown[]; unresolvedReferences: unknown[] };

    expect(payload.cycles).toEqual([]);
    expect(Array.isArray(payload.unresolvedReferences)).toBe(true);
  });
});

describe('comparison tools', () => {
  it('reports differences and a summary', async () => {
    const result = payloadOf(
      await client.callTool({
        name: 'report_compare',
        arguments: { left: 'sales.json', right: 'other.json' },
      }),
    );
    const payload = result['result'] as { summary: { changed: number }; differences: unknown[] };

    // Both fixtures carry the same name field value in `report.name`? No: they differ, so a property
    // change must be reported.
    expect(payload.summary.changed).toBeGreaterThan(0);
    expect(Array.isArray(payload.differences)).toBe(true);
  });

  it('treats report_diff as the same operation', async () => {
    const compared = payloadOf(
      await client.callTool({
        name: 'report_compare',
        arguments: { left: 'sales.json', right: 'other.json' },
      }),
    );
    const diffed = payloadOf(
      await client.callTool({
        name: 'report_diff',
        arguments: { left: 'sales.json', right: 'other.json' },
      }),
    );

    expect(diffed['result']).toEqual(compared['result']);
  });
});

describe('documentation and migration tools', () => {
  it('generates Markdown documentation deterministically', async () => {
    const first = payloadOf(
      await client.callTool({ name: 'report_document', arguments: { path: 'sales.json' } }),
    );
    const second = payloadOf(
      await client.callTool({ name: 'report_document', arguments: { path: 'sales.json' } }),
    );

    const contents = (first['result'] as { contents: string }).contents;
    expect(contents).toContain('# Sales Summary');
    expect(contents).toBe((second['result'] as { contents: string }).contents);
  });

  it('assesses migration and reports an unknown effort for an unread area', async () => {
    const result = payloadOf(
      await client.callTool({
        name: 'report_migration_assess',
        arguments: { path: 'sales.json', target: 'power-bi' },
      }),
    );
    const payload = result['result'] as { effort: string; blockers: unknown[] };

    // The fixture never declared its objects, so the assessment must not claim a low effort.
    expect(payload.effort).toBe('unknown');
  });

  it('exports a bundle containing the analysis, the validation scope, and the assessment', async () => {
    const result = payloadOf(
      await client.callTool({ name: 'report_export_analysis', arguments: { path: 'sales.json' } }),
    );
    const payload = result['result'] as {
      analysis: { kind: string };
      validation: { scope: { checkedMissingTables: boolean } };
      assessment: { effort: string };
    };

    expect(payload.analysis.kind).toBe('openreportops.report-analysis');
    expect(payload.validation.scope.checkedMissingTables).toBe(false);
    expect(payload.assessment.effort).toBeTruthy();
  });
});

describe('failure handling', () => {
  it('rejects a path outside the root with a code, not a stack trace', async () => {
    const result = await client.callTool({
      name: 'report_inspect',
      arguments: { path: '../../etc/passwd' },
    });
    const payload = payloadOf(result);

    expect(payload['ok']).toBe(false);
    const error = payload['error'] as { code: string; message: string };
    expect(error.code).toBe('ERR_PATH_REJECTED');
    // No internal detail, and no echo of the rejected path.
    expect(error.message).not.toContain('passwd');
    expect(JSON.stringify(result)).not.toContain('at ');
  });

  it('marks a failed call as an error so a client can tell it apart from a finding', async () => {
    const result = await client.callTool({
      name: 'report_inspect',
      arguments: { path: 'missing.json' },
    });
    expect((result as { isError?: boolean }).isError).toBe(true);
  });

  it('does not mark a validation with findings as an error', async () => {
    // A report with problems is a successful call: reporting it as an error would teach a model to retry.
    const result = await client.callTool({
      name: 'report_validate',
      arguments: { path: 'sales.json' },
    });
    expect((result as { isError?: boolean }).isError).toBeUndefined();
  });

  it('refuses malformed content without echoing the file', async () => {
    const result = await client.callTool({
      name: 'report_inspect',
      arguments: { path: 'broken.json' },
    });
    const payload = payloadOf(result);
    const error = payload['error'] as { code: string; message: string };

    expect(error.code).toBe('ERR_INVALID_CONTENT');
    expect(error.message).not.toContain('{ "format"');
  });

  it('answers a schema violation with a structured error rather than crashing', async () => {
    // The protocol reports a bad argument as an error result rather than a thrown exception, which is
    // the better behaviour: the client gets a diagnosable answer and the server stays up.
    const result = await client.callTool({
      name: 'report_inspect',
      // Deliberately the wrong type, to prove the schema rejects it before the tool runs.
      arguments: { path: 42 },
    });

    expect(result.isError).toBe(true);
    const serialized = JSON.stringify(result);
    // No internal detail escapes, even on a validation failure.
    expect(serialized).not.toMatch(/node_modules|\/Users\//);
  });
});

describe('resources and prompts', () => {
  it('publishes the capability, limit, and format resources', async () => {
    const listed = await client.listResources();
    const uris = listed.resources.map((resource) => resource.uri).sort();
    expect(uris).toEqual(Object.values(RESOURCE_URIS).sort());
  });

  it('returns adapter capabilities that never overstate an area', async () => {
    const read = await client.readResource({ uri: RESOURCE_URIS.capabilities });
    const parsed = JSON.parse(resourceText(read.contents[0])) as {
      adapters: { capabilities: Record<string, boolean> }[];
      note: string;
    };

    expect(parsed.adapters.length).toBeGreaterThan(0);
    // The note is what stops a reader from treating a false flag as "the report has none".
    expect(parsed.note).toMatch(/never means the area is absent/);
  });

  it('returns the effective limits', async () => {
    const read = await client.readResource({ uri: RESOURCE_URIS.limits });
    const parsed = JSON.parse(resourceText(read.contents[0])) as {
      limits: { maxFileSizeBytes: number };
    };

    expect(parsed.limits.maxFileSizeBytes).toBeGreaterThan(0);
  });

  it('publishes every prompt with a description', async () => {
    const listed = await client.listPrompts();
    const names = listed.prompts.map((prompt) => prompt.name).sort();

    expect(names).toEqual([...PROMPT_NAMES].sort());
    for (const prompt of listed.prompts) expect(prompt.description, prompt.name).toBeTruthy();
  });

  it('renders a prompt that instructs the assistant not to overstate', async () => {
    const rendered = await client.getPrompt({
      name: 'find-missing-fields',
      arguments: { path: 'sales.json' },
    });
    const text = rendered.messages
      .map((message) => (message.content.type === 'text' ? message.content.text : ''))
      .join(' ');

    expect(text).toContain('report_verify_database');
    expect(text).toMatch(/do not describe the report as verified/);
  });

  it('renders a migration prompt that forbids presenting unknown as low', async () => {
    const rendered = await client.getPrompt({
      name: 'plan-migration',
      arguments: { path: 'sales.json', target: 'power-bi' },
    });
    const text = rendered.messages
      .map((message) => (message.content.type === 'text' ? message.content.text : ''))
      .join(' ');

    expect(text).toMatch(/Do not present an unknown as a low effort/);
  });
});
