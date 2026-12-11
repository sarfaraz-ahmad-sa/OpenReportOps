import { stat } from 'node:fs/promises';

import { diagnostic, err, ok, type Diagnostic, type Result } from '@openreportops/shared';
import type { ReportDefinition } from '@openreportops/core';

import { CrystalBridgeError, crystalRuntimeGuidance } from './bridge/errors.js';
import type { BridgeClient, BridgeClientOptions } from './bridge/client.js';
import { ProcessBridgeClient } from './bridge/client.js';
import {
  resolveCrystalCapabilities,
  toAdapterCapabilities,
  type CrystalCapabilityReport,
  type CrystalFeature,
} from './capabilities.js';
import {
  bridgeEditResultSchema,
  bridgeHandshakeSchema,
  bridgeInspectionSchema,
  bridgeVerificationSchema,
  type BridgeEditOutcome,
  type BridgeInspection,
  type BridgeVerification,
} from './operations/results.js';
import {
  editSessionSchema,
  exportSchema,
  inspectionSchema,
  paramsSchemaFor,
  verifyDatabaseSchema,
  type EditOperation,
} from './operations/schemas.js';
import { toDefinition } from './bridge-to-definition.js';
import {
  createBackup,
  discardWorkingFile,
  planEdit,
  promoteWorkingFile,
  type EditOutcome,
  type EditPlan,
  type PlanFailure,
} from './safe-edit.js';

/** True when a path exists and is a regular file. */
async function fileExists(candidate: string): Promise<boolean> {
  try {
    return (await stat(candidate)).isFile();
  } catch {
    return false;
  }
}

/** Environment variable that points at a bridge executable. */
export const BRIDGE_ENV_VARIABLE = 'OPENREPORTOPS_CRYSTAL_BRIDGE';

/** Default bridge command, resolved from `PATH` when no override is configured. */
export const DEFAULT_BRIDGE_COMMAND = 'openreportops-crystal-bridge';

/**
 * Crystal Reports operations, gated by what the bridge actually supports.
 *
 * Every method validates its input, checks the capability first, and only then reaches the
 * bridge. That order matters: a caller asking to edit a formula on a machine without a runtime
 * should get installation guidance, not a Crystal error from inside a child process.
 */
export class CrystalService {
  readonly #client: BridgeClient;
  readonly #ownsClient: boolean;
  #capabilities: CrystalCapabilityReport | undefined;
  /**
   * Why the bridge is unusable, when it is.
   *
   * Kept so a specific cause — a protocol violation, a missing runtime — reaches the user instead of
   * being flattened into a generic "the bridge could not be reached".
   */
  #capabilityError: CrystalBridgeError | undefined;

  public constructor(client?: BridgeClient, options: BridgeClientOptions = defaultBridgeOptions()) {
    this.#client = client ?? new ProcessBridgeClient(options);
    this.#ownsClient = client === undefined;
  }

  /** Resolves capabilities, caching the handshake. Never throws: failure is a status. */
  public async capabilities(): Promise<CrystalCapabilityReport> {
    if (this.#capabilities !== undefined) return this.#capabilities;

    try {
      const handshake = await this.#client.handshake();
      this.#capabilities = resolveCrystalCapabilities(handshake);
    } catch (cause) {
      const platform = process.platform;
      this.#capabilityError = cause instanceof CrystalBridgeError ? cause : undefined;
      this.#capabilities = resolveCrystalCapabilities(
        undefined,
        this.#capabilityError?.hint ?? crystalRuntimeGuidance(platform),
      );
    }
    return this.#capabilities;
  }

  /** Whether one feature is currently available. */
  public async supports(feature: CrystalFeature): Promise<boolean> {
    const capabilities = await this.capabilities();
    return capabilities.features.find((entry) => entry.feature === feature)?.status === 'available';
  }

  /** Adapter capability flags derived from the bridge handshake. */
  public async adapterCapabilities(): Promise<ReturnType<typeof toAdapterCapabilities>> {
    return toAdapterCapabilities(await this.capabilities());
  }

