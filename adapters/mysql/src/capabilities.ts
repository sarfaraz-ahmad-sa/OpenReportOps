import type { ReadOnlyQueryKind } from '@openreportops/core';

/**
 * Read-only query shapes this adapter is permitted to issue.
 *
 * A closed list. There is deliberately no "raw SQL" member, so a caller cannot ask this adapter to run
 * arbitrary SQL even by accident.
 */
export const SUPPORTED_QUERY_KINDS: readonly ReadOnlyQueryKind[] = Object.freeze([
  'metadata-tables',
  'metadata-columns',
  'metadata-constraints',
]);

/** Catalogue views consulted when capturing a schema snapshot. */
export const CATALOGUE_VIEWS: readonly string[] = Object.freeze([
  'information_schema.TABLES',
  'information_schema.COLUMNS',
  'information_schema.KEY_COLUMN_USAGE',
  'information_schema.STATISTICS',
]);
