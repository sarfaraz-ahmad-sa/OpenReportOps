import {
  BRIDGE_OPERATIONS,
  BRIDGE_PROTOCOL_VERSION,
  type BridgeOperation,
} from '../bridge/protocol.js';

/**
 * A scriptable fake bridge, emitted as a Node script.
 *
 * It reads request lines and writes response lines with no dependency on a Crystal runtime. That is
 * what makes the engine's half of the contract testable: request shaping, response validation, error
 * mapping, capability gating, and the one-load-one-save edit flow are all exercised against something
 * that behaves like the real bridge without being it.
 *
 * The scenarios it can produce are the ones a real bridge genuinely produces: a missing runtime, an
 * unimplemented operation, a malformed response, a refused save, a crash mid-edit, and garbage on the
 * stream.
 */
export interface FakeBridgeBehaviour {
  /** Operations the fake implements. Anything else is refused. */
  readonly operations?: readonly BridgeOperation[];
  /** Report `runtimeAvailable: false`, as a machine without Crystal would. */
  readonly runtimeAvailable?: boolean;
  /** Notes added to the handshake, e.g. `renderer:pdf=unavailable`. */
  readonly notes?: readonly string[];
  /** Result returned for `inspect` and the `get-*` operations. */
  readonly inspectResult?: unknown;
  /** Result returned for `edit-session`. */
  readonly editResult?: unknown;
  /** When set, this operation responds with an error instead of a result. */
  readonly failOperation?: {
    readonly operation: BridgeOperation;
    readonly code: string;
    readonly message: string;
  };
  /** Report `saved: false`, as a runtime that refused to write would. */
  readonly refuseSave?: boolean;
  /** Report success but write no file, as some Crystal runtime builds do. */
  readonly saveWithoutWriting?: boolean;
  /** Exit the process during `edit-session`, simulating a crash mid-edit. */
  readonly crashOnEdit?: boolean;
  /** Write a line that is valid JSON but not a response envelope. */
  readonly emitMalformedResponse?: boolean;
  /** Write a line that is not JSON at all. */
  readonly emitGarbageLine?: boolean;
  /** Delay every response by this many milliseconds, to exercise timeouts. */
  readonly delayMs?: number;
  /** Answer with a protocol version other than the one the engine expects. */
  readonly protocolVersion?: string;
}

/** Default inspection payload: one field, one formula, with groups explicitly not read. */
export function defaultInspection(): unknown {
  return {
    metadata: { name: 'Synthetic Sales' },
    coverage: {
      fields: true,
      formulas: true,
      parameters: true,
      tables: true,
      sections: true,
      groups: false,
      sorts: false,
      runningTotals: false,
      subreports: false,
      objects: false,
      pageSetup: false,
    },
    fields: [
      {
        name: 'Qty',
        dataType: 'number',
        source: 'dbo.OrderLines.Quantity',
        table: 'dbo.OrderLines',
      },
    ],
    formulas: [{ name: 'LineTotal', text: '{dbo.OrderLines.Quantity} * 2' }],
    parameters: [{ name: 'Region', valueType: 'string', required: true, hasDefault: false }],
    tables: [{ name: 'dbo.OrderLines', kind: 'table', fields: ['Quantity'] }],
    sections: [{ name: 'Detail', kind: 'detail', fields: ['Qty'] }],
    diagnostics: [],
  };
}

/** Default edit-session result: one applied operation, saved successfully. */
export function defaultEditResult(): unknown {
  return {
    operations: [
      {
        operation: 'set-formula',
        applied: true,
        message: 'Updated formula Total.',
        affected: ['Total'],
      },
    ],
    savedTo: 'working.tmp',
    saved: true,
  };
}

/** Source of a Node script that speaks the protocol with the described behaviour. */
export function fakeBridgeSource(behaviour: FakeBridgeBehaviour = {}): string {
  const config = JSON.stringify({
    operations: behaviour.operations ?? BRIDGE_OPERATIONS,
    runtimeAvailable: behaviour.runtimeAvailable ?? true,
    notes: behaviour.notes ?? [],
    inspectResult: behaviour.inspectResult ?? defaultInspection(),
    editResult: behaviour.editResult ?? defaultEditResult(),
    failOperation: behaviour.failOperation ?? null,
    refuseSave: behaviour.refuseSave ?? false,
    saveWithoutWriting: behaviour.saveWithoutWriting ?? false,
    crashOnEdit: behaviour.crashOnEdit ?? false,
    emitMalformedResponse: behaviour.emitMalformedResponse ?? false,
    emitGarbageLine: behaviour.emitGarbageLine ?? false,
    delayMs: behaviour.delayMs ?? 0,
    protocolVersion: behaviour.protocolVersion ?? BRIDGE_PROTOCOL_VERSION,
  });

  return `
const config = ${config};
const readline = require('node:readline');

function respond(message) {
  const write = () => process.stdout.write(JSON.stringify(message) + '\\n');
  if (config.delayMs > 0) {
    setTimeout(write, config.delayMs);
    return;
  }
  write();
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (config.emitGarbageLine) {
    process.stdout.write('this is not json\\n');
    return;
  }

  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return;
  }

  if (config.emitMalformedResponse) {
    respond({ id: request.id, bad: 'shape' });
    return;
  }

  if (request.operation === 'handshake') {
    respond({
      id: request.id,
      ok: true,
      result: {
        bridgeVersion: '0.1.0-test',
        protocolVersion: config.protocolVersion,
        runtimeAvailable: config.runtimeAvailable,
        platform: 'win32',
        operations: config.runtimeAvailable ? config.operations : [],
        notes: config.notes,
      },
    });
    return;
  }

  if (!config.runtimeAvailable) {
    respond({ id: request.id, ok: false, error: { code: 'ERR_CRYSTAL_RUNTIME_MISSING', message: 'no runtime' } });
    return;
  }

  if (!config.operations.includes(request.operation)) {
    respond({ id: request.id, ok: false, error: { code: 'ERR_CRYSTAL_OPERATION_UNSUPPORTED', message: 'unsupported' } });
    return;
  }

  if (config.failOperation && config.failOperation.operation === request.operation) {
    respond({ id: request.id, ok: false, error: { code: config.failOperation.code, message: config.failOperation.message } });
    return;
  }

  if (request.operation === 'inspect' || request.operation.startsWith('get-')) {
    respond({ id: request.id, ok: true, result: config.inspectResult });
    return;
  }

  if (request.operation === 'verify-database') {
    respond({
      id: request.id,
      ok: true,
      result: { missingColumns: [], changedTypes: [], missingTables: [], connectionOk: true, messages: [] },
    });
    return;
  }

  if (request.operation === 'edit-session') {
    if (config.crashOnEdit) {
      process.exit(7);
    }

    const saved = config.refuseSave ? false : config.editResult.saved;
    if (saved && !config.saveWithoutWriting && request.params && typeof request.params.writeToPath === 'string') {
      // A real bridge writes the report it was asked to produce. Doing the same here is what makes
      // the engine's promotion step testable, and what makes a "reported success, wrote nothing"
      // case a deliberate scenario rather than an accident of the fake.
      require('node:fs').writeFileSync(request.params.writeToPath, 'edited report bytes');
    }

    const result = Object.assign({}, config.editResult, { saved: saved });
    respond({ id: request.id, ok: true, result });
    return;
  }

  respond({ id: request.id, ok: true, result: {} });
});
`;
}