  /**
   * Inspects a report.
   *
   * `coverage` on the returned definition is built from which areas the bridge reported reading,
   * not from whether an array came back empty, so a bridge that cannot read groups produces
   * `coverage.groups === false` rather than "a report with no groups".
   */
  public async inspect(options: {
    readonly reportPath: string;
    readonly root: string;
    readonly displayPath: string;
    readonly subreport?: string;
    readonly includeConditionalFormatting?: boolean;
  }): Promise<
    Result<{ definition: ReportDefinition; diagnostics: readonly Diagnostic[] }, CrystalBridgeError>
  > {
    const capability = await this.#requireFeature('inspect.metadata');
    if (capability !== undefined) return err(capability);

    const params = inspectionSchema.safeParse({
      reportPath: options.reportPath,
      ...(options.subreport === undefined ? {} : { subreport: options.subreport }),
      ...(options.includeConditionalFormatting === undefined
        ? {}
        : { includeConditionalFormatting: options.includeConditionalFormatting }),
    });
    if (!params.success) return err(invalidRequest(params.error.issues));

    const payload = await this.#validatedCall('inspect', params.data, bridgeInspectionSchema);
    if (!payload.ok) return payload;

    const handshake = (await this.capabilities()).handshake;
    const definition = toDefinition(payload.value, {
      displayPath: options.displayPath,
      adapterVersion: handshake?.bridgeVersion ?? 'unknown',
      ...(handshake?.runtimeVersion === undefined
        ? {}
        : { runtimeVersion: handshake.runtimeVersion }),
    });

    return ok({ definition, diagnostics: bridgeDiagnostics(payload.value) });
  }

  /** Verifies the report against its database. Never writes. */
  public async verifyDatabase(options: {
    readonly reportPath: string;
    readonly connection?: {
      readonly server?: string;
      readonly database?: string;
      readonly provider?: string;
      readonly profile?: string;
    };
  }): Promise<Result<BridgeVerification, CrystalBridgeError>> {
    const capability = await this.#requireFeature('verify.database');
    if (capability !== undefined) return err(capability);

    const params = verifyDatabaseSchema.safeParse({
      reportPath: options.reportPath,
      ...(options.connection === undefined ? {} : { connection: options.connection }),
    });
    if (!params.success) return err(invalidRequest(params.error.issues));

    return this.#validatedCall('verify-database', params.data, bridgeVerificationSchema);
  }

