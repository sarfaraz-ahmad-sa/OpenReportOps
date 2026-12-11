import type { Diagnostic } from '@openreportops/shared';

/**
 * Output formatting for the CLI.
 *
 * Two modes, one rule: `--json` must be pipeable, so it goes to stdout and nothing else does. Every
 * diagnostic, warning, and progress note goes to stderr, because a script that captures stdout must get
 * parseable JSON and not a table with a warning mixed into it.
 */

/** Whether colour is available. Honours `NO_COLOR` and a non-TTY stdout. */
export function colourEnabled(
  stream: NodeJS.WriteStream = process.stdout,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env['NO_COLOR'] !== undefined && env['NO_COLOR'] !== '') return false;
  if (env['OPENREPORTOPS_NO_COLOR'] === '1') return false;
  return stream.isTTY === true;
}

const ANSI = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  yellow: '\u001b[33m',
  blue: '\u001b[34m',
  green: '\u001b[32m',
} as const;

/** Wraps text in an ANSI style, or returns it unchanged when colour is off. */
export function style(text: string, name: keyof typeof ANSI, enabled: boolean): string {
  return enabled ? `${ANSI[name]}${text}${ANSI.reset}` : text;
}

/** Colour for a diagnostic severity. */
export function severityColour(severity: Diagnostic['severity']): keyof typeof ANSI {
  return severity === 'error' ? 'red' : severity === 'warning' ? 'yellow' : 'dim';
}

/**
 * Renders a diagnostic list as a table.
 *
 * Ordered by severity so the errors are read first, matching the order the validator already produces.
 * The hint is printed beneath its finding rather than in a column, because a hint is a sentence and a
 * column would truncate the one thing that tells a user what to do.
 */
export function formatDiagnostics(diagnostics: readonly Diagnostic[], useColour: boolean): string {
  if (diagnostics.length === 0) return '';

  const lines: string[] = [];
  for (const entry of diagnostics) {
    const label = style(
      entry.severity.toUpperCase().padEnd(7),
      severityColour(entry.severity),
      useColour,
    );
    const location =
      entry.location === undefined ? '' : style(` [${entry.location}]`, 'dim', useColour);
    lines.push(`${label} ${entry.code}${location}`);
    lines.push(`        ${entry.message}`);
    if (entry.hint !== undefined)
      lines.push(`        ${style(`hint: ${entry.hint}`, 'dim', useColour)}`);
  }
  return lines.join('\n');
}

/** Formats a count summary line, e.g. `3 errors, 1 warning`. */
export function formatSummary(
  summary: { readonly errors: number; readonly warnings: number; readonly info: number },
  useColour: boolean,
): string {
  const parts: string[] = [];
  if (summary.errors > 0)
    parts.push(
      style(`${summary.errors} error${summary.errors === 1 ? '' : 's'}`, 'red', useColour),
    );
  if (summary.warnings > 0)
    parts.push(
      style(`${summary.warnings} warning${summary.warnings === 1 ? '' : 's'}`, 'yellow', useColour),
    );
  if (summary.info > 0)
    parts.push(style(`${summary.info} note${summary.info === 1 ? '' : 's'}`, 'dim', useColour));
  return parts.length === 0 ? style('no findings', 'green', useColour) : parts.join(', ');
}

/**
 * Renders a two-column key/value block.
 *
 * Column widths are computed from the content rather than fixed, so a long value does not wrap awkwardly
 * and a table with one row does not look padded out.
 */
export function formatPairs(
  pairs: readonly (readonly [string, string])[],
  useColour: boolean,
): string {
  if (pairs.length === 0) return '';
  const width = Math.max(...pairs.map(([key]) => key.length));
  return pairs
    .map(([key, value]) => `${style(key.padEnd(width), 'bold', useColour)}  ${value}`)
    .join('\n');
}

/**
 * Renders rows as a table.
 *
 * A zero- or one-row table is not padded into a grid: for a single report a key/value block is easier to
 * read, and a header row for one line of data is noise.
 */
export function formatTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  useColour: boolean,
): string {
  if (rows.length === 0) return '';

  // Widths are computed with a loop rather than `Math.max(...widths)`: spreading a large array is a real
  // stack-overflow risk, and a report with thousands of fields is exactly the input this will see.
  const widths = headers.map((header) => header.length);
  for (const row of rows) {
    for (let index = 0; index < widths.length; index += 1) {
      const cell = row[index];
      if (cell !== undefined && cell.length > (widths[index] ?? 0)) widths[index] = cell.length;
    }
  }

  const render = (cells: readonly string[]): string =>
    cells
      .map((cell, index) => cell.padEnd(widths[index] ?? 0))
      .join('  ')
      .trimEnd();

  return [
    style(render(headers), 'bold', useColour),
    style(widths.map((width) => '─'.repeat(width)).join('  '), 'dim', useColour),
    ...rows.map((row) => render(row)),
  ].join('\n');
}

/**
 * Serialises a value as JSON for stdout.
 *
 * A newline is appended so the output is a well-formed text file, which matters when a user redirects it
 * and then diffs two runs.
 */
export function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Renders an engine failure for a human.
 *
 * The code is printed because it is the stable, searchable part; the message is a sentence; the hint is
 * the next step. No path is echoed, because a failure message can be pasted into a ticket.
 */
export function formatFailure(
  failure: { readonly code: string; readonly message: string; readonly hint?: string },
  useColour: boolean,
): string {
  const lines = [`${style(failure.code, 'red', useColour)}  ${failure.message}`];
  if (failure.hint !== undefined) lines.push(`        ${style(failure.hint, 'dim', useColour)}`);
  return lines.join('\n');
}
