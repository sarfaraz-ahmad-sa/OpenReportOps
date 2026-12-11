/**
 * Parser contracts for OpenReportOps.
 *
 * Phase 0 defines the format-detection and parser-registration surface only.
 * Concrete parsers for the documented OpenReportOps report-definition format and
 * for verified Crystal Reports exports are implemented in Phase 1 and Phase 6
 * respectively. See `docs/architecture.md` for the adapter architecture.
 */
export * from './detection.js';
