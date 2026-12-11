/**
 * A snapshot of a database schema.
 *
 * Schema information is always obtained through a read-only adapter and then
 * reduced to this plain structure. Connection details and credentials are never
 * part of a snapshot, so snapshots are safe to commit to a repository and to
 * hand to an AI model.
 */
export interface SchemaColumn {
  readonly name: string;
  readonly dataType: string;
  readonly isNullable: boolean;
  readonly isPrimaryKey: boolean;
}

export interface SchemaTable {
  /** Schema, database, or catalog the table belongs to. */
  readonly container: string;
  readonly name: string;
  readonly kind: 'table' | 'view';
  readonly columns: readonly SchemaColumn[];
}

/** Immutable collection of tables and views plus its provenance. */
export interface SchemaSnapshot {
  readonly kind: 'openreportops.schema-snapshot';
  readonly version: 1;
  /** Adapter that produced the snapshot, e.g. `sql-server`. */
  readonly source: string;
  readonly database?: string;
  /** ISO-8601 timestamp of when the snapshot was captured. */
  readonly capturedAt: string;
  readonly tables: readonly SchemaTable[];
}

/** Allowed query shapes for read-only database access. */
export type ReadOnlyQueryKind = 'metadata-tables' | 'metadata-columns';

/** A request to a database adapter. Never carries credentials. */
export interface SchemaRequest {
  readonly limits: { readonly maxTables: number };
}

/**
 * Read-only database introspection adapter.
 *
 * Implementations must not accept arbitrary SQL from callers, must not write,
 * and must not embed credentials in returned values or error messages.
 */
export interface DatabaseAdapter {
  readonly id: string;
  readonly displayName: string;
  readonly version: string;
  readonly supports: readonly ReadOnlyQueryKind[];
  /** Captures a schema snapshot, or reports an operational failure. */
  readonly captureSchema: (request: SchemaRequest) => Promise<SchemaCaptureResult>;
}

export type SchemaCaptureResult =
  | { readonly ok: true; readonly snapshot: SchemaSnapshot }
  | { readonly ok: false; readonly reason: string; readonly code: string };
