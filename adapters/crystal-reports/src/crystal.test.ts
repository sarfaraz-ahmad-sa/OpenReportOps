import { describe, expect, it } from 'vitest';

import { CrystalBridgeError, crystalRuntimeGuidance } from './bridge/errors.js';
import {
  BRIDGE_OPERATIONS,
  BRIDGE_PROTOCOL_VERSION,
  createRequest,
  decodeRequest,
  decodeResponse,
  encodeMessage,
  isSuccess,
  type BridgeHandshake,
} from './bridge/protocol.js';
import { ProcessBridgeClient } from './bridge/client.js';
import {
  CRYSTAL_FEATURES,
  CRYSTAL_FEATURE_REQUIREMENTS,
  resolveCrystalCapabilities,
  toAdapterCapabilities,
  hasUsableCrystalSupport,
} from './capabilities.js';
import {
  editOperationSchema,
  editSessionSchema,
  paramsSchemaFor,
  unvalidatedOperations,
  validatedOperations,
} from './operations/schemas.js';
import { bridgeInspectionSchema, bridgeVerificationSchema } from './operations/results.js';
import { toDefinition } from './bridge-to-definition.js';

const handshake = (overrides: Partial<BridgeHandshake> = {}): BridgeHandshake => ({
  bridgeVersion: '0.1.0',
  protocolVersion: BRIDGE_PROTOCOL_VERSION,
  runtimeAvailable: true,
  platform: 'win32',
  operations: [...BRIDGE_OPERATIONS],
  notes: [],
  ...overrides,
});

describe('protocol framing', () => {
  it('round-trips a request envelope', () => {
    const encoded = encodeMessage(createRequest(7, 'inspect', { reportPath: 'a.rpt' }));
    expect(encoded.endsWith('\n')).toBe(true);
    expect(encoded.split('\n')).toHaveLength(2);

    const decoded = decodeRequest(encoded);
    expect(decoded).toEqual({
      protocol: '1.0',
      id: 7,
      operation: 'inspect',
      params: { reportPath: 'a.rpt' },
    });
  });

  it('keeps framing intact when a payload contains newlines', () => {
    // A formula with a line break in it must not be able to break the line-delimited stream.
    const encoded = encodeMessage(createRequest(1, 'edit-session', { text: 'line one\nline two' }));
    expect(encoded.match(/\n/g)).toHaveLength(1);
    expect(decodeRequest(encoded)?.params).toEqual({ text: 'line one\nline two' });
  });

  it('decodes a response line and a request line separately', () => {
    const response = encodeMessage({ id: 3, ok: false, error: { code: 'E', message: 'm' } });
    expect(decodeResponse(response)).toEqual({
      id: 3,
      ok: false,
      error: { code: 'E', message: 'm' },
    });
    // A response is not a request, and vice versa.
    expect(decodeRequest(response)).toBeUndefined();

    const request = encodeMessage(createRequest(4, 'inspect', {}));
    expect(decodeRequest(request)).toMatchObject({ id: 4, operation: 'inspect' });
    expect(decodeResponse(request)).toBeUndefined();
  });

  it('rejects output that is not a response envelope', () => {
    expect(decodeResponse('')).toBeUndefined();
    expect(decodeResponse('   ')).toBeUndefined();
    expect(decodeResponse('not json')).toBeUndefined();
    expect(decodeResponse('[]')).toBeUndefined();
    expect(decodeResponse('{"id":"seven","ok":true}')).toBeUndefined();
    expect(decodeResponse('{"ok":true}')).toBeUndefined();
  });

  it('narrows success responses', () => {
    expect(isSuccess({ id: 1, ok: true, result: 'x' })).toBe(true);
    expect(isSuccess({ id: 1, ok: false, error: { code: 'E', message: 'm' } })).toBe(false);
  });
});

