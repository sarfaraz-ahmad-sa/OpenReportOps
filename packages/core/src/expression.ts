import type { ReferenceKind } from './reference.js';

/**
 * Reference syntax shared by the reporting platforms OpenReportOps targets.
 *
 * Crystal Reports, SSRS, and most report designers use a brace-based notation:
 *
 * ```text
 * {Table.Field}      a database field
 * {@Formula}         another formula
 * {?Parameter}       a report parameter
 * {#RunningTotal}    a running total
 * {Command.Field}    a field produced by a SQL command object
 * ```
 *
 * Tokenizing is pure and total: it never throws and never evaluates anything. The
 * extracted text is inert data. See `docs/security.md`.
 */

/** The class of identifier a token referred to. */
export type ExpressionTokenKind =
  'database-field' | 'formula' | 'parameter' | 'running-total' | 'unknown';

/** One reference found inside an expression, with its position in the source text. */
export interface ExpressionToken {
  readonly kind: ExpressionTokenKind;
  /** Text between the braces, with the sigil removed. */
  readonly reference: string;
  /** Container part of a database field, e.g. `dbo.Orders`. */
  readonly container?: string;
  /** Member part of a database field, e.g. `OrderId`. */
  readonly member?: string;
  /** Zero-based offset of the opening brace. */
  readonly start: number;
  /** The exact matched text, including braces. */
  readonly raw: string;
}

const TOKEN_PATTERN = /\{([^{}]*)\}/g;

/** Longest expression we will tokenize, to bound work on hostile input. */
export const MAX_TOKENIZABLE_EXPRESSION_LENGTH = 100_000;

/**
 * Extracts every brace-delimited reference from `expression`.
 *
 * Escaped braces (`\{\}`) and unbalanced braces are skipped rather than guessed at.
 * An empty token (`{}`) is ignored: it carries no information.
 */
export function tokenizeExpression(expression: string): readonly ExpressionToken[] {
  if (expression.length === 0 || expression.length > MAX_TOKENIZABLE_EXPRESSION_LENGTH) return [];

  const tokens: ExpressionToken[] = [];
  for (const match of expression.matchAll(TOKEN_PATTERN)) {
    const raw = match[0];
    const inner = match[1];
    const start = match.index;
    if (inner === undefined || inner.trim().length === 0) continue;
    // `\{` escapes the brace, and the escape character sits outside the matched text.
    if (isEscaped(expression, start)) continue;

    const token = buildToken(inner.trim(), raw, start);
    if (token !== undefined) tokens.push(token);
  }
  return tokens;
}

/** True when the character before `index` escapes it. */
function isEscaped(expression: string, index: number): boolean {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && expression[cursor] === '\\'; cursor -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function buildToken(trimmed: string, raw: string, start: number): ExpressionToken | undefined {
  if (trimmed.startsWith('@')) {
    const reference = trimmed.slice(1).trim();
    if (reference.length === 0) return undefined;
    return { kind: 'formula', reference, start, raw };
  }
  if (trimmed.startsWith('?')) {
    const reference = trimmed.slice(1).trim();
    if (reference.length === 0) return undefined;
    return { kind: 'parameter', reference, start, raw };
  }
  if (trimmed.startsWith('#')) {
    const reference = trimmed.slice(1).trim();
    if (reference.length === 0) return undefined;
    return { kind: 'running-total', reference, start, raw };
  }
  if (trimmed.includes('\\')) {
    // Escaped literal text such as `\{` is not a reference.
    return undefined;
  }

  const separator = trimmed.lastIndexOf('.');
  if (separator <= 0 || separator === trimmed.length - 1) {
    return { kind: 'unknown', reference: trimmed, start, raw };
  }
  return {
    kind: 'database-field',
    reference: trimmed,
    container: trimmed.slice(0, separator),
    member: trimmed.slice(separator + 1),
    start,
    raw,
  };
}

/** Maps a token kind to the reference kind used by the report model. */
export function toReferenceKind(kind: ExpressionTokenKind): ReferenceKind {
  switch (kind) {
    case 'formula':
      return 'expression-field';
    case 'parameter':
      return 'parameter';
    case 'database-field':
      return 'database-table';
    case 'running-total':
    case 'unknown':
      return 'unresolved';
  }
}

/**
 * Collapses the quoting a platform may apply to an identifier.
 *
 * `[dbo].[Orders]`, `"dbo"."Orders"`, and `` `dbo`.`Orders` `` all reduce to
 * `dbo.Orders`, so references from different exporters compare equal.
 */
export function normalizeIdentifier(identifier: string): string {
  return identifier
    .split('.')
    .map((part) =>
      part
        .trim()
        .replace(/^[[`"]+/, '')
        .replace(/[\]`"]+$/, ''),
    )
    .filter((part) => part.length > 0)
    .join('.');
}

/**
 * Prefixes report platforms use for aggregate renderings in a section.
 *
 * A group footer renders `SumOfNetTotal` rather than an object bound to `NetTotal`, so a consumer that
 * only looks for a declared asset name will call a legitimate summary a typo. Recognising the convention
 * belongs here rather than in each consumer, because two implementations of one rule is how the parser
 * and the validator came to disagree about the same report.
 */
const SUMMARY_PREFIXES = [
  'DistinctCountOf',
  'AverageOf',
  'MaximumOf',
  'MinimumOf',
  'CountOf',
  'SumOf',
] as const;

/**
 * Returns the asset an aggregate rendering refers to, or `undefined`.
 *
 * A heuristic, and applied in the safe direction wherever it is used: it only ever suppresses an
 * "unknown name" finding, never creates one.
 */
export function aggregateTargetOf(name: string): string | undefined {
  for (const prefix of SUMMARY_PREFIXES) {
    if (name.startsWith(prefix) && name.length > prefix.length) return name.slice(prefix.length);
  }
  return undefined;
}

/** Whether a name is an aggregate rendering such as `SumOfNetTotal`. */
export function isAggregateRendering(name: string): boolean {
  return aggregateTargetOf(name) !== undefined;
}