  /** Renders a report to a file. */
  public async exportReport(options: {
    readonly reportPath: string;
    readonly format: 'pdf' | 'xls' | 'xlsx' | 'csv' | 'rtf' | 'doc' | 'docx' | 'png' | 'jpg';
    readonly outputPath: string;
    readonly parameters?: Readonly<Record<string, string | number | boolean>>;
    readonly pages?: readonly number[];
    readonly dpi?: number;
  }): Promise<Result<{ outputPath: string }, CrystalBridgeError>> {
    const feature = exportFeatureFor(options.format);
    const capability = await this.#requireFeature(feature);
    if (capability !== undefined) return err(capability);

    const params = exportSchema.safeParse({
      reportPath: options.reportPath,
      format: options.format,
      outputPath: options.outputPath,
      options: {
        ...(options.parameters === undefined ? {} : { parameters: { ...options.parameters } }),
        ...(options.pages === undefined ? {} : { pages: [...options.pages] }),
        ...(options.dpi === undefined ? {} : { dpi: options.dpi }),
      },
    });
    if (!params.success) return err(invalidRequest(params.error.issues));

    const result = await this.#validatedCall(
      'export',
      params.data,
      bridgeHandshakeSchema.partial().loose(),
    );
    if (!result.ok) return result;
    return ok({ outputPath: options.outputPath });
  }

  /**
   * Applies a batch of edits under one backup and one save.
   *
   * The whole batch is planned and refused up front, before the bridge is asked to load anything,
   * so a batch that would fail on its third operation cannot leave the first two applied.
   */
  public async edit(options: {
    readonly reportPath: string;
    readonly root: string;
    readonly definition: ReportDefinition;
    readonly operations: readonly EditOperation[];
    readonly outputPath?: string;
    readonly allowInPlace: boolean;
    readonly now?: Date;
  }): Promise<Result<EditOutcome, CrystalBridgeError | PlanFailure>> {
    const capability = await this.#requireFeature('edit.batch');
    if (capability !== undefined) return err(capability);

    const plan = await planEdit({
      reportPath: options.reportPath,
      root: options.root,
      definition: options.definition,
      operations: options.operations,
      ...(options.outputPath === undefined ? {} : { outputPath: options.outputPath }),
      allowInPlace: options.allowInPlace,
      now: options.now ?? new Date(),
    });
    if (!plan.ok) return plan;

    return this.#applyPlan(plan.value);
  }

  /** Stops the bridge process if this service started it. */
  public async dispose(): Promise<void> {
    if (this.#ownsClient) await this.#client.dispose();
  }

  async #applyPlan(plan: EditPlan): Promise<Result<EditOutcome, CrystalBridgeError>> {
    const backup = await createBackup(plan);
    if (!backup.ok) return backup;

    const params = editSessionSchema.safeParse({
      reportPath: plan.finalPath === plan.backupPath ? plan.workingPath : plan.finalPath,
      operations: plan.operations,
      writeToPath: plan.workingPath,
    });
    if (!params.success) return err(invalidRequest(params.error.issues));

    let outcome: BridgeEditOutcome;
    try {
      const raw = await this.#client.call<unknown>('edit-session', params.data);
      const parsed = bridgeEditResultSchema.safeParse(raw);
      if (!parsed.success) {
        await discardWorkingFile(plan);
        return err(protocolMismatch('edit-session', parsed.error.issues));
      }
      outcome = parsed.data;
    } catch (cause) {
      // The report on disk is untouched, but the working file may exist; remove it so a retry
      // does not trip over a stale temporary.
      await discardWorkingFile(plan);
      return err(cause instanceof CrystalBridgeError ? cause : bridgeFailure(cause));
    }

    if (!outcome.saved) {
      await discardWorkingFile(plan);
      return err(
        new CrystalBridgeError(
          'ERR_CRYSTAL_REPORT_SAVE_FAILED',
          'The Crystal bridge did not save the edited report.',
          'The original report is unchanged; a backup may have been created.',
        ),
      );
    }

    // A Crystal runtime can report a successful save while producing nothing. Checking for the file
    // turns that into an accurate message instead of a confusing failure at the rename step.
    if (!(await fileExists(plan.workingPath))) {
      await discardWorkingFile(plan);
      return err(
        new CrystalBridgeError(
          'ERR_CRYSTAL_REPORT_SAVE_FAILED',
          'The Crystal bridge reported a successful save but produced no file.',
          'This is a known behaviour of some Crystal runtime builds. The original report is unchanged.',
        ),
      );
    }

    const promoted = await promoteWorkingFile(plan);
    if (!promoted.ok) return promoted;

    return ok({
      plan,
      writtenTo: promoted.value,
      backupPath: backup.value,
      applied: outcome.operations.map((operation) => ({
        operation: operation.operation,
        message: operation.message,
      })),
    });
  }

  /** Resolves a feature and returns an error when it is unavailable. */
  async #requireFeature(feature: CrystalFeature): Promise<CrystalBridgeError | undefined> {
    const capabilities = await this.capabilities();
    const state = capabilities.features.find((entry) => entry.feature === feature);
    if (state === undefined || state.status === 'available') return undefined;

    // Prefer the specific cause over a generic summary: "the bridge produced invalid output" tells a
    // user what to do, where "the bridge could not be reached" does not.
    if (state.status === 'bridge-unavailable' && this.#capabilityError !== undefined) {
      return this.#capabilityError;
    }

    switch (state.status) {
      case 'runtime-missing':
        return new CrystalBridgeError(
          'ERR_CRYSTAL_RUNTIME_MISSING',
          `Crystal Reports cannot ${feature.replace(/^[a-z]+\./, '')}: the SAP runtime is not installed.`,
          capabilities.guidance ?? crystalRuntimeGuidance(process.platform),
        );
      case 'bridge-unavailable':
        return new CrystalBridgeError(
          'ERR_BRIDGE_UNAVAILABLE',
          'The Crystal bridge could not be reached, so Crystal Reports support is unavailable.',
          capabilities.guidance ?? `Set ${BRIDGE_ENV_VARIABLE} to the bridge executable path.`,
        );
      default:
        return new CrystalBridgeError(
          'ERR_CRYSTAL_OPERATION_UNSUPPORTED',
          `The installed Crystal bridge does not implement the operation needed for ${feature}.`,
          'Install a newer bridge, or perform this step manually in Crystal Reports.',
        );
    }
  }

  async #validatedCall<R>(
    operation: Parameters<BridgeClient['call']>[0],
    params: unknown,
    schema: {
      safeParse: (value: unknown) =>
        | { success: true; data: R }
        | {
            success: false;
            error: { issues: readonly { path: PropertyKey[]; message: string }[] };
          };
    },
  ): Promise<Result<R, CrystalBridgeError>> {
    // Re-validate against the operation's own schema before anything leaves the process: the
    // per-operation schema on disk, not the caller's word, is what the bridge trusts.
    const schemaForOperation = paramsSchemaFor(operation);
    if (schemaForOperation === undefined) {
      return err(
        new CrystalBridgeError(
          'ERR_CRYSTAL_OPERATION_UNSUPPORTED',
          `Operation "${operation}" has no validated request shape in this build.`,
        ),
      );
    }
    const validated = schemaForOperation.safeParse(params);
    if (!validated.success) return err(invalidRequest(validated.error.issues));

    let raw: unknown;
    try {
      raw = await this.#client.call<unknown>(operation, validated.data);
    } catch (cause) {
      return err(cause instanceof CrystalBridgeError ? cause : bridgeFailure(cause));
    }

    const parsed = schema.safeParse(raw);
    if (!parsed.success) return err(protocolMismatch(operation, parsed.error.issues));
    return ok(parsed.data);
  }
}

