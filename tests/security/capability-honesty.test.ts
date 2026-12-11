import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  CRYSTAL_FEATURES,
  CRYSTAL_FEATURE_REQUIREMENTS,
  resolveCrystalCapabilities,
  toAdapterCapabilities,
  BRIDGE_OPERATIONS,
  CRYSTAL_RPT_FORMAT,
} from '@openreportops/adapter-crystal-reports';
import { CATALOGUE_VIEWS as MSSQL_VIEWS } from '@openreportops/adapter-sql-server';
import { CATALOGUE_VIEWS as MYSQL_VIEWS } from '@openreportops/adapter-mysql';
import { CATALOGUE_VIEWS as PG_VIEWS } from '@openreportops/adapter-postgresql';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Security regression suite: honesty about capabilities.
 *
 * OpenReportOps promises that generated documentation never overstates what was read.
 * That promise is only as strong as these assertions: a capability flag flipped to `true`
 * without a verifying integration test is a correctness bug, not a harmless overstatement.
 */
describe('security: capability claims stay honest', () => {
  it('claims no Crystal Reports capability at all without a live bridge handshake', () => {
    // Capabilities are derived from the bridge's own handshake, so with no handshake every feature
    // must be unavailable and every adapter flag false. This is the guard that stops documentation
    // from advertising support that only exists in a comment.
    const report = resolveCrystalCapabilities(undefined);
    expect(report.status).toBe('bridge-unavailable');
    expect(report.features.every((feature) => feature.status !== 'available')).toBe(true);

    const flags = toAdapterCapabilities(report);
    expect(Object.values(flags).every((value) => value === false)).toBe(true);
  });

  it('marks every Crystal feature as unverified, because no runtime is tested here', () => {
    for (const feature of CRYSTAL_FEATURES) {
      expect(
        CRYSTAL_FEATURE_REQUIREMENTS[feature].verification,
        `${feature} may only be marked verified once a real SAP runtime has been exercised`,
      ).toBe('unverified');
    }
  });

  it('claims no capability the bridge does not implement', () => {
    // A bridge that offers only a handshake and an inspection must not enable editing or export.
    const report = resolveCrystalCapabilities({
      bridgeVersion: 'test',
      protocolVersion: '1.0',
      runtimeAvailable: true,
      platform: 'win32',
      operations: ['handshake', 'inspect'],
      notes: [],
    });

    const available = report.features
      .filter((feature) => feature.status === 'available')
      .map((feature) => feature.feature);
    expect(available).not.toContain('edit.formula');
    expect(available).not.toContain('export.pdf');
    expect(available).toContain('inspect.metadata');
  });

  it('does not treat a raw .rpt file as a parseable export', () => {
    // The two are different artifacts with different editability, and conflating them would make the
    // in-place edit safeguard meaningless.
    expect(CRYSTAL_RPT_FORMAT).toBe('crystal-reports.rpt');
    expect(CRYSTAL_RPT_FORMAT).not.toContain('export');
  });

  it('declares no raw-binary parsing operation', () => {
    // Every operation is either inspection, editing, verification, or export. A raw parse would have
    // to appear here, and its absence is the guarantee that no such path exists.
    for (const operation of BRIDGE_OPERATIONS) {
      expect(operation).not.toMatch(/raw|binary|parse/i);
    }
  });

  it('documents the Crystal Reports limitations in the adapter README', async () => {
    const readme = await readFile(
      path.join(REPO_ROOT, 'adapters', 'crystal-reports', 'README.md'),
      'utf8',
    );
    expect(readme.toLowerCase()).toContain('does not parse');
    expect(readme.toLowerCase()).toContain('sap sdk');
  });
});

/**
 * Namespaces that exist solely to describe a database.
 *
 * A view may only come from one of these. The previous form of this test required every view to be in
 * `INFORMATION_SCHEMA`, which is too narrow: foreign keys and index uniqueness are not exposed there
 * usefully, so the adapters read `sys` and `pg_catalog` for those. The real invariant is not "one
 * namespace" but "no user data" — a catalogue view describes the schema, and reading it cannot expose
 * a row of business data.
 */
const METADATA_NAMESPACES: readonly string[] = ['information_schema.', 'sys.', 'pg_catalog.'];

function assertMetadataCatalogues(views: readonly string[], adapter: string): void {
  expect(views.length, `${adapter} must declare its catalogue views`).toBeGreaterThan(0);
  for (const view of views) {
    const normalized = view.toLowerCase();
    expect(
      METADATA_NAMESPACES.some((namespace) => normalized.startsWith(namespace)),
      `${adapter} reads "${view}", which is not a metadata catalogue namespace`,
    ).toBe(true);
  }
}

describe('security: database adapters stay read-only', () => {
  it('restricts SQL Server introspection to metadata catalogue namespaces', () => {
    assertMetadataCatalogues(MSSQL_VIEWS, 'sql-server');
  });

  it('restricts PostgreSQL introspection to metadata catalogue namespaces', () => {
    assertMetadataCatalogues(PG_VIEWS, 'postgresql');
  });

  it('restricts MySQL introspection to metadata catalogue namespaces', () => {
    assertMetadataCatalogues(MYSQL_VIEWS, 'mysql');
  });

  it('names no user table or data column in any catalogue list', () => {
    // A catalogue view is a description of the schema. If a real table name appeared here, it would
    // mean an adapter had started reading business data.
    for (const views of [MSSQL_VIEWS, PG_VIEWS, MYSQL_VIEWS]) {
      for (const view of views) {
        expect(view).not.toMatch(/(orders|customers|invoices|employees|users)\b/i);
      }
    }
  });

  it('contains no INSERT, UPDATE, DELETE, DROP, or ALTER in adapter sources', async () => {
    const adapterSources = ['sql-server', 'mysql', 'postgresql'];
    const offenders: string[] = [];
    for (const adapter of adapterSources) {
      const contents = await readFile(
        path.join(REPO_ROOT, 'adapters', adapter, 'src', 'capabilities.ts'),
        'utf8',
      );
      // Guard against a catalogue query list that silently grows a write statement.
      if (/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT)\b/i.test(contents)) {
        offenders.push(adapter);
      }
    }
    expect(offenders).toEqual([]);
  });
});
