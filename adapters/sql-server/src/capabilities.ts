import type { ReadOnlyQueryKind } from '@openreportops/core';

/**
 * Read-only query shapes this adapter is permitted to issue.
 *
 * A closed list. There is deliberately no "raw SQL" member, so a caller cannot ask this adapter to run
 * arbitrary SQL even by accident, and SQL produced by a model cannot be executed through it.
 */
export const SUPPORTED_QUERY_KINDS: readonly ReadOnlyQueryKind[] = Object.freeze([
  'metadata-tables',
  'metadata-columns',
  'metadata-constraints',
]);

/**
 * Catalogue views consulted when capturing a schema snapshot.
 *
 * Listed so a reviewer can see the entire read surface in one place. The `sys` views add foreign keys
 * and indexes, which `INFORMATION_SCHEMA` does not expose for SQL Server.
 */
export const CATALOGUE_VIEWS: readonly string[] = Object.freeze([
  'INFORMATION_SCHEMA.TABLES',
  'INFORMATION_SCHEMA.COLUMNS',
  'INFORMATION_SCHEMA.TABLE_CONSTRAINTS',
  'INFORMATION_SCHEMA.KEY_COLUMN_USAGE',
  'sys.foreign_key_columns',
  'sys.foreign_keys',
  'sys.indexes',
  'sys.index_columns',
  'sys.tables',
  'sys.columns',
  'sys.schemas',
]);
