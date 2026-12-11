import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Stdio smoke test.
 *
 * The in-process tests cover the tools; this one covers the part they cannot: that the built binary
 * actually starts, speaks the protocol on stdin and stdout, and keeps its diagnostics on stderr. A
 * server that wrote a log line to stdout would pass every in-process test and be completely broken
 * over a real transport.
 */

// One level up from `src/` is the package root, which is where `dist/` lives.
const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAIN = path.join(PACKAGE_ROOT, 'dist', 'main.js');

let root: string;
let client: Client;

beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'oro-mcp-stdio-'));
  root = path.join(base, 'root');
  await mkdir(root, { recursive: true });
  await writeFile(
    path.join(root, 'sales.json'),
    JSON.stringify({
      format: 'openreportops.report-definition',
      formatVersion: '1.0',
      report: { name: 'Stdio Sales' },
      fields: [{ name: 'Amount', dataType: 'number' }],
    }),
    'utf8',
  );

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MAIN, '--root', root],
    // stderr is captured so a startup failure can be reported, and so the test can prove that nothing
    // was written to stdout outside the protocol.
    stderr: 'pipe',
  });

  client = new Client({ name: 'openreportops-stdio-test', version: '0.0.0' });
  await client.connect(transport);
}, 30_000);

afterAll(async () => {
  await client.close();
});

describe('stdio transport', () => {
  it('answers a tool call over a real pipe', async () => {
    const result = await client.callTool({
      name: 'report_inspect',
      arguments: { path: 'sales.json' },
    });
    const payload = (result as { structuredContent?: Record<string, unknown> }).structuredContent;

    expect(payload?.['ok']).toBe(true);
    const inner = payload?.['result'] as { report: { name: string } };
    expect(inner.report.name).toBe('Stdio Sales');
  });

  it('lists its tools over a real pipe', async () => {
    const listed = await client.listTools();
    expect(listed.tools.length).toBeGreaterThanOrEqual(20);
  });
});

describe('process entry point', () => {
  it('refuses to start without a root, on stderr, with a non-zero exit code', async () => {
    // A server that defaulted its root to the working directory could expose whatever happened to be
    // there, so this refusal is a security property rather than a usability one.
    const started = await runProcess([MAIN]);
    expect(started.code).toBe(2);
    expect(started.stderr).toMatch(/--root is required/);
    // Nothing was written to stdout, so a client would never see this as a protocol message.
    expect(started.stdout).toBe('');
  });

  it('prints help when asked, and exits cleanly', async () => {
    const started = await runProcess([MAIN, '--help']);
    expect(started.code).toBe(0);
    expect(started.stderr).toMatch(/Usage:/);
  });

  it('rejects an unknown option rather than ignoring it', async () => {
    const started = await runProcess([MAIN, '--root', '/tmp', '--allow-anything']);
    expect(started.code).toBe(2);
    expect(started.stderr).toMatch(/unknown option/);
  });

  it('rejects a non-numeric limit rather than silently disabling it', async () => {
    // NaN would disable the bound the flag was meant to tighten.
    const started = await runProcess([MAIN, '--root', '/tmp', '--max-file-size', 'lots']);
    expect(started.code).toBe(2);
    expect(started.stderr).toMatch(/must be a positive number/);
  });
});

/** Runs the server to completion and captures both streams. */
function runProcess(
  args: readonly string[],
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => (stdout += chunk));
    child.stderr.on('data', (chunk: string) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));

    // The refusal paths exit before reading stdin, so closing it is enough to let them finish.
    child.stdin.end();
  });
}