describe('capability resolution', () => {
  it('marks every feature bridge-unavailable when there is no handshake', () => {
    const report = resolveCrystalCapabilities(undefined, 'install it');
    expect(report.status).toBe('bridge-unavailable');
    expect(report.features.every((feature) => feature.status === 'bridge-unavailable')).toBe(true);
    expect(hasUsableCrystalSupport(report)).toBe(false);
    expect(report.guidance).toBe('install it');
  });

  it('marks every feature runtime-missing when the runtime is absent', () => {
    const report = resolveCrystalCapabilities(
      handshake({ runtimeAvailable: false, operations: [] }),
    );
    expect(report.status).toBe('runtime-missing');
    expect(report.features.every((feature) => feature.status === 'runtime-missing')).toBe(true);
  });

  it('marks a feature unsupported when the bridge omits an operation it needs', () => {
    const report = resolveCrystalCapabilities(handshake({ operations: ['handshake', 'inspect'] }));
    const status = (feature: string): string | undefined =>
      report.features.find((entry) => entry.feature === feature)?.status;

    expect(status('inspect.metadata')).toBe('available');
    // Editing needs `edit-session`, which this bridge does not report.
    expect(status('edit.formula')).toBe('unsupported');
    expect(status('export.pdf')).toBe('unsupported');
  });

  it('marks an export feature unsupported when its renderer is unavailable', () => {
    // A bridge that implements `export` but cannot render PDF must not claim it can.
    const report = resolveCrystalCapabilities(handshake({ notes: ['renderer:pdf=unavailable'] }));
    const pdf = report.features.find((entry) => entry.feature === 'export.pdf');
    expect(pdf?.status).toBe('unsupported');

    // A renderer with no note is treated as available; the note is the denial, not the grant.
    expect(report.features.find((entry) => entry.feature === 'export.spreadsheet')?.status).toBe(
      'available',
    );
  });

  it('reports every feature as unverified, because no runtime has been tested here', () => {
    for (const feature of CRYSTAL_FEATURES) {
      expect(CRYSTAL_FEATURE_REQUIREMENTS[feature].verification).toBe('unverified');
    }
  });

  it('gives non-Windows guidance that does not pretend Crystal runs locally', () => {
    expect(crystalRuntimeGuidance('darwin')).toMatch(/Windows-only/);
    expect(crystalRuntimeGuidance('linux')).toMatch(/run the bridge on a Windows machine/i);
    expect(crystalRuntimeGuidance('win32')).toMatch(/Install SAP Crystal Reports runtime/);
  });

  it('keeps adapter capability flags false unless the operation is genuinely available', () => {
    const withoutRuntime = toAdapterCapabilities(resolveCrystalCapabilities(undefined));
    expect(Object.values(withoutRuntime).every((value) => value === false)).toBe(true);

    const withEverything = toAdapterCapabilities(resolveCrystalCapabilities(handshake()));
    expect(withEverything.formulas).toBe(true);
    expect(withEverything.subreports).toBe(true);
  });
});

describe('request schemas', () => {
  it('validates an edit batch as a discriminated union', () => {
    const ok = editSessionSchema.safeParse({
      reportPath: 'a.rpt',
      writeToPath: '.a.rpt.tmp',
      operations: [
        { operation: 'set-formula', name: 'Total', text: '{@A} + {@B}' },
        { operation: 'add-group', field: 'Region' },
      ],
    });
    expect(ok.success).toBe(true);
  });

  it('rejects an unknown edit operation before anything reaches the bridge', () => {
    const bad = editSessionSchema.safeParse({
      reportPath: 'a.rpt',
      writeToPath: 'b.rpt',
      operations: [{ operation: 'drop-everything' }],
    });
    expect(bad.success).toBe(false);
  });

  it('rejects an empty operation list and an empty property bag', () => {
    expect(
      editSessionSchema.safeParse({ reportPath: 'a', writeToPath: 'b', operations: [] }).success,
    ).toBe(false);
    expect(
      editOperationSchema.safeParse({
        operation: 'set-object-properties',
        object: 'X',
        properties: {},
      }).success,
    ).toBe(false);
  });

  it('bounds an expression so it cannot be used to write an enormous file', () => {
    const huge = editOperationSchema.safeParse({
      operation: 'set-formula',
      name: 'Big',
      text: 'x'.repeat(100_001),
    });
    expect(huge.success).toBe(false);
  });

  it('only marks operations with a schema as requestable', () => {
    expect(validatedOperations()).toEqual(
      expect.arrayContaining([
        'handshake',
        'inspect',
        'get-formulas',
        'get-parameters',
        'get-tables',
        'verify-database',
        'export',
        'edit-session',
      ]),
    );
    // Individual edit verbs travel inside `edit-session`, so they must not be requestable alone.
    expect(unvalidatedOperations()).toEqual(
      expect.arrayContaining(['set-formula', 'delete-formula']),
    );
    expect(paramsSchemaFor('delete-formula')).toBeUndefined();
  });
});

describe('response schemas', () => {
  it('accepts a minimal inspection payload and fills defaults', () => {
    const parsed = bridgeInspectionSchema.parse({ metadata: { name: 'Sales' } });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.fields).toBeUndefined();
  });

  it('tolerates a newer bridge adding fields', () => {
    const parsed = bridgeInspectionSchema.parse({
      metadata: { name: 'Sales', somethingNew: true },
      futureArea: { anything: 1 },
    });
    expect(parsed.metadata.name).toBe('Sales');
  });

  it('requires a verification result to state whether the connection worked', () => {
    expect(bridgeVerificationSchema.safeParse({}).success).toBe(false);
    expect(bridgeVerificationSchema.parse({ connectionOk: false }).connectionOk).toBe(false);
  });
});

