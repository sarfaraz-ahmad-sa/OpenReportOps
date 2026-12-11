/**
 * Analysis for OpenReportOps.
 *
 * Everything here is a pure function of the normalized model: no I/O, no clock, no locale
 * dependence. The same input always produces the same output, which is what lets callers diff
 * two analysis runs and expect an empty result.
 */
export * from './analyze.js';
export * from './compare.js';
export * from './dependency-graph.js';
export * from './ordering.js';
export * from './types.js';
export * from './usage.js';
