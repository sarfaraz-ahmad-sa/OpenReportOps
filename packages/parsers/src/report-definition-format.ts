/**
 * Versioned JSON report-definition format.
 *
 * This is OpenReportOps' own interchange format. It exists so that a reporting
 * platform's export can be normalized once and analyzed by the whole engine, and so
 * that developers have a documented, schema-validated target to export to.
 *
 * It is not a proprietary format and not a wrapper around any vendor file: a binary
 * `.rpt` is never read by this parser. See `docs/crystal-reports.md`.
 */
export const REPORT_DEFINITION_FORMAT = 'openreportops.report-definition';

/** Format versions this parser accepts, newest first. */
export const SUPPORTED_FORMAT_VERSIONS = ['1.0'] as const;

/** A format version accepted by this parser. */
export type SupportedFormatVersion = (typeof SUPPORTED_FORMAT_VERSIONS)[number];

/** Relative location of the published JSON Schema for version 1.0. */
export const REPORT_DEFINITION_SCHEMA_ID =
  'https://openreportops.dev/schemas/report-definition-1.0.json';
