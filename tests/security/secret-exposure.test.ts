import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ReportEngine, validateReportFile } from '@openreportops/engine';
import { renderDocument } from '@openreportops/migration';
import { redactSecrets, withLimits } from '@openreportops/shared';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Security regressions: secret exposure and hostile input.
 *
 * A failure message or a generated document that contains a credential is a security incident, not a
 * cosmetic bug, so each test here asserts an *absence* in the output a user or a model would actually see.
 *
 * The inputs are realistic: shapes a database driver or a report exporter genuinely emits, not a
 * synthetic `password=x`. An earlier round of testing found two real gaps precisely because the inputs
 * looked like real driver output.
 */

const PLAUSIBLE_SECRETS = [
  'Hunter2!ProductionDb',
  'p@ssw0rd-with-symbols',
  'sk-live-51H8xK9mQ2rT',
] as const;

let root: string;

const report = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    format: 'openreportops.report-definition',
    formatVersion: '1.0',
    report: { name: 'Secrets' },
    ...extra,
  });

beforeAll(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'oro-secrets-'));
  root = path.join(base, 'root');
  await mkdir(root, { recursive: true });
});

describe('credential hygiene in the normalized model', () => {
  it('drops a connection string, a password, and a user id wherever they appear', async () => {
    await writeFile(
      path.join(root, 'everywhere.json'),
      report({
        dataSources: [
          {
            kind: 'sql-server',
            name: 'prod',
            connectionString: `Server=prod;User Id=sa;Password=${PLAUSIBLE_SECRETS[0]};`,
            password: PLAUSIBLE_SECRETS[1],
            user: 'sa',
          },
        ],
        tables: [
          {
            name: 'dbo.T',
            kind: 'command',
            commandText: `SELECT 1 -- password=${PLAUSIBLE_SECRETS[2]}`,
          },
        ],
        fields: [{ name: 'F', source: 'dbo.T.C' }],
      }),
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const loaded = await engine.load('everywhere.json');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const serialized = JSON.stringify(loaded.value.definition);
    for (const secret of PLAUSIBLE_SECRETS) {
      expect(serialized, secret).not.toContain(secret);
    }
    for (const key of ['connectionString', 'password', 'user']) {
      expect(serialized, key).not.toContain(`"${key}"`);
    }

    // The command text is SQL the report already contains, and reading it is the point of the tool. It is
    // returned verbatim but never executed.
    expect(loaded.value.definition.tables[0]?.commandText).toContain('SELECT 1');
  });

  it('drops a credential-shaped key from report metadata', async () => {
    // Metadata accepts free-form scalars, so it is the one place a secret-shaped *value* could reach the
    // model if the key were copied without inspection.
    await writeFile(
      path.join(root, 'metadata.json'),
      report({
        report: {
          name: 'Meta',
          metadata: {
            apiKey: PLAUSIBLE_SECRETS[2],
            clientSecret: 'shh',
            RetrievedAt: '2026-01-01',
          },
        },
      }),
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const loaded = await engine.load('metadata.json');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(Object.keys(loaded.value.definition.metadata).sort()).toEqual(['RetrievedAt']);
    expect(JSON.stringify(loaded.value.definition)).not.toContain(PLAUSIBLE_SECRETS[2]);
  });

  it('reports where a credential was found, without its value', async () => {
    await writeFile(
      path.join(root, 'reported.json'),
      report({
        dataSources: [{ kind: 'sql-server', connectionString: `Password=${PLAUSIBLE_SECRETS[1]}` }],
      }),
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const loaded = await engine.load('reported.json');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const diagnostic = loaded.value.diagnostics.find(
      (entry) => entry.code === 'report.credential.detected',
    );
    expect(diagnostic).toBeDefined();
    // The location is what makes the finding actionable; the value is what must never appear.
    expect(diagnostic?.location).toMatch(/connectionString/);
    expect(JSON.stringify(loaded.value.diagnostics)).not.toContain(PLAUSIBLE_SECRETS[1]);
  });
});

describe('credential hygiene in generated output', () => {
  it('keeps a secret out of generated Markdown and JSON documentation', async () => {
    await writeFile(
      path.join(root, 'documented.json'),
      report({
        dataSources: [{ kind: 'sql-server', connectionString: `Password=${PLAUSIBLE_SECRETS[0]}` }],
        parameters: [{ name: 'Token', valueType: 'string', defaultValue: PLAUSIBLE_SECRETS[2] }],
        fields: [{ name: 'F', dataType: 'number' }],
      }),
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const loaded = await engine.load('documented.json');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    for (const format of ['markdown', 'json'] as const) {
      const document = renderDocument(loaded.value.definition, format);
      for (const secret of PLAUSIBLE_SECRETS) {
        expect(document.contents, `${format}: ${secret}`).not.toContain(secret);
      }
    }

    // Only the presence of a default is recorded, which is the reason the value cannot leak.
    expect(loaded.value.definition.parameters[0]?.hasDefault).toBe(true);
  });

  it('keeps a secret out of a failure message', async () => {
    const engine = new ReportEngine({ root });
    const result = await validateReportFile(engine, 'missing-file.json');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).not.toMatch(/password|secret/i);
  });
});

describe('redaction of driver output', () => {
  it('redacts the shapes drivers actually emit', () => {
    const messages = [
      `Login failed. Server=prod;User Id=sa;Password=${PLAUSIBLE_SECRETS[0]};Encrypt=true`,
      `connect ECONNREFUSED: options={user:report_user,password:${PLAUSIBLE_SECRETS[1]},host:db}`,
      `access denied pwd=${PLAUSIBLE_SECRETS[2]} host=db`,
      `connect ECONNREFUSED postgresql://report_user:${PLAUSIBLE_SECRETS[0]}@10.0.0.5:5432/retail`,
      `{"server":"x","password":"${PLAUSIBLE_SECRETS[1]}","database":"y"}`,
      `{'server':'x','password':'${PLAUSIBLE_SECRETS[2]}'}`,
    ];

    for (const message of messages) {
      const redacted = redactSecrets(message);
      for (const secret of PLAUSIBLE_SECRETS) {
        expect(redacted, message).not.toContain(secret);
      }
    }
  });

  it('leaves a message with nothing to redact untouched', () => {
    const message = 'connect ECONNREFUSED 10.0.0.5:1433';
    expect(redactSecrets(message)).toBe(message);
  });
});

describe('malformed and hostile documents', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['empty', ''],
    ['not-json', 'this is not json at all'],
    ['truncated', '{ "format": "openreportops.report-definition"'],
    ['array', '[]'],
    ['null', 'null'],
    ['number', '42'],
    ['string', '"a string"'],
    ['binary', '\u0000\u0001\u00ff\u00fe{}'],
    ['deep-nesting', `${'['.repeat(1_000)}${']'.repeat(1_000)}`],
    [
      'wrong-format',
      JSON.stringify({ format: 'something.else', formatVersion: '1', report: { name: 'x' } }),
    ],
    [
      'future-version',
      JSON.stringify({
        format: 'openreportops.report-definition',
        formatVersion: '99.0',
        report: { name: 'x' },
      }),
    ],
    [
      'missing-report',
      JSON.stringify({ format: 'openreportops.report-definition', formatVersion: '1.0' }),
    ],
    [
      'wrong-types',
      JSON.stringify({
        format: 'openreportops.report-definition',
        formatVersion: '1.0',
        report: { name: 12345 },
      }),
    ],
  ];

  it('rejects every malformed case with a typed failure and no stack trace', async () => {
    const engine = new ReportEngine({ root });

    for (const [label, contents] of cases) {
      await writeFile(path.join(root, `case-${label}.json`), contents, 'utf8');
      const result = await engine.load(`case-${label}.json`);

      expect(result.ok, label).toBe(false);
      if (result.ok) continue;

      // A typed failure, and never a message that carries internals.
      expect(
        ['invalid-content', 'unsupported-format', 'too-large', 'unsafe-path'],
        label,
      ).toContain(result.error.kind);
      expect(result.error.message, label).not.toMatch(/at \w+\.|node_modules|\/Users\//);
    }
  });

  it('bounds long content by the file-size limit rather than by an arbitrary string length', async () => {
    // A long name is not malformed; it is just long. The honest control is the size limit, so a document
    // below it is accepted and one above it is refused.
    await writeFile(
      path.join(root, 'long-but-small.json'),
      JSON.stringify({
        format: 'openreportops.report-definition',
        formatVersion: '1.0',
        report: { name: 'x'.repeat(5_000) },
      }),
      'utf8',
    );

    const permissive = new ReportEngine({ root });
    await expect(permissive.load('long-but-small.json')).resolves.toMatchObject({ ok: true });

    const strict = new ReportEngine({ root, limits: withLimits({ maxFileSizeBytes: 512 }) });
    const refused = await strict.load('long-but-small.json');
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.kind).toBe('too-large');
  });

  it('does not pollute Object.prototype through document keys', async () => {
    // `__proto__` and `constructor` as document keys are the classic JSON prototype-pollution vector. The
    // schema strips unknown keys, so nothing from a document is written through to a prototype.
    await writeFile(
      path.join(root, 'pollution.json'),
      '{"format":"openreportops.report-definition","formatVersion":"1.0","report":{"name":"P"},"__proto__":{"polluted":"yes"},"constructor":{"polluted":"yes"},"fields":[{"name":"F","dataType":"number"}]}',
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const loaded = await engine.load('pollution.json');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.getPrototypeOf(loaded.value.definition)).toBe(Object.prototype);
    expect(
      (loaded.value.definition as unknown as Record<string, unknown>)['polluted'],
    ).toBeUndefined();
    expect(loaded.value.definition.fields).toHaveLength(1);
  });

  it('does not evaluate a formula that looks like executable code', async () => {
    // Formula text is inert. If the engine ever gained an evaluator, this file would delete the temp
    // directory during a parse — so the assertion is that nothing happened, not merely that parsing worked.
    const { existsSync } = await import('node:fs');
    const marker = path.join(root, 'side-effect-marker.txt');

    await writeFile(
      path.join(root, 'executable.json'),
      report({
        formulas: [
          {
            name: 'Evil',
            text: `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`,
          },
        ],
      }),
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const loaded = await engine.load('executable.json');

    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      // The text is preserved verbatim as data, and nothing ran.
      expect(loaded.value.definition.formulas[0]?.text).toContain('writeFileSync');
      expect(existsSync(marker)).toBe(false);
    }
  });

  it('bounds a single enormous expression instead of tokenizing it without limit', async () => {
    // The tokenizer refuses an over-long expression, so a formula cannot turn analysis into a long loop.
    await writeFile(
      path.join(root, 'enormous.json'),
      JSON.stringify({
        format: 'openreportops.report-definition',
        formatVersion: '1.0',
        report: { name: 'E' },
        formulas: [{ name: 'F', text: '{a}'.repeat(200) }],
      }),
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const started = Date.now();
    const loaded = await engine.load('enormous.json');
    const elapsed = Date.now() - started;

    expect(loaded.ok).toBe(true);
    // A generous bound: this is a smoke check that the work is bounded at all, not a benchmark.
    expect(elapsed).toBeLessThan(5_000);
  });
});

describe('repository invariants for hostile input', () => {
  it('never writes a document-derived key through to a prototype', async () => {
    // The schema strips unknown keys, so this holds by construction rather than by a filter. Asserting it
    // makes the property explicit, so a future change to the schema has to face this test.
    await writeFile(
      path.join(root, 'keys.json'),
      '{"format":"openreportops.report-definition","formatVersion":"1.0","report":{"name":"K"},"unknownKey":{"deep":1},"toString":{"hijacked":true}}',
      'utf8',
    );

    const engine = new ReportEngine({ root });
    const loaded = await engine.load('keys.json');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(Object.keys(loaded.value.definition)).not.toContain('unknownKey');
      expect(typeof loaded.value.definition.toString).toBe('function');
    }
  });
});
