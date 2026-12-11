import { describe, expect, it } from 'vitest';

import {
  MAX_TOKENIZABLE_EXPRESSION_LENGTH,
  normalizeIdentifier,
  toReferenceKind,
  tokenizeExpression,
} from './expression.js';

describe('tokenizeExpression', () => {
  it('extracts a field reference with container and member', () => {
    const [token] = tokenizeExpression('{dbo.OrderLines.Quantity}');
    expect(token).toMatchObject({
      kind: 'database-field',
      reference: 'dbo.OrderLines.Quantity',
      container: 'dbo.OrderLines',
      member: 'Quantity',
    });
  });

  it('distinguishes sigil-prefixed references', () => {
    expect(tokenizeExpression('{@Total}')[0]?.kind).toBe('formula');
    expect(tokenizeExpression('{?Region}')[0]?.kind).toBe('parameter');
    expect(tokenizeExpression('{#Running}')[0]?.kind).toBe('running-total');
  });

  it('reports weak references without inventing a container', () => {
    const [token] = tokenizeExpression('{Orders}');
    expect(token).toMatchObject({ kind: 'unknown', reference: 'Orders' });
    expect(token?.container).toBeUndefined();
  });

  it('skips escaped braces, honouring an odd or even number of backslashes', () => {
    expect(tokenizeExpression('\\{literal}')).toEqual([]);
    // A doubled backslash does not escape the brace, so this one is a real reference.
    expect(tokenizeExpression('\\\\{@Real}').map((token) => token.reference)).toEqual(['Real']);
  });

  it('skips empty and trailing-unbalanced braces', () => {
    expect(tokenizeExpression('{}')).toEqual([]);
    expect(tokenizeExpression('   {   }   ')).toEqual([]);
    expect(tokenizeExpression('{unbalanced')).toEqual([]);
  });

  it('records the offset of each reference in the source text', () => {
    const tokens = tokenizeExpression('abc {@One} + {dbo.T.C}');
    expect(tokens.map((token) => token.start)).toEqual([4, 13]);
    expect(tokens.map((token) => token.raw)).toEqual(['{@One}', '{dbo.T.C}']);
  });

  it('bounds work on pathological input', () => {
    const atLimit = '{@x}'.repeat(20);
    expect(tokenizeExpression(atLimit)).toHaveLength(20);
    expect(tokenizeExpression('x'.repeat(MAX_TOKENIZABLE_EXPRESSION_LENGTH + 1))).toEqual([]);
  });

  it('never executes or interpolates expression text', () => {
    const source = '{@a} + eval + globalThis.process + require("node:child_process")';
    expect(tokenizeExpression(source).map((token) => token.reference)).toEqual(['a']);
  });

  it('lists duplicate references rather than silently deduplicating', () => {
    // Deduplication belongs to the caller that knows the report context, not the tokenizer.
    expect(tokenizeExpression('{@A} + {@A}')).toHaveLength(2);
  });
});

describe('normalizeIdentifier', () => {
  it('strips bracket, double-quote, and backtick quoting per segment', () => {
    expect(normalizeIdentifier('[dbo].[Orders]')).toBe('dbo.Orders');
    expect(normalizeIdentifier('"dbo"."Orders"')).toBe('dbo.Orders');
    expect(normalizeIdentifier('`dbo`.`Orders`')).toBe('dbo.Orders');
  });

  it('collapses whitespace and empty segments', () => {
    expect(normalizeIdentifier(' dbo . Orders ')).toBe('dbo.Orders');
    expect(normalizeIdentifier('dbo..Orders')).toBe('dbo.Orders');
  });

  it('leaves an already-normalized name untouched', () => {
    expect(normalizeIdentifier('dbo.Orders')).toBe('dbo.Orders');
  });
});

describe('toReferenceKind', () => {
  it('maps token kinds onto model reference kinds', () => {
    expect(toReferenceKind('formula')).toBe('expression-field');
    expect(toReferenceKind('parameter')).toBe('parameter');
    expect(toReferenceKind('database-field')).toBe('database-table');
    expect(toReferenceKind('running-total')).toBe('unresolved');
    expect(toReferenceKind('unknown')).toBe('unresolved');
  });
});

describe('identifier normalization is not a path rule', () => {
  it('mangles a relative path, which is why callers must not apply it to one', () => {
    // Pinning the reason: `normalizeIdentifier` strips leading punctuation as if it were SQL quoting,
    // so `./child.json` becomes `/child.json`. A subreport target is a path and must be preserved
    // verbatim, which is why the mappers special-case it.
    expect(normalizeIdentifier('./customer-address.json')).toBe('/customer-address.json');
    expect(normalizeIdentifier('./customer-address.json')).not.toBe('./customer-address.json');
  });
});
