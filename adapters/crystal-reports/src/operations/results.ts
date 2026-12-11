import { z } from 'zod';

/**
 * Zod schemas for what the bridge returns.
 *
 * Validating responses matters as much as validating requests: the bridge is a separate process
 * that may be an older or newer build, and a shape mismatch must be reported as a protocol
 * problem rather than silently propagated into the normalized model. `passThrough` is used
 * deliberately so an older engine tolerates a newer bridge adding fields.
 */

const confidence = z.enum(['exact', 'derived', 'heuristic', 'unknown']).default('exact');

export const bridgeDiagnosticSchema = z
  .object({
    code: z.string().min(1),
    severity: z.enum(['error', 'warning', 'info']),
    message: z.string().min(1),
    location: z.string().optional(),
  })
  .loose();

export const bridgeFieldSchema = z
  .object({
    name: z.string().min(1),
    dataType: z.string().optional(),
    source: z.string().optional(),
    table: z.string().optional(),
    confidence,
  })
  .loose();

export const bridgeFormulaSchema = z
  .object({
    name: z.string().min(1),
    kind: z.string().optional(),
    text: z.string(),
    dependsOn: z.array(z.string()).optional(),
    confidence,
  })
  .loose();

export const bridgeParameterSchema = z
  .object({
    name: z.string().min(1),
    kind: z.string().optional(),
    valueType: z.string().optional(),
    required: z.boolean().optional(),
    hasDefault: z.boolean().optional(),
    promptText: z.string().optional(),
    confidence,
  })
  .loose();

export const bridgeTableSchema = z
  .object({
    name: z.string().min(1),
    kind: z
      .enum(['table', 'view', 'command', 'procedure', 'expression', 'unknown'])
      .default('table'),
    provider: z.string().optional(),
    server: z.string().optional(),
    database: z.string().optional(),
    commandText: z.string().optional(),
    fields: z.array(z.string()).default([]),
    confidence,
  })
  .loose();

export const bridgeSectionSchema = z
  .object({
    name: z.string().min(1),
    kind: z.string().optional(),
    index: z.number().int().nonnegative().optional(),
    fields: z.array(z.string()).default([]),
    height: z.number().optional(),
    suppress: z.boolean().optional(),
    confidence,
  })
  .loose();

export const bridgeGroupSchema = z
  .object({
    name: z.string().min(1),
    fields: z.array(z.string()).default([]),
    direction: z.enum(['ascending', 'descending']).optional(),
    confidence,
  })
  .loose();

export const bridgeSortSchema = z
  .object({
    field: z.string().min(1),
    direction: z.enum(['ascending', 'descending']).default('ascending'),
    confidence,
  })
  .loose();

export const bridgeRunningTotalSchema = z
  .object({
    name: z.string().min(1),
    field: z.string().optional(),
    operation: z.string().default('unknown'),
    evaluateOn: z.string().default('each-record'),
    resetOn: z.string().default('never'),
    confidence,
  })
  .loose();

export const bridgeSubreportSchema = z
  .object({
    name: z.string().min(1),
    target: z.string().min(1),
    linkFields: z.array(z.string()).default([]),
    confidence,
  })
  .loose();

export const bridgeObjectSchema = z
  .object({
    name: z.string().min(1),
    kind: z.string().default('unknown'),
    section: z.string().min(1),
    text: z.string().optional(),
    boundTo: z.string().optional(),
    embeddedFields: z.array(z.string()).optional(),
    font: z
      .object({
        family: z.string().optional(),
        size: z.number().optional(),
        bold: z.boolean().optional(),
        italic: z.boolean().optional(),
        underline: z.boolean().optional(),
        color: z.string().optional(),
      })
      .loose()
      .optional(),
    geometry: z
      .object({
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
        unit: z.enum(['twips', 'points', 'pixels', 'unknown']).default('twips'),
      })
      .loose()
      .optional(),
    conditionalFormulas: z.record(z.string(), z.string()).optional(),
    confidence,
  })
  .loose();

export const bridgePageSetupSchema = z
  .object({
    paperSize: z.string().optional(),
    orientation: z.enum(['portrait', 'landscape']).optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    margins: z
      .object({ top: z.number(), right: z.number(), bottom: z.number(), left: z.number() })
      .loose()
      .optional(),
    unit: z.enum(['twips', 'points', 'pixels', 'unknown']).default('twips'),
    confidence,
  })
  .loose();

