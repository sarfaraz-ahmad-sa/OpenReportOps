import { describe, expect, it } from 'vitest';

import { AdapterRegistry } from './registry.js';
import type { ReportAdapter } from './adapter.js';

function stubAdapter(id: string): ReportAdapter {
  return {
    id,
    displayName: id,
    version: '0.0.0',
    formats: ['json'],
    capabilities: {
      metadata: true,
      fields: true,
      parameters: true,
      formulas: true,
      sections: true,
      subreports: true,
      dataSources: true,
      dependencies: true,
    },
    canParse: () => true,
    parse: () =>
      Promise.resolve({
        ok: false,
        error: { kind: 'unsupported-format', message: 'stub' },
      }),
  };
}

describe('AdapterRegistry', () => {
  it('exposes registered adapters in registration order', () => {
    const registry = new AdapterRegistry([stubAdapter('a'), stubAdapter('b')]);
    expect(registry.list().map((adapter) => adapter.id)).toEqual(['a', 'b']);
  });

  it('rejects duplicate adapter ids', () => {
    const registry = new AdapterRegistry([stubAdapter('a')]);
    expect(() => registry.register(stubAdapter('a'))).toThrowError(/already registered/);
  });

  it('looks adapters up by id', () => {
    const registry = new AdapterRegistry([stubAdapter('a')]);
    expect(registry.get('a')?.id).toBe('a');
    expect(registry.get('missing')).toBeUndefined();
  });

  it('returns a defensive copy', () => {
    const registry = new AdapterRegistry([stubAdapter('a')]);
    const listed = registry.list() as ReportAdapter[];
    listed.pop();
    expect(registry.list()).toHaveLength(1);
  });
});
