import { z } from 'zod';

import { BRIDGE_OPERATIONS, type BridgeOperation } from '../bridge/protocol.js';

/**
 * Zod schemas for every bridge operation's parameters.
 *
 * The schemas live on the TypeScript side on purpose. The bridge is a separate process, and the
 * engine must not send it a request assembled by hand from unvalidated input: an MCP client, a CLI
 * argument, or a config file can all produce a value that looks plausible and is not. Validating
 * here keeps the bridge small and means a bad request produces a useful message rather than a
 * runtime failure from inside Crystal.
 *
 * Individual edit operations do not have a standalone schema because they are never sent on their
 * own: they travel inside `edit-session`, which validates the whole batch as a discriminated union
 * before any report is opened and before a backup is taken.
 */

/** Report name, formula name, parameter name, and similar identifiers. */
const identifier = z.string().min(1).max(255);

/** Expression text, bounded because it is stored inside the report file. */
const expression = z.string().max(100_000);

/**
 * A path the bridge is allowed to touch.
 *
 * Only a plain path string is accepted here. Traversal rejection happens earlier, in
 * `@openreportops/shared`; the bridge repeats a containment check as a second line of defence.
 */
const targetPath = z.string().min(1);

const direction = z.enum(['ascending', 'descending']);

const aggregation = z.enum(['sum', 'count', 'distinct-count', 'average', 'minimum', 'maximum']);

const exportFormat = z.enum(['pdf', 'xls', 'xlsx', 'csv', 'rtf', 'doc', 'docx', 'png', 'jpg']);

const subreportSelector = z.string().min(1).optional();

const runOptions = z
  .object({
    /** Values supplied to report parameters when running or exporting. */
    parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    /** One-based page numbers to render for image export. */
    pages: z.array(z.number().int().positive()).optional(),
    /** Rendering resolution for image export. */
    dpi: z.number().int().min(36).max(1200).optional(),
  })
  .optional();

const objectProperties = z
  .object({
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    fontSize: z.number().positive().optional(),
    fontFamily: z.string().max(120).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    color: z.string().max(64).optional(),
    backgroundColor: z.string().max(64).optional(),
    horizontalAlignment: z.enum(['left', 'center', 'right', 'justify']).optional(),
    suppress: z.boolean().optional(),
    canGrow: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one property to change.',
  });

const fieldFormat = z.object({
  decimals: z.number().int().min(0).max(9).optional(),
  thousandsSeparator: z.string().max(4).optional(),
  decimalSeparator: z.string().max(4).optional(),
  currencySymbol: z.string().max(8).optional(),
  negativeFormat: z.enum(['minus', 'parentheses']).optional(),
  zeroText: z.string().max(64).optional(),
  dateOrder: z.enum(['mdy', 'dmy', 'ymd']).optional(),
  dateSeparator: z.string().max(4).optional(),
  timeFormat: z.enum(['12', '24']).optional(),
  customPattern: z.string().max(120).optional(),
});

const sectionProperties = z
  .object({
    height: z.number().nonnegative().optional(),
    suppress: z.boolean().optional(),
    newPageBefore: z.boolean().optional(),
    newPageAfter: z.boolean().optional(),
    keepTogether: z.boolean().optional(),
    backgroundColor: z.string().max(64).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one property to change.',
  });

const pageSetup = z.object({
  paperSize: z.string().max(64).optional(),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  margins: z
    .object({
      top: z.number().nonnegative(),
      right: z.number().nonnegative(),
      bottom: z.number().nonnegative(),
      left: z.number().nonnegative(),
    })
    .optional(),
});

/** Conditional-formatting properties that accept a formula. */
const conditionalProperty = z.enum([
  'suppress',
  'color',
  'backgroundColor',
  'fontSize',
  'fontStyle',
  'displayString',
  'border',
  'numberFormat',
  'hyperlink',
]);

/**
 * One edit operation inside a batch.
 *
 * A discriminated union rather than a free-form object, so an unknown operation or a missing
 * argument fails before a report is opened and before a backup is taken.
 */