/**
 * The full inspection payload.
 *
 * Every collection is optional. A bridge that cannot read, say, groups must omit the key rather
 * than send an empty array, because the engine turns the presence of a key into a coverage flag
 * and an omitted key into "not read".
 */
export const bridgeInspectionSchema = z
  .object({
    metadata: z
      .object({
        name: z.string().min(1),
        hasSavedData: z.boolean().optional(),
        selectionFormula: z.string().optional(),
        groupSelectionFormula: z.string().optional(),
      })
      .loose(),
    fields: z.array(bridgeFieldSchema).optional(),
    formulas: z.array(bridgeFormulaSchema).optional(),
    parameters: z.array(bridgeParameterSchema).optional(),
    tables: z.array(bridgeTableSchema).optional(),
    sections: z.array(bridgeSectionSchema).optional(),
    groups: z.array(bridgeGroupSchema).optional(),
    sorts: z.array(bridgeSortSchema).optional(),
    runningTotals: z.array(bridgeRunningTotalSchema).optional(),
    subreports: z.array(bridgeSubreportSchema).optional(),
    objects: z.array(bridgeObjectSchema).optional(),
    pageSetup: bridgePageSetupSchema.optional(),
    /** Which areas the bridge actually read, so coverage is not inferred from key presence alone. */
    coverage: z
      .object({
        fields: z.boolean().optional(),
        formulas: z.boolean().optional(),
        parameters: z.boolean().optional(),
        tables: z.boolean().optional(),
        sections: z.boolean().optional(),
        groups: z.boolean().optional(),
        sorts: z.boolean().optional(),
        runningTotals: z.boolean().optional(),
        subreports: z.boolean().optional(),
        objects: z.boolean().optional(),
        pageSetup: z.boolean().optional(),
      })
      .loose()
      .optional(),
    diagnostics: z.array(bridgeDiagnosticSchema).default([]),
  })
  .loose();

export type BridgeInspection = z.infer<typeof bridgeInspectionSchema>;

export const bridgeVerificationSchema = z
  .object({
    /** Columns the report uses that the database no longer has. */
    missingColumns: z
      .array(
        z
          .object({
            table: z.string().min(1),
            column: z.string().min(1),
            usedBy: z.array(z.string()).default([]),
          })
          .loose(),
      )
      .default([]),
    /** Columns whose type differs from what the report expects. */
    changedTypes: z
      .array(
        z
          .object({
            table: z.string().min(1),
            column: z.string().min(1),
            expected: z.string().optional(),
            actual: z.string().optional(),
          })
          .loose(),
      )
      .default([]),
    /** Tables the report uses that the database no longer has. */
    missingTables: z.array(z.string()).default([]),
    /** Whether the connection itself could be established. */
    connectionOk: z.boolean(),
    /** Problems reported by the provider, already free of credentials. */
    messages: z.array(z.string()).default([]),
  })
  .loose();

export type BridgeVerification = z.infer<typeof bridgeVerificationSchema>;

export const bridgeEditResultSchema = z
  .object({
    operations: z
      .array(
        z
          .object({
            operation: z.string().min(1),
            applied: z.boolean(),
            message: z.string(),
            affected: z.array(z.string()).default([]),
          })
          .loose(),
      )
      .default([]),
    savedTo: z.string(),
    saved: z.boolean(),
  })
  .loose();

export type BridgeEditOutcome = z.infer<typeof bridgeEditResultSchema>;

export const bridgeHandshakeSchema = z
  .object({
    bridgeVersion: z.string().min(1),
    protocolVersion: z.string().min(1),
    runtimeAvailable: z.boolean(),
    runtimeVersion: z.string().optional(),
    platform: z.string().min(1),
    // A bridge that answers with operations the engine does not know about must not turn into
    // a request the engine then sends, so unknown values are filtered by the caller.
    operations: z.array(z.string()).default([]),
    notes: z.array(z.string()).default([]),
  })
  .loose();

export type BridgeHandshakePayload = z.infer<typeof bridgeHandshakeSchema>;
