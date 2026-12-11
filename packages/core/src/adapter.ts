import type { Diagnostic, ResourceLimits, Result } from '@openreportops/shared';

import type { ReportDefinition } from './report.js';

/**
 * Everything an adapter needs to analyze one artifact.
 *
 * `absolutePath` has already passed path-safety validation and resource-limit
 * checks performed by the core; adapters must still treat file *contents* as
 * untrusted.
 */
export interface ParseRequest {
  /** Absolute, validated path to the artifact. */
  readonly absolutePath: string;
  /** Root directory used to compute relative display paths. */
  readonly root: string;
  /** Path shown in diagnostics and reports. Always relative to `root`. */
  readonly displayPath: string;
  readonly limits: ResourceLimits;
}

/**
 * Failure modes an adapter may report without throwing.
 *
 * Adapters must return these instead of leaking parser internals, so that no
 * stack trace or filesystem detail ever reaches an MCP client.
 */
export type ParseFailure =
  | { readonly kind: 'unsupported-format'; readonly message: string }
  | { readonly kind: 'invalid-content'; readonly message: string }
  | { readonly kind: 'too-large'; readonly message: string }
  | { readonly kind: 'unsafe-input'; readonly message: string };

/** Successful parse output, including non-fatal diagnostics. */
export interface ParseSuccess {
  readonly definition: ReportDefinition;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * A report parser adapter.
 *
 * Implementations must be:
 * - **pure with respect to the network** — no outbound calls during parsing;
 * - **read-only** — never modify the artifact under analysis;
 * - **deterministic** — the same input yields the same output;
 * - **safe** — never evaluate expressions extracted from a report.
 */
export interface ReportAdapter {
  /** Machine-readable adapter id, e.g. `openreportops.json`. */
  readonly id: string;
  readonly displayName: string;
  readonly version: string;
  /** Formats this adapter claims, e.g. `['json','openreportops.json']`. */
  readonly formats: readonly string[];
  /**
   * Capability flags.
   *
   * Adapters must report honestly. A `false` flag means OpenReportOps does not
   * currently extract that information for this format, and the documentation
   * generated for the format must say so.
   */
  readonly capabilities: AdapterCapabilities;
  /** Cheap check (extension plus optional content sniff) used for routing. */
  readonly canParse: (request: ParseRequest) => boolean | Promise<boolean>;
  /** Parses the artifact, returning a `Result` instead of throwing. */
  readonly parse: (request: ParseRequest) => Promise<Result<ParseSuccess, ParseFailure>>;
}

/** Which parts of the normalized model an adapter is able to populate. */
export interface AdapterCapabilities {
  readonly metadata: boolean;
  readonly fields: boolean;
  readonly parameters: boolean;
  readonly formulas: boolean;
  readonly sections: boolean;
  readonly subreports: boolean;
  readonly dataSources: boolean;
  readonly dependencies: boolean;
}
