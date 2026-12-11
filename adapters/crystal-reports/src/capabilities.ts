import type { AdapterCapabilities } from '@openreportops/core';

/**
 * Verified capability scope for the Crystal Reports adapter.
 *
 * Every flag is `false` in Phase 0 because no parser has been verified against
 * legally obtained sample exports yet. Flags are raised only as part of Phase 6,
 * one integration test at a time.
 */
export const CRYSTAL_REPORTS_CAPABILITIES: AdapterCapabilities = Object.freeze({
  metadata: false,
  fields: false,
  parameters: false,
  formulas: false,
  sections: false,
  subreports: false,
  dataSources: false,
  dependencies: false,
});

/** Input shapes the Crystal Reports adapter will accept once Phase 6 lands. */
export type CrystalReportsInputKind = 'report-definition-export' | 'raw-rpt-binary';

/** Whether a given input kind is supported by the verified parser path. */
export const CRYSTAL_REPORTS_SUPPORTED_INPUTS: readonly CrystalReportsInputKind[] = Object.freeze([
  'report-definition-export',
]);
