import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
