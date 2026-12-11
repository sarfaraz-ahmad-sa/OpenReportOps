import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ReportEngine } from '@openreportops/engine';
import { isRealPathInsideRoot, resolveInsideRoot } from '@openreportops/shared';

/**
 * Security regression suite: path containment.
 *
 * Every case here corresponds to a documented guarantee in `docs/security.md`.
 * If one of these tests is deleted or weakened, the corresponding guarantee must be
 * removed from the documentation in the same change.
 */
describe('security: path containment', () => {
  let root: string;
  let outside: string;

  beforeAll(async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'oro-security-'));
    root = path.join(base, 'root');
    outside = path.join(base, 'outside');
    await mkdir(path.join(root, 'reports', 'nested'), { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(root, 'reports', 'safe.json'), '{}', 'utf8');
    await writeFile(path.join(outside, 'secret.json'), '{"secret":true}', 'utf8');
  });

  afterAll(() => {
    // The temporary directory is left to the OS cleaner; deleting recursive trees is
    // not the concern of this suite and a failure here must not mask a real result.
  });

  it('accepts legitimate nested paths', async () => {
    const result = await isRealPathInsideRoot(root, path.join(root, 'reports', 'safe.json'));
    expect(result.ok).toBe(true);
  });

  it('rejects a relative traversal escape', () => {
    const result = resolveInsideRoot(root, '..', 'outside', 'secret.json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ERR_PATH_OUTSIDE_ROOT');
  });

  it('rejects an absolute path passed as a segment', () => {
    const result = resolveInsideRoot(root, outside, 'secret.json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ERR_PATH_OUTSIDE_ROOT');
  });

  it('rejects a symlink that escapes the root', async () => {
    const linkPath = path.join(root, 'escape-link.json');
    await symlink(path.join(outside, 'secret.json'), linkPath);

    // The lexical check passes because the link lives inside the root...
    const lexical = resolveInsideRoot(root, 'escape-link.json');
    expect(lexical.ok).toBe(true);

    // ...but the realpath-aware check must refuse it.
    const real = await isRealPathInsideRoot(root, linkPath);
    expect(real.ok).toBe(false);
    if (!real.ok) expect(real.error.code).toBe('ERR_PATH_OUTSIDE_ROOT');
  });

  it('reports a missing target instead of treating it as safe', async () => {
    const result = await isRealPathInsideRoot(root, path.join(root, 'does-not-exist.json'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ERR_FILE_NOT_FOUND');
  });

  it('reports a missing root instead of treating it as safe', async () => {
    const result = await isRealPathInsideRoot(path.join(root, 'no-such-root'), root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ERR_FILE_NOT_FOUND');
  });

  it('never leaks the rejected path in an error message', () => {
    const result = resolveInsideRoot(root, '..', '..', 'outside', 'secret.json');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).not.toContain('secret.json');
      expect(result.error.message).not.toContain(outside);
      expect(result.error.message).not.toContain(root);
    }
  });

  it('rejects NUL-byte injection attempts', () => {
    for (const attempt of ['safe\0.json', 'nested\0/../../secret.json', '\0']) {
      const result = resolveInsideRoot(root, attempt);
      expect(result.ok, `expected rejection for ${JSON.stringify(attempt)}`).toBe(false);
    }
  });
});

/**
 * Engine-level containment.
 *
 * These cases were added after a probe found that `load` accepted a symlink pointing outside the root,
 * even though discovery skipped one. The lexical check could not see it, so loading performed a
 * symlink-aware check as well. Each test below is a regression for that class of hole, not a restatement
 * of the helper tests above.
 */
describe('security: engine containment', () => {
  const document = (name: string): string =>
    JSON.stringify({
      format: 'openreportops.report-definition',
      formatVersion: '1.0',
      report: { name },
    });

  async function fixture(): Promise<{ root: string; outside: string }> {
    const base = await mkdtemp(path.join(tmpdir(), 'oro-engine-sec-'));
    const root = path.join(base, 'root');
    const outside = path.join(base, 'outside');
    await mkdir(root, { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, 'secret.json'), document('Secret'), 'utf8');
    return { root, outside };
  }

  it('refuses to load a report through a symlink that leaves the root', async () => {
    const { root, outside } = await fixture();
    await symlink(path.join(outside, 'secret.json'), path.join(root, 'link.json'));

    const engine = new ReportEngine({ root });
    const result = await engine.load('link.json');

    // Before the fix this returned `ok: true` and the report named "Secret" was read.
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('unsafe-path');
  });

  it('refuses a symlinked directory, not only a symlinked file', async () => {
    const { root, outside } = await fixture();
    await symlink(outside, path.join(root, 'linkdir'));

    const engine = new ReportEngine({ root });
    const result = await engine.load('linkdir/secret.json');
    expect(result.ok).toBe(false);
  });

  it('still loads a symlink that stays inside the root', async () => {
    // A symlink is not inherently unsafe; only leaving the root is. Refusing every link would break a
    // legitimate layout.
    const { root } = await fixture();
    await writeFile(path.join(root, 'real.json'), document('Real'), 'utf8');
    await symlink(path.join(root, 'real.json'), path.join(root, 'alias.json'));

    const engine = new ReportEngine({ root });
    const result = await engine.load('alias.json');

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.definition.name).toBe('Real');
  });

  it('skips a symlink during a walk rather than following it', async () => {
    const { root, outside } = await fixture();
    await symlink(path.join(outside, 'secret.json'), path.join(root, 'link.json'));

    const engine = new ReportEngine({ root });
    const result = await engine.discover('.');

    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value.some((entry) => entry.displayPath === 'link.json')).toBe(false);
  });

  it('rejects a NUL byte in a path segment', async () => {
    const { root } = await fixture();
    const engine = new ReportEngine({ root });
    const result = await engine.load('sub\0.json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('unsafe-path');
  });

  it('does not echo the rejected path in a containment failure', async () => {
    const { root, outside } = await fixture();
    await symlink(path.join(outside, 'secret.json'), path.join(root, 'link.json'));

    const engine = new ReportEngine({ root });
    const result = await engine.load('link.json');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).not.toContain('secret.json');
      expect(result.error.message).not.toContain(outside);
      expect(result.error.message).not.toContain(root);
    }
  });
});