export const editOperationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('set-formula'), name: identifier, text: expression }),
  z.object({
    operation: z.literal('delete-formula'),
    name: identifier,
    /** Also delete the objects bound to the formula. Refused unless explicitly set. */
    force: z.boolean().optional(),
  }),
  z.object({
    operation: z.literal('add-parameter'),
    name: identifier,
    valueType: z.enum(['string', 'number', 'date', 'boolean']),
    kind: z.enum(['discrete', 'range', 'multi-value']).optional(),
    required: z.boolean().optional(),
    promptText: z.string().max(255).optional(),
  }),
  z.object({
    operation: z.literal('set-parameter'),
    name: identifier,
    valueType: z.enum(['string', 'number', 'date', 'boolean']).optional(),
    kind: z.enum(['discrete', 'range', 'multi-value']).optional(),
    required: z.boolean().optional(),
    promptText: z.string().max(255).optional(),
  }),
  z.object({
    operation: z.literal('delete-parameter'),
    name: identifier,
    force: z.boolean().optional(),
  }),
  z.object({
    operation: z.literal('add-group'),
    field: identifier,
    direction: direction.optional(),
    /** Where the group goes in the existing order, zero-based. */
    position: z.number().int().nonnegative().optional(),
  }),
  z.object({ operation: z.literal('delete-group'), name: identifier }),
  z.object({
    operation: z.literal('add-sort'),
    field: identifier,
    direction: direction.optional(),
    position: z.number().int().nonnegative().optional(),
  }),
  z.object({ operation: z.literal('delete-sort'), field: identifier }),
  z.object({
    operation: z.literal('add-running-total'),
    name: identifier,
    field: identifier,
    aggregation,
    evaluateOn: z.string().max(255).optional(),
    resetOn: z.string().max(255).optional(),
  }),
  z.object({ operation: z.literal('delete-running-total'), name: identifier }),
  z.object({
    operation: z.literal('set-selection-formula'),
    formula: expression,
    scope: z.enum(['record', 'group']).optional(),
  }),
  z.object({
    operation: z.literal('set-command-sql'),
    table: identifier,
    sql: z.string().min(1).max(1_000_000),
  }),
  z.object({
    operation: z.literal('add-table'),
    name: identifier,
    provider: z.string().max(120).optional(),
    server: z.string().max(255).optional(),
    database: z.string().max(255).optional(),
  }),
  z.object({
    operation: z.literal('remove-table'),
    name: identifier,
    force: z.boolean().optional(),
  }),
  z.object({
    operation: z.literal('set-datasource'),
    tables: z.array(identifier).min(1),
    server: z.string().max(255).optional(),
    database: z.string().max(255).optional(),
    provider: z.string().max(120).optional(),
  }),
  z.object({ operation: z.literal('set-text'), object: identifier, text: z.string().max(20_000) }),
  z.object({
    operation: z.literal('set-object-properties'),
    object: identifier,
    properties: objectProperties,
  }),
  z.object({ operation: z.literal('set-field-format'), object: identifier, format: fieldFormat }),
  z.object({
    operation: z.literal('set-conditional-formula'),
    object: identifier,
    property: conditionalProperty,
    /** Omit or pass null to clear the conditional formula. */
    formula: expression.nullable().optional(),
  }),
  z.object({
    operation: z.literal('set-section-properties'),
    section: identifier,
    /** Zero-based index when a section is repeated, e.g. the second Detail section. */
    index: z.number().int().nonnegative().optional(),
    properties: sectionProperties,
  }),
  z.object({
    operation: z.literal('add-section'),
    section: identifier,
    afterIndex: z.number().int().nonnegative().optional(),
  }),
  z.object({
    operation: z.literal('delete-section'),
    section: identifier,
    index: z.number().int().nonnegative().optional(),
    force: z.boolean().optional(),
  }),
  z.object({
    operation: z.literal('move-object'),
    object: identifier,
    section: identifier,
    sectionIndex: z.number().int().nonnegative().optional(),
  }),
  z.object({
    operation: z.literal('add-subreport'),
    name: identifier,
    sourcePath: targetPath,
    section: identifier,
  }),
  z.object({
    operation: z.literal('set-subreport-links'),
    name: identifier,
    links: z.array(z.object({ parentField: identifier, childField: identifier })).min(1),
  }),
  z.object({ operation: z.literal('set-page-setup'), setup: pageSetup }),
  z.object({
    operation: z.literal('add-text-object'),
    name: identifier,
    section: identifier,
    text: z.string().max(20_000),
  }),
  z.object({
    operation: z.literal('add-field-object'),
    name: identifier,
    section: identifier,
    field: identifier,
  }),
  z.object({ operation: z.literal('delete-object'), object: identifier }),
]);

