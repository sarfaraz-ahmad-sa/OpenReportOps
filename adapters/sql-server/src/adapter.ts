import type {
  DatabaseAdapter,
  ReadOnlyQueryKind,
  SchemaCaptureResult,
  SchemaRequest,
} from '@openreportops/core';

import { SUPPORTED_QUERY_KINDS, CATALOGUE_VIEWS } from './capabilities.js';
import {
  CAPTURE_LIMITS,
  captureSqlServerSchema,
  defaultDriverFactory,
  type SqlServerDriverFactory,
} from './capture.js';

/**
 * Read-only Microsoft SQL Server introspection.
 *
 * The adapter is a thin, honest wrapper: it declares the query shapes it supports, applies bounded
 * defaults, and delegates to the capture pipeline. Nothing here can issue a statement other than the
 * fixed catalogue queries in `capture.ts`.
 */
export class SqlServerAdapter implements DatabaseAdapter {
  public readonly id = 'sql-server';
  public readonly displayName = 'Microsoft SQL Server';
  public readonly version = '0.1.0';
  public readonly supports: readonly ReadOnlyQueryKind[] = SUPPORTED_QUERY_KINDS;

  readonly #factory: SqlServerDriverFactory;

  public constructor(factory?: SqlServerDriverFactory) {
    // The factory is injectable so the adapter's own logic can be tested without a server, and so a
    // caller can supply a driver with different timeout or logging behaviour.
    this.#factory = factory ?? defaultDriverFactory;
  }

  /** Catalogue views this adapter reads, for documentation and for review. */
  public static readonly catalogueViews = CATALOGUE_VIEWS;

  public async captureSchema(request: SchemaRequest): Promise<SchemaCaptureResult> {
    if (request.profile.driver !== this.id) {
      return {
        ok: false,
        code: 'ERR_DATABASE_PROFILE',
        reason: `This adapter handles "${this.id}" profiles, but the profile declares "${request.profile.driver}".`,
      };
    }

    return captureSqlServerSchema(
      { ...request, limits: { ...CAPTURE_LIMITS, ...request.limits } },
      this.#factory,
    );
  }
}

/** Default limits this adapter applies when a caller supplies none. */
export const DEFAULT_LIMITS = {
  maxTables: CAPTURE_LIMITS.maxTables,
  maxColumnsPerTable: CAPTURE_LIMITS.maxColumnsPerTable,
  queryTimeoutMs: CAPTURE_LIMITS.queryTimeoutMs,
} as const;
