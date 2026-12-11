import type { ReportAdapter } from '@openreportops/core';

/** A format OpenReportOps recognises, whether or not a parser exists for it yet. */
export interface FormatDescriptor {
  /** Stable format id, e.g. `openreportops.json`. */
  readonly id: string;
  /** File extensions, lower-case and without a leading dot. */
  readonly extensions: readonly string[];
  /** Whether a parser adapter is currently registered for this format. */
  readonly parsed: boolean;
  /** Human-readable note shown by the CLI and MCP tools. */
  readonly note: string;
}

/**
 * Result of routing a file to an adapter.
 *
 * `unsupported` is an expected outcome, not an error: users routinely point OpenReportOps
 * at files it cannot read, and the CLI must explain why rather than fail opaquely.
 */
export type RoutingDecision =
  | { readonly status: 'routed'; readonly adapter: ReportAdapter }
  | { readonly status: 'ambiguous'; readonly adapters: readonly ReportAdapter[] }
  | {
      readonly status: 'unsupported';
      readonly extension: string;
      readonly known: readonly FormatDescriptor[];
    };
