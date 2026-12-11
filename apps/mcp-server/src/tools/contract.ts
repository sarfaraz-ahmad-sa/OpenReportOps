import { z } from 'zod';

import type { EngineFailure, ReportEngine } from '@openreportops/engine';

/**
 * The contract every MCP tool in this server follows.
 *
 * Centralising the shape is what makes the server's behaviour uniform: a tool cannot forget to validate
 * its input, cannot return a stack trace, and cannot report success without a result. Each rule here
 * exists because the alternative has a concrete failure mode.
 */

/** A tool failure, in the shape a client can act on. */
export interface ToolFailure {
  readonly code: string;
  /** A single sentence for a user. Never a stack trace, a path, or a secret. */
  readonly message: string;
  /** What to do about it, when there is something useful to say. */
  readonly hint?: string;
}

/** Every tool returns this shape, so a client never has to guess. */
export type ToolResult<T> =
  | { readonly ok: true; readonly result: T; readonly diagnostics: readonly ToolDiagnostic[] }
  | { readonly ok: false; readonly error: ToolFailure };

/** A diagnostic as it appears on the wire, with no internal fields. */
export interface ToolDiagnostic {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly location?: string;
}

/**
 * Converts an engine failure into a tool failure.
 *
 * The mapping is explicit rather than a passthrough so that a new engine failure kind forces a decision
 * here instead of leaking a raw message to a client. `unsafe-path` deliberately loses the path.
 */
export function toToolFailure(failure: EngineFailure): ToolFailure {
  switch (failure.kind) {
    case 'unsafe-path':
      return {
        code: 'ERR_PATH_REJECTED',
        message: failure.message,
        hint: 'Paths must be inside the analysis root the server was started with.',
      };
    case 'not-found':
      return { code: 'ERR_NOT_FOUND', message: failure.message };
    case 'unsupported-format':
      return { code: 'ERR_UNSUPPORTED_FORMAT', message: failure.message };
    case 'ambiguous-format':
      return { code: 'ERR_AMBIGUOUS_FORMAT', message: failure.message };
    case 'too-large':
      return { code: 'ERR_FILE_TOO_LARGE', message: failure.message };
    case 'invalid-content':
      return { code: 'ERR_INVALID_CONTENT', message: failure.message };
    case 'limit-exceeded':
      return { code: 'ERR_LIMIT_EXCEEDED', message: failure.message };
  }
}

/** A diagnostic as the engine and its packages produce it. */
export interface SourceDiagnostic {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly location?: string | undefined;
}

/**
 * Wraps a tool body so that no defect reaches a client.
 *
 * An unexpected throw becomes a fixed message and a generic code. This matters because a tool runs inside
 * a model's context: a stack trace there is both useless and a disclosure risk, since frames name
 * internal modules and paths.
 */
export async function runTool<T>(body: () => Promise<ToolResult<T>>): Promise<ToolResult<T>> {
  try {
    return await body();
  } catch {
    return {
      ok: false,
      error: {
        code: 'ERR_INTERNAL',
        message: 'The operation failed unexpectedly. No detail is available to the client.',
        hint: 'Run the equivalent command locally with --verbose to see the cause.',
      },
    };
  }
}

/** Maps engine diagnostics onto the wire shape, dropping anything internal. */
export function toToolDiagnostics(
  diagnostics: readonly SourceDiagnostic[],
): readonly ToolDiagnostic[] {
  return diagnostics.map((entry) => ({
    code: entry.code,
    severity: entry.severity,
    message: entry.message,
    ...(entry.location === undefined ? {} : { location: entry.location }),
  }));
}

/** A path argument, resolved against the server's root by the engine. */
export const pathArgument = z
  .string()
  .min(1)
  .max(4096)
  .describe('Path to a report, relative to the analysis root the server was started with.');

export const directoryArgument = z
  .string()
  .min(1)
  .max(4096)
  .optional()
  .describe('Directory to walk, relative to the analysis root. Defaults to the root itself.');

export const documentFormatArgument = z
  .enum(['markdown', 'json'])
  .optional()
  .describe('Document format. Markdown is intended for people; JSON for tooling.');

/**
 * Whether to compare data types as well as names.
 *
 * Off by default and stated as such, because a report's notion of a type is coarse — `number` maps to a
 * dozen SQL types — so a mismatch is frequently a false positive rather than a defect.
 */
export const checkDataTypesArgument = z
  .boolean()
  .optional()
  .describe(
    'Also compare field data types against the schema. Off by default; mismatches are often false positives.',
  );

export const migrationTargetArgument = z
  .enum(['power-bi', 'ssrs', 'generic'])
  .optional()
  .describe('Target platform for a migration assessment. Generic reports general readiness.');

/**
 * A schema snapshot supplied inline.
 *
 * Inline rather than by reference, so a client cannot ask the server to read a snapshot from an arbitrary
 * location: the snapshot is data the client already holds. The shape is validated here because a
 * malformed snapshot would otherwise fail deep inside validation with a confusing message.
 */
export const schemaSnapshotArgument = z
  .object({
    kind: z.literal('openreportops.schema-snapshot'),
    version: z.literal(1),
    source: z.string().min(1),
    database: z.string().optional(),
    capturedAt: z.string().min(1),
    tables: z
      .array(
        z.object({
          container: z.string(),
          name: z.string().min(1),
          kind: z.enum(['table', 'view']),
          columns: z.array(
            z.object({
              name: z.string().min(1),
              dataType: z.string(),
              isNullable: z.boolean(),
              isPrimaryKey: z.boolean(),
              ordinal: z.number().int().nonnegative(),
              maxLength: z.number().optional(),
              precision: z.number().optional(),
              scale: z.number().optional(),
            }),
          ),
        }),
      )
      .optional(),
    foreignKeys: z.array(z.unknown()).optional(),
    indexes: z.array(z.unknown()).optional(),
  })
  .optional()
  .describe(
    'A schema snapshot to validate against. Without one, database checks are reported as not performed rather than as passed.',
  );

/** Context a tool needs, passed in so tools stay testable without a server. */
export interface ToolContext {
  readonly engine: ReportEngine;
}
