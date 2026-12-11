/**
 * Microsoft SQL Server schema adapter for OpenReportOps.
 *
 * Read-only by construction. The entire read surface is the fixed catalogue queries in `capture.ts`,
 * which are listed in {@link CATALOGUE_VIEWS} so they can be reviewed at a glance. There is no code
 * path that accepts SQL from a caller, issues a write, or returns a connection string: a profile
 * names an environment variable rather than holding a password, and every driver error passes through
 * `safeErrorMessage` before it becomes a diagnostic.
 *
 * A report definition can be analyzed without any database at all. Connecting is opt-in, and only the
 * `database verify` command and its MCP equivalent ever open a connection.
 */
export * from './adapter.js';
export * from './capabilities.js';
export * from './capture.js';
export * from './profile.js';
