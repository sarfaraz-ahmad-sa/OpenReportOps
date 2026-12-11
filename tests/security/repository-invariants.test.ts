import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Files that legitimately contain credential-shaped literals.
 *
 * Both are redaction tests, which cannot prove that a secret is dropped without first
 * supplying one. Every entry needs a reason, and its literal must be obviously fake.
 * Everything else in the repository is checked strictly.
 */
const CREDENTIAL_LITERAL_ALLOWLIST: readonly string[] = [
  'examples/report-definitions/credentials-sample.json',
  'packages/parsers/src/json-report-adapter.test.ts',
];

/** Directories that hold generated output or vendored code, never hand-written source. */
const GENERATED_DIRECTORIES = new Set(['node_modules', 'dist', 'coverage', '.artifacts']);

async function collectFiles(directory: string, extensions: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (GENERATED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await collectFiles(full, extensions)));
    } else if (
      entry.name !== 'pnpm-lock.yaml' &&
      extensions.some((extension) => entry.name.endsWith(extension))
    ) {
      found.push(full);
    }
  }
  return found;
}

/**
 * Security regression suite: no credentials, no proprietary components, no shell execution.
 *
 * These are repository-level invariants. They are intentionally blunt so they stay cheap
 * and obviously correct: this project's promise is that a report is never uploaded, that
 * credentials never reach output, and that no vendor SDK is bundled.
 */
