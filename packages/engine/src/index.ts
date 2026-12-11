/**
 * Report inspection orchestration for OpenReportOps.
 *
 * This package exists so the CLI and the MCP server cannot drift apart. Both need to answer "which
 * reports are here?", "load this one", and "what does it depend on?", and a difference between the two —
 * a limit enforced in one but not the other — would be a security hole that only appears through
 * whichever interface a user happens to reach for.
 *
 * Everything here is plain data in and plain data out. Formatting belongs to the caller: the CLI renders
 * a table, the MCP server returns JSON, and neither decides what an analysis means.
 */
export * from './loader.js';
export * from './operations.js';
