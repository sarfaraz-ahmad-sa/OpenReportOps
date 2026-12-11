import { z } from 'zod';

/**
 * Zod schemas validating the *wire* form of a report definition.
 *
 * These describe what a file may contain. They are deliberately separate from the
 * normalized `ReportDefinition` model in `@openreportops/core`, because the wire form
 * is lenient (optional fields, several spellings of the same concept) while the model
 * is strict and fully populated. The mapper in `report-definition-mapper.ts` is the
 * only place that converts between them.
 *
 * Unknown keys are stripped rather than rejected so that a newer producer can add fields
 * without breaking older installations of OpenReportOps. `knownTopLevelKeys` lets the
 * adapter report what it dropped, so leniency never becomes silence.
 */

/**
 * Top-level keys the format defines.
 *
 * Used to report unrecognised keys as diagnostics. Kept next to the schema so the two
 * cannot drift apart silently.
 */
export const knownTopLevelKeys: readonly string[] = Object.freeze([
  '$schema',
  'format',
  'formatVersion',
  'report',
  'parameters',
  'fields',
  'formulas',
  'sections',
  'objects',
  'groups',
  'sorts',
  'runningTotals',
  'pageSetup',
  'subreports',
  'dataSources',
  'tables',
  'selectionFormula',
  'groupSelectionFormula',
  'references',
  'dependencies',
]);

const confidenceSchema = z.enum(['exact', 'derived', 'heuristic', 'unknown']);

const dataTypeSchema = z.enum(['string', 'number', 'date', 'boolean', 'blob', 'unknown']);

const fieldSchema = z.object({
  name: z.string().min(1),
  dataType: dataTypeSchema.default('unknown'),
  /** Fully qualified source column, e.g. `dbo.Orders.OrderId`. */
  source: z.string().min(1).optional(),
  origin: z.string().min(1).optional(),
  confidence: confidenceSchema.optional(),
});

const formulaSchema = z.object({
  name: z.string().min(1),
  kind: z
    .enum(['formula', 'sql-expression', 'summary', 'running-total', 'unknown'])
    .default('formula'),
  text: z.string(),
  /** Declared dependencies. When omitted they are derived from `text`. */
  dependsOn: z.array(z.string()).optional(),
  origin: z.string().min(1).optional(),
  confidence: confidenceSchema.optional(),
});

const parameterSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['discrete', 'range', 'multi-value', 'unknown']).default('unknown'),
  valueType: dataTypeSchema.default('unknown'),
  required: z.boolean().optional(),
  /** Presence is recorded; the value itself is never modelled or emitted. */
  defaultValue: z.unknown().optional(),
  origin: z.string().min(1).optional(),
  confidence: confidenceSchema.optional(),
});

const sectionSchema = z.object({
  name: z.string().min(1),
  kind: z
    .enum([
      'report-header',
      'page-header',
      'group-header',
      'detail',
      'group-footer',
      'page-footer',
      'report-footer',
      'subreport',
      'unknown',
    ])
    .default('unknown'),
  fields: z.array(z.string()).default([]),
  level: z.number().int().positive().optional(),
});

const geometrySchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  unit: z.enum(['twips', 'points', 'pixels', 'unknown']).default('unknown'),
});

const fontSchema = z.object({
  family: z.string().optional(),
  size: z.number().positive().optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  /** CSS-style or platform colour token, e.g. `#ff0000`. */
  color: z.string().optional(),
});

const objectSchema = z.object({
  name: z.string().min(1),
  kind: z
    .enum([
      'field',
      'formula',
      'parameter',
      'summary',
      'text',
      'line',
      'box',
      'picture',
      'subreport',
      'chart',
      'cross-tab',
      'unknown',
    ])
    .default('unknown'),
  section: z.string().min(1),
  text: z.string().optional(),
  boundTo: z.string().min(1).optional(),
  embeddedFields: z.array(z.string()).optional(),
  font: fontSchema.optional(),
  geometry: geometrySchema.optional(),
  conditionalFormulas: z.record(z.string(), z.string()).optional(),
  confidence: confidenceSchema.optional(),
});

const groupSchema = z.object({
  name: z.string().min(1),
  fields: z.array(z.string()).default([]),
  direction: z.enum(['ascending', 'descending']).optional(),
  confidence: confidenceSchema.optional(),
});

const sortSchema = z.object({
  field: z.string().min(1),
  direction: z.enum(['ascending', 'descending']).default('ascending'),
  confidence: confidenceSchema.optional(),
});

