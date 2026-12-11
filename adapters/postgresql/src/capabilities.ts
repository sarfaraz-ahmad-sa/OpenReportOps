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
  'information_schema.tables',
  'information_schema.columns',
  'pg_catalog.pg_constraint',
  'pg_catalog.pg_class',
  'pg_catalog.pg_namespace',
  'pg_catalog.pg_attribute',
  'pg_catalog.pg_index',
]);

/**
 * Session statements the adapter issues.
 *
 * Not a write: these change only the transaction's own behaviour, and both are part of the read-only
 * guarantee rather than an exception to it.
 */
export const SESSION_STATEMENTS: readonly string[] = Object.freeze([
  'BEGIN READ ONLY',
  'SET LOCAL statement_timeout',
  'COMMIT',
  'ROLLBACK',
]);
