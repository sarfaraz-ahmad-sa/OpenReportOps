import path from 'node:path';

import { err, ok, type Result } from '@openreportops/shared';
import type {
  AdapterCapabilities,
  ParseFailure,
  ParseRequest,
  ParseSuccess,
  ReportAdapter,
} from '@openreportops/core';

import type { CrystalBridgeError } from './bridge/errors.js';
import type { BridgeHandshake, BridgeOperation } from './bridge/protocol.js';
import {
  CRYSTAL_FEATURE_REQUIREMENTS,
  resolveCrystalCapabilities,
  toAdapterCapabilities,
  type CrystalCapabilityReport,
} from './capabilities.js';
import type { CrystalService } from './crystal-service.js';

/**
 * Adapter for a Crystal Reports `.rpt` file, read through the bridge.
 *
 * Everything about this adapter is contingent on a Windows machine with a licensed SAP runtime, so
 * three things are true by design:
 *
 * 1. `capabilities` is derived from the live bridge handshake, never from a static list. A machine
 *    without the runtime reports every flag as `false`, which is what stops generated documentation
 *    from claiming a runtime read more than it did.
 * 2. `canParse` reports `false` whenever the bridge is unavailable, so the router does not offer
 *    Crystal support it cannot deliver.
 * 3. When the bridge is missing, `parse` returns a `ParseFailure` carrying installation guidance
 *    rather than throwing or producing an empty report.
 *
 * This adapter does not parse the `.rpt` binary itself, and does not pretend to. See
 * `docs/crystal-reports.md`.
 */
export class CrystalRptAdapter implements ReportAdapter {
  public readonly id = 'crystal-reports.rpt';
  public readonly displayName = 'Crystal Reports .rpt (via the Windows bridge)';
  public readonly version = '0.1.0';
  public readonly formats: readonly string[] = ['crystal-reports.rpt', 'rpt'];

  readonly #service: CrystalService;
  readonly #operations: readonly BridgeOperation[];

  public constructor(service: CrystalService, operations: readonly BridgeOperation[] = []) {
    this.#service = service;
    this.#operations = operations;
  }

  /**
   * Static view of what this adapter *needs*.
   *
   * Reports nothing as available: the authoritative answer comes from `capabilitiesFor()` after a
   * handshake. Keeping this conservative means a caller that reads the property without a bridge
   * never concludes that Crystal support is present.
   */
  public readonly capabilities: AdapterCapabilities = {
    metadata: false,
    fields: false,
    parameters: false,
    formulas: false,
    sections: false,
    subreports: false,
    dataSources: false,
    dependencies: false,
  };

  /** Capability flags derived from a live handshake. */
  public capabilitiesFor(handshake: BridgeHandshake | undefined): AdapterCapabilities {
    return toAdapterCapabilities(resolveCrystalCapabilities(handshake));
  }

  public async canParse(request: ParseRequest): Promise<boolean> {
    if (path.extname(request.absolutePath).toLowerCase() !== '.rpt') return false;
    // A bridge-only adapter must not claim a file it cannot open, otherwise routing would select
    // it over an adapter that could actually read the input.
    return this.#service.supports('inspect.metadata');
  }

  public async parse(request: ParseRequest): Promise<Result<ParseSuccess, ParseFailure>> {
    if (path.extname(request.absolutePath).toLowerCase() !== '.rpt') {
      return err({
        kind: 'unsupported-format',
        message: 'Only .rpt files are handled by the Crystal Reports adapter.',
      });
    }

    const capabilities: CrystalCapabilityReport = await this.#service.capabilities();
    if (capabilities.status !== 'available') {
      return err({
        kind: 'unsupported-format',
        message:
          'Crystal Reports .rpt files are a proprietary binary container and can only be read through the Windows bridge with a licensed SAP runtime installed.',
      });
    }

    const inspected = await this.#service.inspect({
      reportPath: request.absolutePath,
      root: request.root,
      displayPath: request.displayPath,
    });
    if (!inspected.ok) {
      return err(toParseFailure(inspected.error));
    }

    return ok({ definition: inspected.value.definition, diagnostics: inspected.value.diagnostics });
  }

  /** Operations the bridge reported supporting, for capability reporting. */
  public supportedOperations(): readonly BridgeOperation[] {
    return this.#operations.filter((operation) => operation !== 'handshake');
  }
}

/**
 * Maps a bridge error onto a parse failure.
 *
 * The message is a fixed string, not the bridge's own error text, so no runtime internal can reach
 * a caller through the parse path.
 */
function toParseFailure(error: CrystalBridgeError): ParseFailure {
  switch (error.code) {
    case 'ERR_CRYSTAL_REPORT_OPEN_FAILED':
      return {
        kind: 'invalid-content',
        message: 'The report could not be opened by Crystal Reports.',
      };
    case 'ERR_CRYSTAL_RUNTIME_MISSING':
      return {
        kind: 'unsupported-format',
        message: 'The SAP Crystal Reports runtime is not installed on the bridge machine.',
      };
    case 'ERR_CRYSTAL_PATH_REJECTED':
      return { kind: 'unsafe-input', message: 'The report path was rejected.' };
    default:
      return {
        kind: 'unsupported-format',
        message:
          'The Crystal Reports bridge could not read this file. Export the report definition and analyze that instead.',
      };
  }
}

/** Feature list used in generated documentation, in a stable order. */
export function crystalFeatureList(): readonly string[] {
  return Object.keys(CRYSTAL_FEATURE_REQUIREMENTS).sort();
}
