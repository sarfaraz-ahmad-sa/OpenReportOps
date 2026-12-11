/**
 * Wire protocol between the TypeScript engine and the Crystal Reports bridge.
 *
 * The Crystal Reports .NET runtime is Windows-only, so every call that needs it crosses a
 * process boundary into a small C# bridge. This module is the single definition of that
 * boundary: both sides are written against it, and the TypeScript side is tested against a fake
 * bridge that speaks it.
 *
 * Framing is one JSON object per line on stdin and stdout of the bridge process. Line framing
 * is used rather than a length prefix because it is trivial to implement correctly on both
 * sides, and a malformed line can be reported and skipped instead of desynchronising the stream.
 * Bridge logging goes to stderr and is never parsed.
 *
 * Invariants the bridge must uphold:
 *
 * - It never writes to the target report before every requested operation has succeeded.
 * - It never returns a stack trace, a connection string, or a filesystem path in an error.
 * - It never executes SQL that came from a caller.
 * - It reports the operations it actually implements, so capability claims stay truthful.
 */

/** Protocol version. Bumped on any breaking change to a message shape. */
export const BRIDGE_PROTOCOL_VERSION = '1.0';

/**
 * Operations the bridge can be asked to perform.
 *
 * The request schema is a closed union, so an operation that is not listed here cannot be
 * requested at all. That keeps a typo from silently becoming an unverified attempt.
 */
export type BridgeOperation =
  // Diagnostics
  | 'handshake'
  | 'inspect'
  | 'get-formulas'
  | 'get-parameters'
  | 'get-tables'
  | 'verify-database'
  | 'export'
  /**
   * Applies several edit operations under one load/save cycle.
   *
   * Worth its own operation rather than a client-side loop: reloading a large report per edit
   * is slow, and a single cycle is the only way to guarantee that a failure part-way through
   * leaves the original file untouched.
   */
  | 'edit-session'
  // Editing
  | 'set-formula'
  | 'delete-formula'
  | 'add-parameter'
  | 'set-parameter'
  | 'delete-parameter'
  | 'add-group'
  | 'delete-group'
  | 'add-sort'
  | 'delete-sort'
  | 'add-running-total'
  | 'delete-running-total'
  | 'set-selection-formula'
  | 'set-command-sql'
  | 'add-table'
  | 'remove-table'
  | 'set-datasource'
  | 'set-text'
  | 'set-object-properties'
  | 'set-field-format'
  | 'set-conditional-formula'
  | 'set-section-properties'
  | 'add-section'
  | 'delete-section'
  | 'move-object'
  | 'add-subreport'
  | 'set-subreport-links'
  | 'set-page-setup'
  | 'add-text-object'
  | 'add-field-object'
  | 'delete-object';

/** Every operation the protocol defines, in a stable order. */
export const BRIDGE_OPERATIONS: readonly BridgeOperation[] = Object.freeze([
  'handshake',
  'inspect',
  'get-formulas',
  'get-parameters',
  'get-tables',
  'verify-database',
  'export',
  'edit-session',
  'set-formula',
  'delete-formula',
  'add-parameter',
  'set-parameter',
  'delete-parameter',
  'add-group',
  'delete-group',
  'add-sort',
  'delete-sort',
  'add-running-total',
  'delete-running-total',
  'set-selection-formula',
  'set-command-sql',
  'add-table',
  'remove-table',
  'set-datasource',
  'set-text',
  'set-object-properties',
  'set-field-format',
  'set-conditional-formula',
  'set-section-properties',
  'add-section',
  'delete-section',
  'move-object',
  'add-subreport',
  'set-subreport-links',
  'set-page-setup',
  'add-text-object',
  'add-field-object',
  'delete-object',
]);

/** Request identifier. Echoed back so responses can be matched to requests. */
export type BridgeRequestId = number;

/** A single request line. */
export interface BridgeRequest<P = unknown> {
  readonly protocol: string;
  readonly id: BridgeRequestId;
  readonly operation: BridgeOperation;
  readonly params: P;
}

/** An error the bridge reports without leaking internals. */
export interface BridgeError {
  /** Stable machine-readable code, e.g. `ERR_CRYSTAL_RUNTIME_MISSING`. */
  readonly code: string;
  /** Single-sentence, user-facing message. Never a stack trace. */
  readonly message: string;
  /** Optional remediation hint, e.g. which Crystal runtime to install. */
  readonly hint?: string;
}