const runningTotalSchema = z.object({
  name: z.string().min(1),
  field: z.string().min(1).optional(),
  operation: z
    .enum(['sum', 'count', 'distinct-count', 'average', 'minimum', 'maximum', 'unknown'])
    .default('unknown'),
  evaluateOn: z.string().default('each-record'),
  resetOn: z.string().default('never'),
  confidence: confidenceSchema.optional(),
});

const pageSetupSchema = z.object({
  paperSize: z.string().optional(),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  margins: z
    .object({
      top: z.number(),
      right: z.number(),
      bottom: z.number(),
      left: z.number(),
    })
    .optional(),
  unit: z.enum(['twips', 'points', 'pixels', 'unknown']).default('unknown'),
  confidence: confidenceSchema.optional(),
});

const subreportSchema = z.object({
  name: z.string().min(1),
  target: z.string().min(1),
  resolvedPath: z.string().optional(),
  linkFields: z.array(z.string()).default([]),
  confidence: confidenceSchema.optional(),
});

const dataSourceSchema = z.object({
  kind: z.string().min(1),
  name: z.string().optional(),
  server: z.string().optional(),
  database: z.string().optional(),
  commandText: z.string().optional(),
  confidence: confidenceSchema.optional(),
});

const tableSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['table', 'view', 'command', 'procedure', 'expression', 'unknown']).default('table'),
  provider: z.string().optional(),
  server: z.string().optional(),
  database: z.string().optional(),
  commandText: z.string().optional(),
  fields: z.array(z.string()).default([]),
  confidence: confidenceSchema.optional(),
});

const referenceSchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    'database-table',
    'database-view',
    'stored-procedure',
    'expression-field',
    'subreport',
    'parameter',
    'unresolved',
  ]),
  raw: z.string(),
  name: z.string().min(1),
  container: z.string().optional(),
  origin: z.string().optional(),
  confidence: confidenceSchema,
});

/**
 * Secret detection is intentionally *not* part of this schema.
 *
 * Unknown keys are stripped by Zod, so a connection string embedded in an export can
 * never reach the normalized model. Stripping silently would hide the problem from the
 * user, so `findSensitiveKeys` separately reports *where* secrets appeared without ever
 * echoing their values.
 */

export const reportDefinitionDocumentSchema = z.object({
  $schema: z.string().optional(),
  format: z.string().min(1),
  formatVersion: z.string().min(1),
  report: z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    /** Unrecognised report-level attributes are preserved as metadata. */
    metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  }),
  parameters: z.array(parameterSchema).default([]),
  fields: z.array(fieldSchema).default([]),
  formulas: z.array(formulaSchema).default([]),
  sections: z.array(sectionSchema).default([]),
  objects: z.array(objectSchema).default([]),
  groups: z.array(groupSchema).default([]),
  sorts: z.array(sortSchema).default([]),
  runningTotals: z.array(runningTotalSchema).default([]),
  pageSetup: pageSetupSchema.optional(),
  subreports: z.array(subreportSchema).default([]),
  dataSources: z.array(dataSourceSchema).default([]),
  tables: z.array(tableSchema).default([]),
  selectionFormula: z.string().optional(),
  groupSelectionFormula: z.string().optional(),
  references: z.array(referenceSchema).optional(),
  /** Pre-declared dependencies, used when the flat arrays are unavailable. */
  dependencies: z
    .object({
      tables: z
        .array(
          z.object({
            name: z.string().min(1),
            kind: z
              .enum(['database-table', 'database-view', 'stored-procedure'])
              .default('database-table'),
          }),
        )
        .default([]),
      views: z
        .array(
          z.object({
            name: z.string().min(1),
            kind: z.literal('database-view').default('database-view'),
          }),
        )
        .default([]),
    })
    .optional(),
});

/** Wire-form document as accepted by the parser, before normalization. */
export type ReportDefinitionDocument = z.infer<typeof reportDefinitionDocumentSchema>;
export type WireField = z.infer<typeof fieldSchema>;
export type WireFormula = z.infer<typeof formulaSchema>;
export type WireParameter = z.infer<typeof parameterSchema>;
export type WireObject = z.infer<typeof objectSchema>;
export type WireTable = z.infer<typeof tableSchema>;
export type WireSection = z.infer<typeof sectionSchema>;
export type WireSubreport = z.infer<typeof subreportSchema>;
export type WireDataSource = z.infer<typeof dataSourceSchema>;
export type WireGroup = z.infer<typeof groupSchema>;
export type WireSort = z.infer<typeof sortSchema>;
export type WireRunningTotal = z.infer<typeof runningTotalSchema>;
export type WirePageSetup = z.infer<typeof pageSetupSchema>;
