import { describe, expect, it } from 'vitest';

import { DEFAULT_LIMITS, withLimits } from './limits.js';
import { diagnostic, type Diagnostic } from './errors.js';
import { err, mapResult, ok, unwrap } from './result.js';

describe('withLimits', () => {
  it('returns the documented defaults when nothing is overridden', () => {
    expect(withLimits()).toEqual(DEFAULT_LIMITS);
  });

  it('applies only the supplied overrides', () => {
    const limits = withLimits({ maxDepth: 4 });
    expect(limits.maxDepth).toBe(4);
    expect(limits.maxFileSizeBytes).toBe(DEFAULT_LIMITS.maxFileSizeBytes);
    expect(limits.maxFiles).toBe(DEFAULT_LIMITS.maxFiles);
  });

  it('does not mutate the frozen defaults', () => {
    withLimits({ maxFiles: 1 });
    expect(DEFAULT_LIMITS.maxFiles).toBe(10_000);
  });
});

describe('diagnostic', () => {
  it('omits optional fields that were not supplied', () => {
    const value = diagnostic('report.table.missing', 'error', 'Table was not found.');
    expect(Object.keys(value).sort()).toEqual(['code', 'message', 'severity']);
  });

  it('includes optional fields that were supplied', () => {
    const value: Diagnostic = diagnostic(
      'report.field.missing',
      'warning',
      'Column was not found.',
      {
        path: 'reports/sales.json',
        location: 'Detail',
        hint: 'Verify the schema snapshot version.',
      },
    );
    expect(value.path).toBe('reports/sales.json');
    expect(value.location).toBe('Detail');
    expect(value.hint).toBe('Verify the schema snapshot version.');
  });
});

describe('Result helpers', () => {
  it('constructs success and failure values', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err('boom')).toEqual({ ok: false, error: 'boom' });
  });

  it('unwrap returns the value or throws the contained error', () => {
    expect(unwrap(ok('value'))).toBe('value');
    expect(() => unwrap(err(new Error('failure')))).toThrow('failure');
  });

  it('mapResult transforms only the success branch', () => {
    expect(mapResult(ok(2), (n) => n * 3)).toEqual({ ok: true, value: 6 });
    expect(mapResult(err(new Error('x')), (n: number) => n * 3)).toEqual({
      ok: false,
      error: new Error('x'),
    });
  });
});
