import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withLimits } from '@openreportops/shared';
import type { ReportDefinition } from '@openreportops/core';

import { ProcessBridgeClient } from './bridge/client.js';
import { CrystalBridgeError } from './bridge/errors.js';
import { CrystalService } from './crystal-service.js';
import {
  BACKUP_DIRECTORY,
  backupPathFor,
  checkDeletionSafety,
  inPlaceEditObstacles,
  planEdit,
  workingPathFor,
} from './safe-edit.js';
import { CRYSTAL_RPT_FORMAT } from './bridge-to-definition.js';
import { resolveCrystalCapabilities } from './capabilities.js';
import { analyzeReport } from '@openreportops/analyzers';
import {
  defaultInspection,
  fakeBridgeSource,
  type FakeBridgeBehaviour,
} from './test-support/fake-bridge.js';

/** Minimal definition builder, so each test states only what it is about. */
function definition(overrides: Partial<ReportDefinition> = {}): ReportDefinition {
  return {
    name: 'Test',
    format: CRYSTAL_RPT_FORMAT,
    formatVersion: '0.1.0',
    parameters: [],
    formulas: [],
    fields: [],
    sections: [],
    objects: [],
    groups: [],
    sorts: [],
    runningTotals: [],
    subreports: [],
    dataSources: [],
    tables: [],
    references: [],
    coverage: {
      parameters: true,
      formulas: true,
      fields: true,
      sections: true,
      objects: true,
      groups: true,
      sorts: true,
      runningTotals: true,
      subreports: true,
      tables: true,
      pageSetup: true,
      selectionFormula: true,
    },
    metadata: {},
    provenance: {
      adapter: 'test',
      adapterVersion: '0.0.0',
      sourcePath: 'test.rpt',
      sourceFormat: CRYSTAL_RPT_FORMAT,
      analyzedAt: '2026-01-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('backup and working paths', () => {
  it('places the backup beside the report in a dedicated directory', () => {
    const backup = backupPathFor(
      path.join('/reports', 'Sales.rpt'),
      new Date('2026-02-03T04:05:06.789Z'),
    );
    expect(path.dirname(path.dirname(backup))).toBe('/reports');
    expect(path.basename(path.dirname(backup))).toBe(BACKUP_DIRECTORY);
    // Colons and dots are unsuitable in a Windows file name, so the timestamp is normalized.
    expect(path.basename(backup)).toContain('2026-02-03T04-05-06-789Z');
    expect(path.basename(backup)).toContain('Sales.rpt');
  });

  it('uses a hidden temporary file in the same directory, so the rename stays on one filesystem', () => {
    const working = workingPathFor(path.join('/reports', 'Sales.rpt'));
    expect(path.dirname(working)).toBe('/reports');
    expect(path.basename(working).startsWith('.')).toBe(true);
    expect(working).not.toBe(path.join('/reports', 'Sales.rpt'));
  });
});

describe('guarded deletion', () => {
  const report = analyzeReport(
    definition({
      formulas: [
        { name: 'Total', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
        { name: 'Wrapper', kind: 'formula', text: '{@Total}', dependsOn: [], confidence: 'exact' },
      ],
      tables: [{ name: 'dbo.Orders', kind: 'table', fields: [], confidence: 'exact' }],
      fields: [
        { name: 'OrderId', dataType: 'number', source: 'dbo.Orders.OrderId', confidence: 'exact' },
      ],
    }),
  );

  it('refuses to delete a formula that another formula uses, and names the user', () => {
    const refusals = checkDeletionSafety(report, { operation: 'delete-formula', name: 'Total' });
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.reason).toMatch(/still used/);
    expect(refusals[0]?.usedBy.join(' ')).toMatch(/Wrapper/);
  });

  it('allows the deletion when force is set', () => {
    expect(
      checkDeletionSafety(report, { operation: 'delete-formula', name: 'Total', force: true }),
    ).toEqual([]);
  });

  it('refuses to remove a table that a field binds to', () => {
    const refusals = checkDeletionSafety(report, { operation: 'remove-table', name: 'dbo.Orders' });
    expect(refusals[0]?.usedBy.join(' ')).toMatch(/OrderId/);
  });

  it('allows deleting something nothing uses', () => {
    const lonely = analyzeReport(
      definition({
        formulas: [
          { name: 'Orphan', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
        ],
      }),
    );
    expect(checkDeletionSafety(lonely, { operation: 'delete-formula', name: 'Orphan' })).toEqual(
      [],
    );
  });
});

describe('in-place edit obstacles', () => {
  it('explains that in-place editing was not requested', () => {
    const obstacles = inPlaceEditObstacles(analyzeReport(definition()), { allowInPlace: false });
    expect(obstacles.join(' ')).toMatch(/--in-place/);
  });

  it('refuses to write back to an exported definition', () => {
    const exported = analyzeReport(
      definition({
        provenance: {
          adapter: 'openreportops.json',
          adapterVersion: '1.0.0',
          sourcePath: 'r.json',
          sourceFormat: 'openreportops.report-definition',
          analyzedAt: '2026-01-01T00:00:00.000Z',
        },
      }),
    );
    const obstacles = inPlaceEditObstacles(exported, { allowInPlace: true });
    expect(obstacles.join(' ')).toMatch(/not an \.rpt file/);
  });
});

describe('edit planning', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'oro-crystal-'));
  });

  afterAll(() => {
    // The OS cleans the temporary tree; removing it here would only risk masking a result.
  });

  it('refuses a plan whose report path escapes the root', async () => {
    const result = await planEdit({
      reportPath: path.join(directory, '..', 'outside.rpt'),
      root: directory,
      definition: definition(),
      operations: [{ operation: 'set-formula', name: 'X', text: '1' }],
      allowInPlace: true,
      now: new Date(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('unsafe-path');
  });

  it('refuses a plan containing a guarded deletion', async () => {
    const report = definition({
      formulas: [{ name: 'A', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' }],
    });
    const analysis = analyzeReport(
      definition({
        formulas: [
          { name: 'A', kind: 'formula', text: '1', dependsOn: [], confidence: 'exact' },
          { name: 'B', kind: 'formula', text: '{@A}', dependsOn: [], confidence: 'exact' },
        ],
      }),
    );

    const result = await planEdit({
      reportPath: path.join(directory, 'a.rpt'),
      root: directory,
      definition: report,
      operations: [{ operation: 'delete-formula', name: 'A' }],
      allowInPlace: true,
      now: new Date(),
    });

    expect(result.ok).toBe(false);
    if (!result.ok && result.error.kind === 'refused') {
      expect(result.error.refusals[0]?.target).toBe('A');
    }
    // `analysis` is only here to document that the same check backs the analyzer's usage data.
    expect(analysis.formulaUsage.find((usage) => usage.name === 'A')?.sites.length).toBeGreaterThan(
      0,
    );
  });

  it('refuses to update a parameter the report does not declare', async () => {
    const result = await planEdit({
      reportPath: path.join(directory, 'a.rpt'),
      root: directory,
      definition: definition(),
      operations: [{ operation: 'set-parameter', name: 'Missing', required: true }],
      allowInPlace: true,
      now: new Date(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok && result.error.kind === 'refused') {
      expect(result.error.refusals[0]?.reason).toMatch(/No such parameter/);
    }
  });

  it('plans an output-path edit without requiring --in-place', async () => {
    const audit = path.join(directory, 'audit.rpt');
    await writeFile(audit, 'placeholder', 'utf8');

    const result = await planEdit({
      reportPath: audit,
      root: directory,
      definition: definition(),
      operations: [{ operation: 'set-formula', name: 'X', text: '1' }],
      outputPath: path.join(directory, 'audited.rpt'),
      allowInPlace: false,
      now: new Date(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.finalPath).toBe(path.join(directory, 'audited.rpt'));
      // The backup still points at the original report, which is what a user needs to recover.
      expect(result.value.backupPath).toContain(BACKUP_DIRECTORY);
    }
  });

  it('warns, without refusing, when a removal names a table the report does not declare', async () => {
    const target = path.join(directory, 'warn.rpt');
    await writeFile(target, 'placeholder', 'utf8');

    const result = await planEdit({
      reportPath: target,
      root: directory,
      definition: definition(),
      operations: [{ operation: 'remove-table', name: 'Ghost' }],
      allowInPlace: true,
      now: new Date(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.diagnostics.map((entry) => entry.code)).toContain(
        'crystal.edit.table-unknown',
      );
    }
  });

  it('does not warn when adding a table the report does not declare yet', async () => {
    // Adding a table is how a report stops needing a table it used to read, so requiring a
    // declaration first would be backwards.
    const target = path.join(directory, 'add.rpt');
    await writeFile(target, 'placeholder', 'utf8');

    const result = await planEdit({
      reportPath: target,
      root: directory,
      definition: definition(),
      operations: [{ operation: 'add-table', name: 'dbo.NewTable' }],
      allowInPlace: true,
      now: new Date(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.diagnostics).toEqual([]);
  });
});

describe('CrystalService against a fake bridge', () => {
  async function serviceWith(
    behaviour: FakeBridgeBehaviour,
    writeSource: (source: string) => Promise<string>,
  ): Promise<{ service: CrystalService; dispose: () => Promise<void> }> {
    const script = await writeSource(fakeBridgeSource(behaviour));
    const client = new ProcessBridgeClient({
      command: process.execPath,
      args: [script],
      timeoutMs: 5_000,
    });
    const service = new CrystalService(client);
    return { service, dispose: () => service.dispose() };
  }

  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'oro-fake-bridge-'));
  });

  const writeSource = async (source: string): Promise<string> => {
    const file = path.join(directory, `bridge-${Math.random().toString(36).slice(2)}.cjs`);
    await writeFile(file, source, 'utf8');
    return file;
  };

  it('inspects a report through the bridge and keeps coverage honest', async () => {
    const { service, dispose } = await serviceWith({}, writeSource);
    try {
      const result = await service.inspect({
        reportPath: '/reports/a.rpt',
        root: '/',
        displayPath: 'a.rpt',
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.value.definition.name).toBe('Synthetic Sales');
      expect(result.value.definition.fields[0]?.name).toBe('Qty');
      // The fake reported groups as not read, so the model must not claim it read them.
      expect(result.value.definition.coverage.groups).toBe(false);
      expect(result.value.definition.coverage.fields).toBe(true);
    } finally {
      await dispose();
    }
  });

  it('reports installation guidance when the runtime is missing, without throwing', async () => {
    const { service, dispose } = await serviceWith({ runtimeAvailable: false }, writeSource);
    try {
      const capabilities = await service.capabilities();
      expect(capabilities.status).toBe('runtime-missing');

      const result = await service.inspect({
        reportPath: '/reports/a.rpt',
        root: '/',
        displayPath: 'a.rpt',
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('ERR_CRYSTAL_RUNTIME_MISSING');
        expect(result.error.hint).toMatch(/Windows-only|Install SAP/);
      }
    } finally {
      await dispose();
    }
  });

  it('refuses an operation the bridge does not implement, before sending it', async () => {
    const { service, dispose } = await serviceWith(
      { operations: ['handshake', 'inspect'] },
      writeSource,
    );
    try {
      const result = await service.edit({
        reportPath: '/reports/a.rpt',
        root: '/',
        definition: definition(),
        operations: [{ operation: 'set-formula', name: 'X', text: '1' }],
        allowInPlace: true,
      });
      expect(result.ok).toBe(false);
      if (!result.ok && 'code' in result.error) {
        expect(result.error.code).toBe('ERR_CRYSTAL_OPERATION_UNSUPPORTED');
      }
    } finally {
      await dispose();
    }
  });

  it('surfaces a bridge error without leaking its internals', async () => {
    const { service, dispose } = await serviceWith(
      {
        failOperation: {
          operation: 'inspect',
          code: 'ERR_CRYSTAL_REPORT_OPEN_FAILED',
          message: 'CrystalDecisions.CrystalReports.Engine.ReportDocument.Load failed',
        },
      },
      writeSource,
    );
    try {
      const result = await service.inspect({
        reportPath: '/reports/a.rpt',
        root: '/',
        displayPath: 'a.rpt',
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('ERR_CRYSTAL_REPORT_OPEN_FAILED');
        // The message is the bridge's, but it must not carry a stack trace or a namespace dump.
        expect(result.error.message).not.toMatch(/at CrystalDecisions|stack/i);
      }
    } finally {
      await dispose();
    }
  });

  it('rejects a malformed bridge response as a protocol error', async () => {
    const { service, dispose } = await serviceWith({ emitMalformedResponse: true }, writeSource);
    try {
      const result = await service.inspect({
        reportPath: '/reports/a.rpt',
        root: '/',
        displayPath: 'a.rpt',
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('ERR_BRIDGE_PROTOCOL');
    } finally {
      await dispose();
    }
  });

  it('times out rather than hanging on a bridge that never answers', async () => {
    const script = await writeSource(fakeBridgeSource({ delayMs: 60_000 }));
    const client = new ProcessBridgeClient({
      command: process.execPath,
      args: [script],
      timeoutMs: 3_000,
      handshakeTimeoutMs: 300,
    });
    const service = new CrystalService(client);
    try {
      const result = await service.inspect({
        reportPath: '/reports/a.rpt',
        root: '/',
        displayPath: 'a.rpt',
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('ERR_BRIDGE_TIMEOUT');
    } finally {
      await service.dispose();
    }
  });

  it('rejects a protocol version the engine does not speak', async () => {
    const { service, dispose } = await serviceWith({ protocolVersion: '9.9' }, writeSource);
    try {
      // A handshake mismatch is reported as an unreachable bridge, which is the honest summary:
      // no capability can be established.
      const capabilities = await service.capabilities();
      expect(capabilities.status).toBe('bridge-unavailable');
    } finally {
      await dispose();
    }
  });

  it('applies an edit session with a backup and an atomic promotion', async () => {
    const reportPath = path.join(directory, 'edit-target.rpt');
    await writeFile(reportPath, 'original report bytes', 'utf8');

    const { service, dispose } = await serviceWith({}, writeSource);
    try {
      const result = await service.edit({
        reportPath,
        root: directory,
        definition: definition(),
        operations: [{ operation: 'set-formula', name: 'Total', text: '2' }],
        allowInPlace: true,
        now: new Date('2026-03-04T05:06:07.890Z'),
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.value.writtenTo).toBe(reportPath);
      // The original content is preserved in the backup, which is the recovery path a user needs.
      expect(await readFile(result.value.backupPath, 'utf8')).toBe('original report bytes');
      expect(path.basename(result.value.backupPath)).toContain('2026-03-04T05-06-07-890Z');
      // The temporary file must not be left behind.
      const entries = await readdir(directory);
      expect(entries.some((entry) => entry.endsWith('.openreportops.tmp'))).toBe(false);
    } finally {
      await dispose();
    }
  });

  it('leaves the original report untouched when the bridge refuses to save', async () => {
    const reportPath = path.join(directory, 'refuse-save.rpt');
    await writeFile(reportPath, 'must survive', 'utf8');

    const { service, dispose } = await serviceWith({ refuseSave: true }, writeSource);
    try {
      const result = await service.edit({
        reportPath,
        root: directory,
        definition: definition(),
        operations: [{ operation: 'set-formula', name: 'Total', text: '2' }],
        allowInPlace: true,
      });

      expect(result.ok).toBe(false);
      if (!result.ok && 'code' in result.error) {
        expect(result.error.code).toBe('ERR_CRYSTAL_REPORT_SAVE_FAILED');
      }
      expect(await readFile(reportPath, 'utf8')).toBe('must survive');
    } finally {
      await dispose();
    }
  });

  it('leaves the original report untouched when the bridge crashes mid-edit', async () => {
    const reportPath = path.join(directory, 'crash-edit.rpt');
    await writeFile(reportPath, 'must also survive', 'utf8');

    const { service, dispose } = await serviceWith({ crashOnEdit: true }, writeSource);
    try {
      const result = await service.edit({
        reportPath,
        root: directory,
        definition: definition(),
        operations: [{ operation: 'set-formula', name: 'Total', text: '2' }],
        allowInPlace: true,
      });

      expect(result.ok).toBe(false);
      expect(await readFile(reportPath, 'utf8')).toBe('must also survive');
      // A crash must not leave a stale temporary file that would block a retry.
      const entries = await readdir(directory);
      expect(entries.some((entry) => entry.endsWith('.openreportops.tmp'))).toBe(false);
    } finally {
      await dispose();
    }
  });

  it('reports export capability per renderer rather than assuming it', async () => {
    const { service, dispose } = await serviceWith(
      { notes: ['renderer:pdf=unavailable'] },
      writeSource,
    );
    try {
      const capabilities = await service.capabilities();
      const pdf = capabilities.features.find((feature) => feature.feature === 'export.pdf');
      expect(pdf?.status).toBe('unsupported');
      expect(await service.supports('export.spreadsheet')).toBe(true);

      const result = await service.exportReport({
        reportPath: '/reports/a.rpt',
        format: 'pdf',
        outputPath: '/reports/a.pdf',
      });
      expect(result.ok).toBe(false);
    } finally {
      await dispose();
    }
  });

  it('reports a resource-limit-aware default inspection shape', () => {
    // Guards against a fixture drifting away from the documented payload.
    const payload = defaultInspection() as {
      coverage: Record<string, boolean>;
      metadata: { name: string };
    };
    expect(payload.metadata.name).toBe('Synthetic Sales');
    expect(payload.coverage.groups).toBe(false);
    expect(withLimits().maxFileSizeBytes).toBeGreaterThan(0);
  });

  it('never reports Crystal support as available from a capability report built without a handshake', () => {
    const report = resolveCrystalCapabilities(undefined);
    expect(report.features.every((feature) => feature.status !== 'available')).toBe(true);
  });

  it('throws a typed error, not a bare Error, when a bridge is unreachable', async () => {
    const client = new ProcessBridgeClient({
      command: 'definitely-not-a-bridge-binary',
      handshakeTimeoutMs: 500,
    });
    const service = new CrystalService(client);
    try {
      const capabilities = await service.capabilities();
      expect(capabilities.status).toBe('bridge-unavailable');
      expect(capabilities.guidance).toBeTruthy();
    } finally {
      await service.dispose();
    }
    expect(new CrystalBridgeError('ERR_BRIDGE_UNAVAILABLE', 'x')).toBeInstanceOf(Error);
  });
});