/** A successful response line. */
export interface BridgeSuccess<R = unknown> {
  readonly id: BridgeRequestId;
  readonly ok: true;
  readonly result: R;
}

/** A failed response line. */
export interface BridgeFailure {
  readonly id: BridgeRequestId;
  readonly ok: false;
  readonly error: BridgeError;
}

export type BridgeResponse<R = unknown> = BridgeSuccess<R> | BridgeFailure;

/** What the bridge reports about itself and the machine it runs on. */
export interface BridgeHandshake {
  readonly bridgeVersion: string;
  readonly protocolVersion: string;
  /** `true` only when the Crystal assemblies were located and loaded. */
  readonly runtimeAvailable: boolean;
  /** Crystal runtime version, when it could be read. */
  readonly runtimeVersion?: string;
  readonly platform: string;
  /**
   * Operations this instance implements *and* whose runtime prerequisites are satisfied.
   *
   * Capability reporting is derived from this rather than from a static list, so the engine
   * cannot advertise an operation the bridge would refuse.
   */
  readonly operations: readonly BridgeOperation[];
  /** Non-fatal notes, e.g. a missing optional renderer. */
  readonly notes: readonly string[];
}

/** Outcome of one requested operation. */
export interface BridgeOperationResult {
  readonly operation: BridgeOperation;
  readonly applied: boolean;
  /** Human-readable summary, safe to show a user. */
  readonly message: string;
  /** Names of assets affected, used for reporting and dependency bookkeeping. */
  readonly affected: readonly string[];
}

/** Outcome of an edit session, which applies several operations in one load/save cycle. */
export interface BridgeEditResult {
  readonly operations: readonly BridgeOperationResult[];
  /** Path the bridge wrote. The caller owns any further move. */
  readonly savedTo: string;
  readonly saved: boolean;
}

/** Export formats the bridge may support, depending on installed renderers. */
export type BridgeExportFormat =
  'pdf' | 'xls' | 'xlsx' | 'csv' | 'rtf' | 'doc' | 'docx' | 'png' | 'jpg';

/** Builds a request envelope. Provided so callers never hand-write the wire shape. */
export function createRequest<P>(
  id: BridgeRequestId,
  operation: BridgeOperation,
  params: P,
): BridgeRequest<P> {
  return { protocol: BRIDGE_PROTOCOL_VERSION, id, operation, params };
}

/**
 * Serializes a message for the wire.
 *
 * The trailing newline is part of the framing contract. `JSON.stringify` escapes newlines
 * inside string literals, so a payload can never break framing.
 */
export function encodeMessage(message: unknown): string {
  return `${JSON.stringify(message)}\n`;
}

/**
 * Parses one line into a JSON object without judging its shape.
 *
 * Returns `undefined` for a line that is empty, is not JSON, or is not an object. Kept separate from
 * the envelope checks below so that a caller can tell "this line is not JSON at all" from "this line
 * is JSON but is not the message we expected", which are different problems to report.
 */
export function decodeMessage(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  return parsed as Record<string, unknown>;
}

/**
 * Parses one line of bridge *output*.
 *
 * Returns `undefined` when the line is not a valid response envelope. The client treats that as a
 * protocol violation rather than as an error response: a malformed line means the stream is no
 * longer trustworthy, and guessing at its meaning would hide the real problem.
 */
export function decodeResponse(line: string): BridgeResponse | undefined {
  const parsed = decodeMessage(line);
  if (parsed === undefined) return undefined;
  if (typeof parsed['id'] !== 'number' || typeof parsed['ok'] !== 'boolean') return undefined;
  return parsed as unknown as BridgeResponse;
}

/**
 * Parses one line of bridge *input*.
 *
 * Used by tests and by any harness that drives the engine's side of the protocol. The bridge itself
 * parses requests in C#, against the same field names.
 */
export function decodeRequest(line: string): BridgeRequest | undefined {
  const parsed = decodeMessage(line);
  if (parsed === undefined) return undefined;
  if (typeof parsed['id'] !== 'number') return undefined;
  if (typeof parsed['operation'] !== 'string' || parsed['operation'].length === 0) return undefined;

  return {
    protocol: typeof parsed['protocol'] === 'string' ? parsed['protocol'] : '',
    id: parsed['id'],
    operation: parsed['operation'] as BridgeOperation,
    params: parsed['params'],
  };
}

/** True when a response carries a result rather than an error. */
export function isSuccess<R>(response: BridgeResponse<R>): response is BridgeSuccess<R> {
  return response.ok;
}
