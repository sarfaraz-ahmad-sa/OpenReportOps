import { readFile, writeFile } from 'node:fs/promises';

import type { SchemaSnapshot } from '@openreportops/core';
import { ReportEngine, type ReportEngine as Engine } from '@openreportops/engine';
import {
  DEFAULT_LIMITS,
  withLimits,
  type ResourceLimits,
  type Result,
} from '@openreportops/shared';

import { formatFailure, formatJson } from '../output.js';

/**
 * Command plumbing shared by every command.
 *
 * Two rules are enforced here rather than in each command:
 *
 * 1. **`--json` output is the only thing on stdout.** Progress, warnings, and failures go to stderr, so a
 *    script that pipes stdout gets parseable JSON even when something went wrong along the way.
 * 2. **The process exit code reflects the outcome.** A command that found problems must exit non-zero, or
 *    CI will treat a broken report as a pass.
 */

/**
 * Process exit codes.
 *
 * Distinct values rather than a single `1`, because a CI job legitimately needs to tell "the report has
 * problems" from "the tool could not run". Collapsing them would make a broken invocation look like a
 * finding.
 */
export const EXIT = {
  /** The command succeeded and found nothing wrong. */
  success: 0,
  /** The command ran and found error-severity problems. */
  findings: 1,
  /** The arguments were wrong. */
  usage: 2,
  /** The command could not run: unreadable input, an unsupported format, or a limit. */
  failure: 3,
} as const;

/** Options every command accepts. */
export interface CommonOptions {
  readonly json?: boolean | undefined;
  readonly output?: string | undefined;
  readonly verbose?: boolean | undefined;
  readonly quiet?: boolean | undefined;
  readonly root?: string | undefined;
  readonly maxFileSize?: number | undefined;
  readonly maxDepth?: number | undefined;
  readonly maxFiles?: number | undefined;
}

/**
 * Builds the engine from common options.
 *
 * Every path the engine accepts is resolved against this root, so it is decided once at this boundary
 * rather than by each command. A command that ignored it would silently read outside the root the user
 * intended to expose.
 */
export function engineFor(options: CommonOptions): Engine {
  // `withLimits` accepts a partial set of overrides, so only the flags the user actually supplied are
  // changed and the documented defaults hold for the rest.
  const overrides: { -readonly [K in keyof ResourceLimits]?: ResourceLimits[K] } = {};
  if (options.maxFileSize !== undefined) overrides.maxFileSizeBytes = options.maxFileSize;
  if (options.maxDepth !== undefined) overrides.maxDepth = options.maxDepth;
  if (options.maxFiles !== undefined) overrides.maxFiles = options.maxFiles;

  return new ReportEngine({
    root: options.root ?? process.cwd(),
    limits: Object.keys(overrides).length === 0 ? DEFAULT_LIMITS : withLimits(overrides),
  });
}

/** Writes a human-readable line to stderr. Suppressed by `--quiet`. */
export function note(options: CommonOptions, message: string): void {
  if (options.quiet === true) return;
  process.stderr.write(`${message}\n`);
}

/** Writes a diagnostic line to stderr, only when `--verbose` is set. */
export function verbose(options: CommonOptions, message: string): void {
  if (options.verbose !== true) return;
  process.stderr.write(`${message}\n`);
}

/**
 * Emits a result and either prints it or writes it to a file.
 *
 * When `--json` is set the value is serialised. Otherwise the caller's renderer supplies the
 * human-readable text. Both are the command's product, so both go to stdout.
 */
export async function emit(
  options: CommonOptions,
  value: unknown,
  render: () => string,
): Promise<void> {
  const text = options.json === true ? formatJson(value) : render();

  if (options.output === undefined) {
    process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
    return;
  }

  // Writing to a file is opt-in and explicit, so a user always knows when data left the terminal.
  await writeFile(options.output, text, 'utf8');
  note(options, `Wrote ${options.output}`);
}

/** Reports a failure on stderr and returns the matching exit code. */
export function fail(
  failure: { readonly code: string; readonly message: string; readonly hint?: string },
  useColour: boolean,
): number {
  process.stderr.write(`${formatFailure(failure, useColour)}\n`);
  return EXIT.failure;
}

/** Reports a usage error on stderr and returns the usage exit code. */
export function usage(message: string): number {
  process.stderr.write(`${message}\n`);
  return EXIT.usage;
}

/**
 * Reads a schema snapshot from a file.
 *
 * The snapshot is validated enough to be usable and no further. It is a plain document by design — that is
 * what lets one be committed and reviewed — so a malformed one is reported with the specific problem
 * rather than as an opaque failure somewhere inside validation.
 */
export async function readSchemaSnapshot(
  filePath: string,
): Promise<Result<SchemaSnapshot, string>> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch {
    return { ok: false, error: `The schema snapshot at "${filePath}" could not be read.` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The schema snapshot is not valid JSON.' };
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: 'The schema snapshot must be a JSON object.' };
  }

  const candidate = parsed as Partial<SchemaSnapshot>;
  if (candidate.kind !== 'openreportops.schema-snapshot') {
    return {
      ok: false,
      error:
        'The document is not an OpenReportOps schema snapshot. Capture one with "openreportops database snapshot".',
    };
  }
  if (!Array.isArray(candidate.tables)) {
    return { ok: false, error: 'The schema snapshot has no tables array.' };
  }

  return {
    ok: true,
    value: {
      ...candidate,
      foreignKeys: candidate.foreignKeys ?? [],
      indexes: candidate.indexes ?? [],
    } as SchemaSnapshot,
  };
}
