/**
 * Microsoft SQL Server schema adapter for OpenReportOps.
 *
 * Read-only introspection is implemented in Phase 5. The adapter will only ever
 * issue catalogue queries against the metadata views listed below; it will never
 * execute caller-supplied SQL and will never write to the target database.
 */
export * from './capabilities.js';
