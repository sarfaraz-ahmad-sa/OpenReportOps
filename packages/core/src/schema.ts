import type { Diagnostic } from '@openreportops/shared';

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
  /** Ordinal position, so a diff of two snapshots is stable rather than array-order dependent. */
  readonly ordinal: number;
  readonly maxLength?: number | undefined;
  readonly precision?: number | undefined;
  readonly scale?: number | undefined;
}

export interface SchemaTable {
  /** Schema, database, or catalog the table belongs to. */
  readonly container: string;
  readonly name: string;
  readonly kind: 'table' | 'view';
  readonly columns: readonly SchemaColumn[];
}

/** A foreign key declared on a table. */
export interface SchemaForeignKey {
  readonly name: string;
  readonly container: string;
  readonly table: string;
  readonly columns: readonly string[];
  readonly referencedContainer: string;
  readonly referencedTable: string;
  readonly referencedColumns: readonly string[];
}

/** A non-primary index. Primary keys are represented on the column itself. */
export interface SchemaIndex {
  readonly name: string;
  readonly container: string;
  readonly table: string;
  readonly columns: readonly string[];
  readonly isUnique: boolean;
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
  readonly foreignKeys: readonly SchemaForeignKey[];
  readonly indexes: readonly SchemaIndex[];
}

/**
 * Allowed query shapes for read-only database access.
 *
 * A closed union, and deliberately the *only* way to describe a query to an adapter. There is no
 * "raw SQL" member, so a caller cannot ask an adapter to run arbitrary SQL even by mistake, and a
 * model that generated SQL cannot have it executed. See `docs/security.md`.
 */
export type ReadOnlyQueryKind = 'metadata-tables' | 'metadata-columns' | 'metadata-constraints';

/**
 * A request to a database adapter.
 *
 * Contains a connection *profile*, never a connection string: a profile is a name the adapter
 * resolves from its own configuration, so a password cannot travel through this structure, cannot
 * be logged with it, and cannot be returned in a result.
 */
export interface SchemaRequest {
  readonly profile: ConnectionProfile;
  readonly limits: {
    /** Maximum tables to read, guarding against a catalogue with tens of thousands of entries. */
    readonly maxTables: number;
    /** Maximum columns per table, guarding against a pathological table. */
    readonly maxColumnsPerTable: number;
    /** Per-query timeout in milliseconds. */
    readonly queryTimeoutMs: number;
  };
}

/**
 * How to reach a database, without any credential.
 *
 * Field names deliberately match what users already know from their own tooling, while the secret
 * lives only in the environment. `user` is included because a user name is not itself a secret and
 * is needed to pick the right login; `password` deliberately does not exist here.
 */
export interface ConnectionProfile {
  /** Adapter id, e.g. `sql-server`. */
  readonly driver: string;
  readonly server: string;
  readonly database: string;
  readonly user?: string | undefined;
  /**
   * Name of the environment variable holding the password.
   *
   * An indirection rather than the value: a profile can be written to disk, logged, or committed
   * without carrying a secret, and the password is read only at the moment of connection.
   */
  readonly passwordEnv?: string | undefined;
  /** Use integrated authentication instead of a user name and password. */
  readonly integratedSecurity?: boolean | undefined;
  /** Connect over TLS. Defaults to true, and an adapter must not silently disable it. */
  readonly encrypt?: boolean | undefined;
  /** Trust a self-signed server certificate. Off by default. */
  readonly trustServerCertificate?: boolean | undefined;
  readonly port?: number | undefined;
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
  | {
      readonly ok: true;
      readonly snapshot: SchemaSnapshot;
      /** What the capture could not include, e.g. a catalogue that hit a limit. */
      readonly diagnostics: readonly Diagnostic[];
    }
  | { readonly ok: false; readonly reason: string; readonly code: string };
