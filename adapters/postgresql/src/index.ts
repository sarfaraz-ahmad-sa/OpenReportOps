/**
 * PostgreSQL schema adapter for OpenReportOps.
 *
 * Read-only by construction, and enforced by the server rather than promised by this code: the whole
 * capture runs inside a `READ ONLY` transaction with a statement timeout. The entire read surface is
 * the fixed catalogue queries in `capture.ts`, listed in {@link CATALOGUE_VIEWS} so they can be
 * reviewed at a glance.
 *
 * There is no code path that accepts SQL from a caller, and every driver error passes through
 * `safeErrorMessage` before it becomes a diagnostic, so a connection string echoed by the driver
 * cannot reach a log or an MCP client.
 */
export * from './adapter.js';
export * from './capabilities.js';
export * from './capture.js';
export * from './profile.js';
