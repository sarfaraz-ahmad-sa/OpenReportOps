import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  CRYSTAL_REPORTS_CAPABILITIES,
  CRYSTAL_REPORTS_SUPPORTED_INPUTS,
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
  it('claims no verified Crystal Reports capability yet', () => {
    const claimed = Object.entries(CRYSTAL_REPORTS_CAPABILITIES).filter(([, value]) => value);
    expect(
      claimed.map(([name]) => name),
      'Crystal Reports capability flags may only be raised with a verifying integration test',
    ).toEqual([]);
  });

  it('does not accept raw .rpt binaries', () => {
    expect(CRYSTAL_REPORTS_SUPPORTED_INPUTS).not.toContain('raw-rpt-binary');
    expect(CRYSTAL_REPORTS_SUPPORTED_INPUTS).toContain('report-definition-export');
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

describe('security: database adapters stay read-only', () => {
  it('restricts SQL Server introspection to metadata catalogue views', () => {
    for (const view of MSSQL_VIEWS) {
      expect(view.toUpperCase().startsWith('INFORMATION_SCHEMA')).toBe(true);
    }
  });

  it('restricts PostgreSQL introspection to metadata catalogue views', () => {
    for (const view of PG_VIEWS) {
      expect(view.startsWith('information_schema')).toBe(true);
    }
  });

  it('restricts MySQL introspection to metadata catalogue views', () => {
    for (const view of MYSQL_VIEWS) {
      expect(view.toUpperCase().startsWith('INFORMATION_SCHEMA')).toBe(true);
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