describe('security: no secrets committed', () => {
  it('contains no committed .env file', async () => {
    const entries = await readdir(REPO_ROOT);
    expect(entries.filter((name) => name === '.env' || name.startsWith('.env.'))).toEqual([]);
  });

  it('has no hardcoded credential assignment in source', async () => {
    const files = await collectFiles(REPO_ROOT, ['.ts', '.js', '.json', '.yaml', '.yml']);
    const suspicious =
      /(?:password|passwd|pwd|apikey|api_key|secret|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/gi;

    const offenders: string[] = [];
    for (const file of files) {
      const relative = path.relative(REPO_ROOT, file).split(path.sep).join('/');
      if (CREDENTIAL_LITERAL_ALLOWLIST.includes(relative)) continue;
      const contents = await readFile(file, 'utf8');
      for (const match of contents.matchAll(suspicious)) {
        offenders.push(`${relative}: ${match[0].slice(0, 40)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('uses only obviously-fake values in credential-shaped fixtures', async () => {
    const fixture = await readFile(
      path.join(REPO_ROOT, 'examples', 'report-definitions', 'credentials-sample.json'),
      'utf8',
    );
    expect(fixture).toContain('NOT_A_REAL_PASSWORD');
    // A real hostname would appear as a routable domain; example.invalid is reserved
    // by RFC 2606 and can never resolve.
    expect(fixture).not.toMatch(/Server=[^;]*\.(com|net|org|io|local)\b/i);
  });
});

describe('security: no proprietary vendor components', () => {
  it('declares no SAP or Crystal Reports SDK dependency', async () => {
    const manifestPaths = [
      'package.json',
      ...(await readdir(path.join(REPO_ROOT, 'packages'))).map((name) =>
        path.join('packages', name, 'package.json'),
      ),
      ...(await readdir(path.join(REPO_ROOT, 'adapters'))).map((name) =>
        path.join('adapters', name, 'package.json'),
      ),
      ...(await readdir(path.join(REPO_ROOT, 'apps'))).map((name) =>
        path.join('apps', name, 'package.json'),
      ),
    ];

    const forbidden = [
      /\bsap\b/i,
      /crystal-?reports-?sdk/i,
      /\.crystalreports\./i,
      /businessobjects/i,
    ];
    const offenders: string[] = [];

    for (const manifestPath of manifestPaths) {
      const manifest = JSON.parse(await readFile(path.join(REPO_ROOT, manifestPath), 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        optionalDependencies?: Record<string, string>;
      };
      const names = Object.keys({
        ...manifest.dependencies,
        ...manifest.devDependencies,
        ...manifest.optionalDependencies,
      });
      for (const name of names) {
        if (forbidden.some((pattern) => pattern.test(name))) {
          offenders.push(`${manifestPath}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('does not commit any raw .rpt report file', async () => {
    const files = await collectFiles(REPO_ROOT, ['.rpt']);
    expect(files).toEqual([]);
  });
});

describe('security: no code execution of untrusted input', () => {
  it('never uses eval or new Function anywhere in the engine or adapters', async () => {
    const scanned = [
      ...(await collectFiles(path.join(REPO_ROOT, 'packages'), ['.ts'])),
      ...(await collectFiles(path.join(REPO_ROOT, 'adapters'), ['.ts'])),
    ].filter((file) => !file.endsWith('.test.ts'));

    const offenders: string[] = [];
    for (const file of scanned) {
      const contents = await readFile(file, 'utf8');
      const relative = path.relative(REPO_ROOT, file);
      if (/\beval\s*\(/.test(contents)) offenders.push(`${relative}: eval()`);
      if (/new\s+Function\s*\(/.test(contents)) offenders.push(`${relative}: new Function()`);
    }
    expect(offenders).toEqual([]);
  });

  it('never spawns a process from the engine', async () => {
    const offenders: string[] = [];
    for (const file of await collectFiles(path.join(REPO_ROOT, 'packages'), ['.ts'])) {
      if (file.endsWith('.test.ts')) continue;
      const contents = await readFile(file, 'utf8');
      const relative = path.relative(REPO_ROOT, file);
      if (/from\s+['"]node:child_process['"]/.test(contents))
        offenders.push(`${relative}: node:child_process`);
      if (/\bexec\s*\(|\bexecSync\s*\(|\bspawnSync\s*\(/.test(contents)) {
        offenders.push(`${relative}: shell execution`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('only spawns a process from the Crystal bridge client, without a shell', async () => {
    // Spawning is the documented purpose of exactly one file: the Crystal Reports bridge client,
    // which starts the Windows-side helper. Anywhere else it would be a surprise capability.
    const offenders: string[] = [];
    for (const file of [
      ...(await collectFiles(path.join(REPO_ROOT, 'adapters'), ['.ts'])),
      ...(await collectFiles(path.join(REPO_ROOT, 'apps'), ['.ts'])),
    ]) {
      if (file.endsWith('.test.ts') || file.includes('test-support')) continue;
      const relative = path.relative(REPO_ROOT, file).split(path.sep).join('/');
      const contents = await readFile(file, 'utf8');
      const importsChildProcess = /from\s+['"]node:child_process['"]/.test(contents);
      if (!importsChildProcess) continue;
      if (relative !== 'adapters/crystal-reports/src/bridge/client.ts') {
        offenders.push(`${relative}: unexpected node:child_process import`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('never delegates to a shell and never interpolates report content into a command', async () => {
    const contents = await readFile(
      path.join(REPO_ROOT, 'adapters', 'crystal-reports', 'src', 'bridge', 'client.ts'),
      'utf8',
    );

    // A shell would interpret any argument that reached it, so `shell: true` and the string-taking
    // exec variants are forbidden outright.
    expect(contents).not.toMatch(/shell\s*:\s*true/);
    expect(contents).not.toMatch(/\bexec\s*\(|\bexecSync\s*\(/);
    // Arguments come from the constructor's options, not from a report or a request.
    expect(contents).toMatch(/spawn\(this\.#command,\s*\[\.\.\.this\.#args\]/);
  });

  it('keeps analysis a pure function with no file system access', async () => {
    // Analysis must not read files: it operates on an already-parsed model, which is what
    // makes it safe to run in a loop, cheap to test, and deterministic.
    const offenders: string[] = [];
    for (const file of await collectFiles(path.join(REPO_ROOT, 'packages', 'analyzers'), ['.ts'])) {
      if (file.endsWith('.test.ts')) continue;
      const contents = await readFile(file, 'utf8');
      const relative = path.relative(REPO_ROOT, file);
      for (const pattern of [
        /from\s+['"]node:fs/,
        /from\s+['"]node:fs\/promises['"]/,
        /from\s+['"]fs['"]/,
      ]) {
        if (pattern.test(contents)) offenders.push(`${relative}: ${pattern.source}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the MCP server transport to stdio, with no HTTP listener', async () => {
    // Streamable HTTP would need an authentication and authorisation model this project has not
    // implemented. Shipping it without one would widen the attack surface for no benefit, so the
    // absence is asserted rather than assumed.
    const offenders: string[] = [];
    for (const file of await collectFiles(path.join(REPO_ROOT, 'apps', 'mcp-server'), ['.ts'])) {
      if (file.endsWith('.test.ts')) continue;
      const contents = await readFile(file, 'utf8');
      const relative = path.relative(REPO_ROOT, file);
      for (const pattern of [
        /from\s+['"]node:http['"]/,
        /from\s+['"]node:https['"]/,
        /streamableHttp/,
        /\.listen\s*\(/,
        /from\s+['"]express['"]/,
      ]) {
        if (pattern.test(contents)) offenders.push(`${relative}: ${pattern.source}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('writes nothing to stdout in the MCP server outside the protocol', async () => {
    // stdout carries the protocol. A stray log line there desynchronises the stream and breaks every
    // subsequent request, so the server must use stderr for diagnostics.
    const offenders: string[] = [];
    for (const file of await collectFiles(path.join(REPO_ROOT, 'apps', 'mcp-server', 'src'), [
      '.ts',
    ])) {
      if (file.endsWith('.test.ts')) continue;
      const contents = await readFile(file, 'utf8');
      const relative = path.relative(REPO_ROOT, file);
      if (/console\.log\s*\(/.test(contents)) offenders.push(`${relative}: console.log`);
    }
    expect(offenders).toEqual([]);
  });

  it('performs no outbound network call in the engine', async () => {
    const scanned = [
      ...(await collectFiles(path.join(REPO_ROOT, 'packages'), ['.ts'])),
      ...(await collectFiles(path.join(REPO_ROOT, 'adapters'), ['.ts'])),
    ].filter((file) => !file.endsWith('.test.ts'));

    const offenders: string[] = [];
    for (const file of scanned) {
      const contents = await readFile(file, 'utf8');
      const relative = path.relative(REPO_ROOT, file);
      for (const pattern of [
        /from\s+['"]node:http['"]/,
        /from\s+['"]node:https['"]/,
        /\bfetch\s*\(/,
      ]) {
        if (pattern.test(contents)) offenders.push(`${relative}: ${pattern.source}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
