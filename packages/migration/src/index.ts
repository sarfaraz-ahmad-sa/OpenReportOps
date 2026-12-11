/**
 * Migration assessment and documentation generation for OpenReportOps.
 *
 * Documentation is deterministic, so generated output can be committed and reviewed without producing
 * a spurious diff on every run. Assessment is deliberately coarse and reports an `unknown` effort when
 * part of the report was never read, because a numeric estimate would imply a precision this analysis
 * does not have.
 */
export * from './assess.js';
export * from './document.js';
export * from './types.js';
