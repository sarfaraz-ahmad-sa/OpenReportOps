/**
 * Parser contracts and format detection for OpenReportOps.
 *
 * Implemented parser:
 * - `openreportops.report-definition` version 1.0 (`JsonReportDefinitionAdapter`).
 *
 * Unsupported by design:
 * - Raw Crystal Reports `.rpt` binaries. See `docs/crystal-reports.md`.
 */
export * from './detection.js';
export * from './json-report-adapter.js';
export * from './report-definition-format.js';
export * from './report-definition-mapper.js';
export * from './report-definition-schema.js';
export * from './router.js';
export * from './sensitive-keys.js';
