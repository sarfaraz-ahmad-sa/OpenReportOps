/**
 * Crystal Reports adapter for OpenReportOps.
 *
 * IMPORTANT — read this before relying on this adapter.
 *
 * Crystal Reports `.rpt` files are a proprietary, undocumented binary container.
 * OpenReportOps does **not** parse arbitrary `.rpt` files, does not claim to, and
 * does not bundle any SAP SDK component.
 *
 * The supported path, implemented in Phase 6, is to consume *exports* produced by
 * a licensed Crystal Reports environment, for which the structure is verified by
 * integration tests. Adapter capability flags below describe that verified scope
 * only; anything outside it must be reported to users as unsupported.
 *
 * See `docs/crystal-reports.md` for the supported versions, export procedure, and
 * the full list of documented limitations.
 */
export * from './capabilities.js';
