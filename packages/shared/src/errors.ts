/**
 * Machine-readable error codes.
 *
 * These codes are part of the public contract: they are returned to the CLI and
 * to MCP clients, so they must stay stable and must never embed user data.
 */
export type ErrorCode =
  | 'ERR_INVALID_INPUT'
  | 'ERR_UNSUPPORTED_FORMAT'
  | 'ERR_PARSE_FAILED'
  | 'ERR_FILE_NOT_FOUND'
  | 'ERR_FILE_TOO_LARGE'
  | 'ERR_PATH_OUTSIDE_ROOT'
  | 'ERR_RECURSION_LIMIT'
  | 'ERR_DATABASE_UNAVAILABLE'
  | 'ERR_UNSAFE_SQL'
  | 'ERR_NOT_IMPLEMENTED'
  | 'ERR_INTERNAL';

/**
 * A single validation or analysis finding produced by OpenReportOps.
 *
 * Findings are deliberately plain data so they can be serialized to JSON,
 * Markdown, or an MCP tool response without further transformation.
 */
export interface Diagnostic {
  /** Stable machine-readable identifier, e.g. `report.field.missing`. */
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  /** Human-readable, single-sentence description. */
  readonly message: string;
  /** Optional path to the offending artifact, relative to the analysis root. */
  readonly path?: string;
  /** Optional location inside the artifact, e.g. a section or formula name. */
  readonly location?: string;
  /** Optional remediation hint that never contains secrets. */
  readonly hint?: string;
}

/**
 * Creates a diagnostic. Provided so every package builds diagnostics the same
 * way and so optional fields are only present when a value was supplied.
 */
export function diagnostic(
  code: string,
  severity: Diagnostic['severity'],
  message: string,
  extras: Omit<Diagnostic, 'code' | 'severity' | 'message'> = {},
): Diagnostic {
  return {
    code,
    severity,
    message,
    ...(extras.path !== undefined ? { path: extras.path } : {}),
    ...(extras.location !== undefined ? { location: extras.location } : {}),
    ...(extras.hint !== undefined ? { hint: extras.hint } : {}),
  };
}
