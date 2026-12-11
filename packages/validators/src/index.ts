/**
 * Validation for OpenReportOps.
 *
 * Everything here is a pure function of a report definition plus, optionally, a schema snapshot. No
 * connection is opened, so validation is deterministic, fast, and safe to run on every commit.
 *
 * The governing rule is that a result never overstates what it checked: `ValidationScope` records
 * which checks ran, and a check that could not run is reported as not checked rather than as a pass.
 */
export * from './types.js';
export * from './validate.js';
