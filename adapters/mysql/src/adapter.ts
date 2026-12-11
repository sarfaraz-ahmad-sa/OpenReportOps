import type {
  DatabaseAdapter,
  ReadOnlyQueryKind,
  SchemaCaptureResult,
  SchemaRequest,
} from '@openreportops/core';

import { CATALOGUE_VIEWS, SUPPORTED_QUERY_KINDS } from './capabilities.js';
import {
  CAPTURE_LIMITS,
  captureMysqlSchema,
  defaultDriverFactory,
  type MysqlDriverFactory,
} from './capture.js';

/**
 * Read-only MySQL and MariaDB introspection.
 *
 * A thin, honest wrapper: it declares the query shapes it supports, applies bounded defaults, and
 * delegates to the capture pipeline. Nothing here can issue a statement other than the fixed catalogue
 * queries in `capture.ts`.
 */
export class MysqlAdapter implements DatabaseAdapter {
  public readonly id = 'mysql';
  public readonly displayName = 'MySQL / MariaDB';
  public readonly version = '0.1.0';
  public readonly supports: readonly ReadOnlyQueryKind[] = SUPPORTED_QUERY_KINDS;

  readonly #factory: MysqlDriverFactory;

  public constructor(factory?: MysqlDriverFactory) {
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

    return captureMysqlSchema(
      { ...request, limits: { ...CAPTURE_LIMITS, ...request.limits } },
      this.#factory,
    );
  }
}
