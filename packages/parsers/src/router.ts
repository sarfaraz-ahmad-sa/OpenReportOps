import path from 'node:path';

import type { ParseRequest, ReportAdapter } from '@openreportops/core';
import { withLimits } from '@openreportops/shared';

import type { FormatDescriptor, RoutingDecision } from './detection.js';
import { FORMAT_SNIFF_BYTES } from './json-report-adapter.js';

/**
 * Formats OpenReportOps knows about, including ones it cannot parse.
 *
 * Listing an unparsed format is deliberate: it lets the CLI and MCP server answer "why
 * can't you read my file?" with a specific, accurate reason instead of a generic failure.
 * A `parsed: false` entry never leads to a parse attempt.
 */
export const KNOWN_FORMATS: readonly FormatDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'openreportops.json',
    extensions: Object.freeze(['json']),
    parsed: true,
    note: 'OpenReportOps JSON report definition. The "format" key must appear in the first 8192 bytes.',
  }),
  Object.freeze({
    id: 'crystal-reports.report-definition-export',
    extensions: Object.freeze(['json']),
    parsed: true,
    note: 'A report-definition export produced by a licensed Crystal Reports runtime. Requires the Crystal bridge.',
  }),
  Object.freeze({
    id: 'crystal-reports.rpt',
    extensions: Object.freeze(['rpt']),
    parsed: false,
    note: 'Crystal Reports .rpt is a proprietary binary container; OpenReportOps does not parse it. Export the report definition instead.',
  }),
]);

/**
 * Limits applied while only *routing* a file.
 *
 * Adapter `canParse` implementations must decide with a bounded prefix read rather than a
 * full parse, so that inventorying a large tree of unrelated JSON files does not read
 * every one of them. A full parse always receives the caller's real limits.
 */
export const ROUTING_LIMITS = withLimits({
  maxFileSizeBytes: FORMAT_SNIFF_BYTES,
  maxDepth: 0,
  maxFiles: 0,
  maxDiagnostics: 0,
  maxExpressionLength: 0,
});

/**
 * Routes a path to a single adapter.
 *
 * Two adapters claiming one file is a real possibility — the OpenReportOps JSON adapter and
 * the Crystal export adapter both read `.json` — so ambiguity is surfaced rather than
 * silently resolved by registration order. Callers that already know which adapter they
 * want should skip routing.
 */
export async function routePath(
  displayPath: string,
  adapters: readonly ReportAdapter[],
): Promise<RoutingDecision> {
  const request = buildRoutingRequest(displayPath);

  const claims: ReportAdapter[] = [];
  for (const adapter of adapters) {
    if (await adapter.canParse(request)) claims.push(adapter);
  }

  const [only, ...rest] = claims;
  if (only !== undefined && rest.length === 0) return { status: 'routed', adapter: only };
  if (only !== undefined) return { status: 'ambiguous', adapters: claims };

  const extension = path.extname(displayPath).toLowerCase().replace(/^\./, '');
  return {
    status: 'unsupported',
    extension,
    known: KNOWN_FORMATS.filter((format) => format.extensions.includes(extension)),
  };
}

function buildRoutingRequest(displayPath: string): ParseRequest {
  return {
    absolutePath: displayPath,
    root: path.dirname(displayPath),
    displayPath,
    limits: ROUTING_LIMITS,
  };
}
