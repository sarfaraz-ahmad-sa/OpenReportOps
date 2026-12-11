/**
 * MySQL and MariaDB schema adapter for OpenReportOps.
 *
 * Read-only by construction. The entire read surface is the fixed catalogue queries in `capture.ts`,
 * listed in {@link CATALOGUE_VIEWS} so they can be reviewed at a glance. There is no code path that
 * accepts SQL from a caller: a profile names an environment variable rather than holding a password,
 * `multipleStatements` is disabled in the connection options, and every driver error passes through
 * `safeErrorMessage` before it becomes a diagnostic.
 *
 * The one statement this adapter issues outside `information_schema` is `SET SESSION
 * max_execution_time`, which bounds query time because `mysql2` has no per-query timeout. It changes
 * session state, never data, and is skipped when the server does not support it.
 */
export * from './adapter.js';
export * from './capabilities.js';
export * from './capture.js';
export * from './profile.js';
