import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { isInsideRoot, resolveInsideRoot, toDisplayPath } from './paths.js';

const ROOT = path.resolve('/tmp/openreportops-root');

describe('isInsideRoot', () => {
  it('accepts the root itself and descendants', () => {
    expect(isInsideRoot(ROOT, ROOT)).toBe(true);
    expect(isInsideRoot(ROOT, path.join(ROOT, 'reports', 'sales.rpt.json'))).toBe(true);
  });

  it('rejects siblings that share a name prefix with the root', () => {
    expect(isInsideRoot(ROOT, `${ROOT}-backup/reports/sales.json`)).toBe(false);
  });

  it('rejects parent directories', () => {
    expect(isInsideRoot(ROOT, path.resolve(ROOT, '..'))).toBe(false);
    expect(isInsideRoot(ROOT, path.resolve(ROOT, '../../etc/passwd'))).toBe(false);
  });

  it('rejects paths containing a NUL byte', () => {
    expect(isInsideRoot(ROOT, `${ROOT}\0/evil.json`)).toBe(false);
  });
});

describe('resolveInsideRoot', () => {
  it('resolves ordinary relative segments inside the root', () => {
    const result = resolveInsideRoot(ROOT, 'reports', '2026', 'sales.rpt.json');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe(path.join(ROOT, 'reports', '2026', 'sales.rpt.json'));
    }
  });

  it('blocks directory traversal', () => {
    const result = resolveInsideRoot(ROOT, '../../etc/passwd');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ERR_PATH_OUTSIDE_ROOT');
  });

  it('blocks an absolute path supplied as a segment', () => {
    const result = resolveInsideRoot(ROOT, '/etc/passwd');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ERR_PATH_OUTSIDE_ROOT');
  });

  it('blocks a NUL byte segment', () => {
    const result = resolveInsideRoot(ROOT, 'safe\0name.json');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ERR_INVALID_INPUT');
  });

  it('does not include the rejected path in the error message', () => {
    const result = resolveInsideRoot(ROOT, '../../etc/passwd');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).not.toContain('passwd');
  });
});

describe('toDisplayPath', () => {
  it('returns a forward-slash relative path', () => {
    const absolute = path.join(ROOT, 'reports', 'sales.json');
    expect(toDisplayPath(ROOT, absolute)).toBe('reports/sales.json');
  });

  it('falls back to the basename when the path is outside the root', () => {
    expect(toDisplayPath(ROOT, '/somewhere/else/sales.json')).toBe('sales.json');
  });

  it('never returns an absolute path', () => {
    expect(toDisplayPath(ROOT, '/etc/passwd')).toBe('passwd');
  });
});