describe('bridge payload to model', () => {
  it('treats an omitted area as not read rather than empty', () => {
    const parsed = bridgeInspectionSchema.parse({
      metadata: { name: 'Sales' },
      coverage: { fields: true, formulas: true, groups: false },
      fields: [{ name: 'OrderId' }],
      formulas: [{ name: 'Total', text: '1' }],
    });

    const definition = toDefinition(parsed, { displayPath: 'sales.rpt', adapterVersion: '0.1.0' });

    expect(definition.coverage.fields).toBe(true);
    expect(definition.coverage.formulas).toBe(true);
    // The bridge said it did not read groups, so coverage must not claim otherwise.
    expect(definition.coverage.groups).toBe(false);
    expect(definition.coverage.sections).toBe(false);
    // A group list that was never read must not be presented as "no groups".
    expect(definition.groups).toEqual([]);
  });

  it('normalizes data types, section kinds, and page setup units', () => {
    const parsed = bridgeInspectionSchema.parse({
      metadata: { name: 'Sales' },
      fields: [{ name: 'Amount', dataType: 'decimal' }],
      sections: [{ name: 'Detail', kind: 'detail' }],
      pageSetup: {
        unit: 'twips',
        orientation: 'landscape',
        margins: { top: 1, right: 2, bottom: 3, left: 4 },
      },
    });

    const definition = toDefinition(parsed, { displayPath: 'sales.rpt', adapterVersion: '0.1.0' });
    expect(definition.fields[0]?.dataType).toBe('number');
    expect(definition.sections[0]?.kind).toBe('detail');
    expect(definition.pageSetup?.orientation).toBe('landscape');
    expect(definition.pageSetup?.margins).toEqual({ top: 1, right: 2, bottom: 3, left: 4 });
  });

  it('derives column-level references from field sources and formula text', () => {
    const parsed = bridgeInspectionSchema.parse({
      metadata: { name: 'Sales' },
      fields: [{ name: 'Qty', source: 'dbo.OrderLines.Quantity', table: 'dbo.OrderLines' }],
      formulas: [{ name: 'Total', text: '{dbo.OrderLines.UnitPrice} * {dbo.OrderLines.Quantity}' }],
    });

    const definition = toDefinition(parsed, { displayPath: 'sales.rpt', adapterVersion: '0.1.0' });
    const column = definition.references.find(
      (reference) => reference.table === 'dbo.OrderLines' && reference.column === 'UnitPrice',
    );
    expect(column).toBeDefined();
    expect(column?.origin).toBe('Total');
    expect(column?.confidence).toBe('derived');
  });

  it('keeps a command object SQL text but never a connection string', () => {
    const parsed = bridgeInspectionSchema.parse({
      metadata: { name: 'Sales' },
      tables: [{ name: 'Command1', kind: 'command', commandText: 'SELECT 1', database: 'Retail' }],
    });

    const definition = toDefinition(parsed, { displayPath: 'sales.rpt', adapterVersion: '0.1.0' });
    expect(definition.tables[0]?.commandText).toBe('SELECT 1');
    // `database` here is a schema/binding name, and the serialized model must carry no credential.
    expect(JSON.stringify(definition)).not.toMatch(/password|connectionstring/i);
  });
});

describe('bridge client against a real child process', () => {
  it('reports bridge-unavailable when the executable does not exist', async () => {
    const client = new ProcessBridgeClient({
      command: 'openreportops-crystal-bridge-definitely-missing',
      timeoutMs: 500,
      handshakeTimeoutMs: 1_000,
    });

    await expect(client.handshake()).rejects.toBeInstanceOf(CrystalBridgeError);
    await expect(client.handshake()).rejects.toMatchObject({ code: 'ERR_BRIDGE_UNAVAILABLE' });
    await expect(client.supports('inspect')).resolves.toBe(false);
    await client.dispose();
  });

  it('fails a request to a stopped bridge rather than hanging', async () => {
    const client = new ProcessBridgeClient({
      command: 'openreportops-crystal-bridge-definitely-missing',
    });
    await client.dispose();
    await expect(client.call('inspect', {})).rejects.toMatchObject({
      code: 'ERR_BRIDGE_UNAVAILABLE',
    });
  });
});