export type EditOperation = z.infer<typeof editOperationSchema>;

/** Params for an edit session: several operations, one load, one save. */
export const editSessionSchema = z.object({
  reportPath: targetPath,
  operations: z.array(editOperationSchema).min(1).max(500),
  /**
   * Where to write the result.
   *
   * Always supplied by the engine. Even when the caller asked to edit in place, the bridge writes
   * to a temporary file and the engine promotes it, so a failure cannot leave a half-written
   * report behind.
   */
  writeToPath: targetPath,
});

export type EditSessionParams = z.infer<typeof editSessionSchema>;

/** Params for inspection and for the single-aspect list operations. */
export const inspectionSchema = z.object({
  reportPath: targetPath,
  /** Work inside this subreport instead of the main report. */
  subreport: subreportSelector,
  /** Include conditional formatting formulas, which require extra runtime calls. */
  includeConditionalFormatting: z.boolean().optional(),
});

export type InspectionParams = z.infer<typeof inspectionSchema>;

/** Params for database verification. Read-only by construction: there is no save option. */
export const verifyDatabaseSchema = z.object({
  reportPath: targetPath,
  connection: z
    .object({
      server: z.string().max(255).optional(),
      database: z.string().max(255).optional(),
      provider: z.string().max(120).optional(),
      /** Name of a connection profile resolved by the bridge, never a connection string. */
      profile: z.string().max(120).optional(),
    })
    .optional(),
});

export type VerifyDatabaseParams = z.infer<typeof verifyDatabaseSchema>;

/** Params for rendering a report to a file. */
export const exportSchema = z.object({
  reportPath: targetPath,
  format: exportFormat,
  outputPath: targetPath,
  options: runOptions,
});

export type ExportParams = z.infer<typeof exportSchema>;

/**
 * Params for operations that take only a report path.
 *
 * A named schema so every such call site validates the same shape.
 */
export const reportOnlySchema = z.object({
  reportPath: targetPath,
  subreport: subreportSelector,
});

export type ReportOnlyParams = z.infer<typeof reportOnlySchema>;

/**
 * The parameter validator for one operation.
 *
 * `undefined` means the operation has no schema, which callers must treat as a refusal rather
 * than as an unchecked pass-through. `validatedOperations()` exposes the supported set so a
 * capability report can be cross-checked against it in tests.
 */
export function paramsSchemaFor(operation: BridgeOperation): z.ZodType | undefined {
  switch (operation) {
    case 'handshake':
      return z.object({});
    case 'inspect':
    case 'get-formulas':
    case 'get-parameters':
    case 'get-tables':
      return inspectionSchema;
    case 'verify-database':
      return verifyDatabaseSchema;
    case 'export':
      return exportSchema;
    case 'edit-session':
      return editSessionSchema;
    default:
      return undefined;
  }
}

/** Operations that have a parameter schema, and therefore can be requested. */
export function validatedOperations(): readonly BridgeOperation[] {
  return BRIDGE_OPERATIONS.filter((operation) => paramsSchemaFor(operation) !== undefined);
}

/** Every operation the protocol defines but this client cannot request yet. */
export function unvalidatedOperations(): readonly BridgeOperation[] {
  return BRIDGE_OPERATIONS.filter((operation) => paramsSchemaFor(operation) === undefined);
}