/**
 * Default bridge options, honouring the environment override.
 *
 * Resolving here rather than at construction keeps the environment read to one place, so the CLI,
 * the MCP server, and generated documentation all agree on how the bridge is located.
 */
export function defaultBridgeOptions(env: NodeJS.ProcessEnv = process.env): BridgeClientOptions {
  const override = env[BRIDGE_ENV_VARIABLE]?.trim();
  const command = override !== undefined && override.length > 0 ? override : DEFAULT_BRIDGE_COMMAND;
  const timeout = Number(env['OPENREPORTOPS_CRYSTAL_TIMEOUT_MS'] ?? '');
  return {
    command,
    ...(Number.isFinite(timeout) && timeout > 0 ? { timeoutMs: timeout } : {}),
  };
}

function exportFeatureFor(format: string): CrystalFeature {
  switch (format) {
    case 'xls':
    case 'xlsx':
      return 'export.spreadsheet';
    case 'csv':
      return 'export.csv';
    case 'rtf':
    case 'doc':
    case 'docx':
      return 'export.word';
    case 'png':
    case 'jpg':
      return 'export.image';
    default:
      return 'export.pdf';
  }
}

function invalidRequest(
  issues: readonly { path: PropertyKey[]; message: string }[],
): CrystalBridgeError {
  return new CrystalBridgeError(
    'ERR_CRYSTAL_INVALID_REQUEST',
    `The request is not valid. ${summarizeIssues(issues)}`,
  );
}

function protocolMismatch(
  operation: string,
  issues: readonly { path: PropertyKey[]; message: string }[],
): CrystalBridgeError {
  return new CrystalBridgeError(
    'ERR_BRIDGE_PROTOCOL',
    `The Crystal bridge returned an unexpected shape for "${operation}". ${summarizeIssues(issues)}`,
    'The installed bridge may not match this engine version.',
  );
}

function summarizeIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const shown = issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
  return issues.length > 3 ? `${shown} (and ${issues.length - 3} more)` : shown;
}

/** Converts the bridge's own diagnostic list into engine diagnostics. */
function bridgeDiagnostics(inspection: BridgeInspection): readonly Diagnostic[] {
  return inspection.diagnostics.map((entry) =>
    diagnostic(entry.code, entry.severity, entry.message, {
      ...(entry.location === undefined ? {} : { location: entry.location }),
    }),
  );
}

/** Normalizes a thrown value from the client into a bridge error. */
function bridgeFailure(cause: unknown): CrystalBridgeError {
  return cause instanceof CrystalBridgeError
    ? cause
    : new CrystalBridgeError(
        'ERR_BRIDGE_UNAVAILABLE',
        'The Crystal bridge could not complete the request.',
      );
}
