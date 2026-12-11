import type { ReadOnlyQueryKind } from '@openreportops/core';

/** Read-only query shapes this adapter is permitted to issue. */
export const SUPPORTED_QUERY_KINDS: readonly ReadOnlyQueryKind[] = Object.freeze([
  'metadata-tables',
  'metadata-columns',
]);

/** Catalogue views consulted when capturing a schema snapshot. */
export const CATALOGUE_VIEWS: readonly string[] = Object.freeze([
  'information_schema.tables',
  'information_schema.columns',
]);
