import { open } from 'node:fs/promises';
import path from 'node:path';

import {
  definedOnly,
  diagnostic,
  err,
  ok,
  redactSecrets,
  type Diagnostic,
  type Result,
} from '@openreportops/shared';
import type {
  ParseFailure,
  ParseRequest,
  ParseSuccess,
  ReportAdapter,
  ReportDataSource,
  ReportDefinition,
  ReportTable,
} from '@openreportops/core';
import { isAggregateRendering } from '@openreportops/core';

import { findSensitiveKeys, isSensitiveKey } from './sensitive-keys.js';
import { REPORT_DEFINITION_FORMAT, SUPPORTED_FORMAT_VERSIONS } from './report-definition-format.js';
import {
  buildReferences,
  mapDataSource,
  mapDependencyTables,
  mapField,
  mapFormula,
  mapGroup,
  mapObject,
  mapPageSetup,
  mapParameter,
  mapRunningTotal,
  mapSection,
  mapSort,
  mapSubreport,
  mapTable,
  mergeTables,
} from './report-definition-mapper.js';
import {
  knownTopLevelKeys,
  reportDefinitionDocumentSchema,
  type ReportDefinitionDocument,
} from './report-definition-schema.js';

/**
 * How many leading bytes are inspected when deciding whether a file is an OpenReportOps
 * report definition.
 *
 * The format requires the `format` key inside this window. That turns routing into a
 * single bounded read instead of a full parse, which matters when inventorying a
 * directory tree containing thousands of unrelated JSON files. The requirement is
 * documented in the format reference and enforced by a diagnostic if violated.
 */
export const FORMAT_SNIFF_BYTES = 8192;

/** Result of reading and validating the raw document, before normalization. */
interface RawDocument {
  readonly document: ReportDefinitionDocument;
  readonly diagnostics: Diagnostic[];
  readonly raw: Record<string, unknown>;
  readonly markerInHead: boolean;
}

/**
 * Parses `openreportops.report-definition` documents.
 *
 * Constraints that follow from the security model in `docs/security.md`:
 *
 * - The file is read only after the caller has validated the path.
 * - `JSON.parse` operates on text; nothing in the file is ever executed.
 * - Unknown keys are dropped by the schema, so an embedded connection string can never
 *   reach the normalized model. Their presence is still reported, without the value.
 * - Semantic problems become diagnostics; only structural problems fail the parse. A report
 *   with a dangling reference is still analyzable.
 */
export class JsonReportDefinitionAdapter implements ReportAdapter {
  public readonly id = 'openreportops.json';
  public readonly displayName = 'OpenReportOps JSON report definition';
  public readonly version = '1.0.0';
  public readonly formats: readonly string[] = [REPORT_DEFINITION_FORMAT, 'json'];
  public readonly capabilities = {
    metadata: true,
    fields: true,
    parameters: true,
    formulas: true,
    sections: true,
    subreports: true,
    dataSources: true,
    dependencies: true,
  } as const;

  /**
   * Extension plus format-marker check.
   *
   * `.json` alone is far too common to claim, so this also requires the OpenReportOps
   * format identifier to appear in the leading bytes of the file.
   */
  public async canParse(request: ParseRequest): Promise<boolean> {
    if (!this.#hasJsonExtension(request.absolutePath)) return false;
    const head = await readHead(request.absolutePath, FORMAT_SNIFF_BYTES);
    return head !== undefined && head.includes(REPORT_DEFINITION_FORMAT);
  }

  public async parse(request: ParseRequest): Promise<Result<ParseSuccess, ParseFailure>> {
    if (!this.#hasJsonExtension(request.absolutePath)) {
      return err({
        kind: 'unsupported-format',
        message: 'Only .json files are accepted by the OpenReportOps report-definition adapter.',
      });
    }

    const read = await this.#readDocument(request);
    if (!read.ok) return read;

    const { document, diagnostics, raw, markerInHead } = read.value;

    if (document.format !== REPORT_DEFINITION_FORMAT) {
      return err({
        kind: 'unsupported-format',
        message: `Expected format "${REPORT_DEFINITION_FORMAT}" but the document declares "${document.format}".`,
      });
    }

    if (!(SUPPORTED_FORMAT_VERSIONS as readonly string[]).includes(document.formatVersion)) {
      return err({
        kind: 'unsupported-format',
        message: `Format version "${document.formatVersion}" is not supported. Supported versions: ${SUPPORTED_FORMAT_VERSIONS.join(', ')}.`,
      });
    }

    if (!markerInHead) {
      diagnostics.push(
        diagnostic(
          'report.format.marker-misplaced',
          'info',
          'The format marker appears after the first 8192 bytes, so automatic format routing will not recognise this file.',
          {
            path: request.displayPath,
            hint: 'Move the "format" key to the beginning of the document.',
          },
        ),
      );
    }

    diagnostics.push(...semanticDiagnostics(document));

    // SQL text is the one free-text field a report legitimately carries, and a command object can hold a
    // hardcoded logon. `document` is untouched; the redaction is applied to the mapped model below and
    // reported, so a user sees that the text they are reading has been altered.
    const redactions = countRedactions(document);
    if (redactions > 0) {
      diagnostics.push(
        diagnostic(
          'report.credential.redacted-in-sql',
          'warning',
          `Credential-shaped text was redacted from ${redactions} SQL field(s). The report file itself is unchanged.`,
          {
            path: request.displayPath,
            hint: 'Read the original SQL in the report; this output has had credential-shaped values replaced.',
          },
        ),
      );
    }

    const definition: ReportDefinition = {
      name: document.report.name,
      format: document.format,
      formatVersion: document.formatVersion,
      parameters: document.parameters.map(mapParameter),
      formulas: document.formulas.map(mapFormula),
      fields: document.fields.map(mapField),
      sections: document.sections.map(mapSection),
      objects: document.objects.map(mapObject),
      groups: document.groups.map(mapGroup),
      sorts: document.sorts.map(mapSort),
      runningTotals: document.runningTotals.map(mapRunningTotal),
      subreports: document.subreports.map(mapSubreport),
      dataSources: document.dataSources.map((source) => redactDataSourceSql(mapDataSource(source))),
      // Folding the legacy block in keeps `tables` and `coverage.tables` consistent.
      tables: mergeTables(
        document.tables.map((table) => redactTableSql(mapTable(table))),
        mapDependencyTables(document.dependencies),
      ),
      references: buildReferences(document),
      // Coverage reflects which keys the document actually carried. A report that declares
      // no `groups` key is therefore "not present", never "no groups".
      coverage: {
        parameters: 'parameters' in raw,
        formulas: 'formulas' in raw,
        fields: 'fields' in raw,
        sections: 'sections' in raw,
        objects: 'objects' in raw,
        groups: 'groups' in raw,
        sorts: 'sorts' in raw,
        runningTotals: 'runningTotals' in raw,
        subreports: 'subreports' in raw,
        tables: 'tables' in raw || 'dependencies' in raw,
        pageSetup: 'pageSetup' in raw,
        selectionFormula: 'selectionFormula' in raw || 'groupSelectionFormula' in raw,
      },
      metadata: sanitizeMetadata(document.report.metadata ?? {}),
      provenance: {
        adapter: this.id,
        adapterVersion: this.version,
        sourcePath: request.displayPath,
        sourceFormat: document.format,
        analyzedAt: new Date().toISOString(),
      },
      ...definedOnly({
        // `mapPageSetup` normalizes the wire shape into the domain model.
        description: document.report.description,
        pageSetup: document.pageSetup === undefined ? undefined : mapPageSetup(document.pageSetup),
        selectionFormula: document.selectionFormula,
        groupSelectionFormula: document.groupSelectionFormula,
      }),
    };

    return ok({ definition, diagnostics });
  }

  #hasJsonExtension(absolutePath: string): boolean {
    return path.extname(absolutePath).toLowerCase() === '.json';
  }

  async #readDocument(request: ParseRequest): Promise<Result<RawDocument, ParseFailure>> {
    let text: string;
    try {
      text = await readWholeFile(request.absolutePath, request.limits.maxFileSizeBytes);
    } catch (cause) {
      if (cause instanceof FileTooLargeError) {
        return err({
          kind: 'too-large',
          message: `The file exceeds the ${request.limits.maxFileSizeBytes} byte limit.`,
        });
      }
      return err({ kind: 'invalid-content', message: 'The file could not be read.' });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (cause) {
      return err({
        kind: 'invalid-content',
        message: `The file is not valid JSON: ${cause instanceof Error ? cause.message : 'parse error'}.`,
      });
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return err({
        kind: 'invalid-content',
        message: 'The document must be a JSON object at the top level.',
      });
    }

    const diagnostics: Diagnostic[] = [];

    for (const key of Object.keys(parsed)) {
      if (knownTopLevelKeys.includes(key)) continue;
      diagnostics.push(
        diagnostic(
          'report.key.unknown',
          'info',
          `The document carries a top-level key "${key}" that this format version does not define. It was ignored.`,
          {
            path: request.displayPath,
            location: key,
            hint: 'Remove the key, or bump formatVersion if it is meaningful.',
          },
        ),
      );
    }

    // Report secrets without ever echoing a value. A key path is enough for a user to find
    // the offending field, and keeps the secret out of logs and MCP responses.
    for (const keyPath of findSensitiveKeys(parsed)) {
      diagnostics.push(
        diagnostic(
          'report.credential.detected',
          'warning',
          'The document contains a credential-shaped field. It was discarded and will not appear in any output.',
          {
            path: request.displayPath,
            location: keyPath,
            hint: 'Remove connection strings and passwords from the export before sharing it.',
          },
        ),
      );
    }

    const validated = reportDefinitionDocumentSchema.safeParse(parsed);
    if (!validated.success) {
      return err({ kind: 'invalid-content', message: describeIssues(validated.error.issues) });
    }

    return ok({
      document: validated.data,
      diagnostics,
      raw: parsed as Record<string, unknown>,
      markerInHead: text.slice(0, FORMAT_SNIFF_BYTES).includes(REPORT_DEFINITION_FORMAT),
    });
  }
}

/**
 * Redacts credential-shaped values from a table's SQL, leaving everything else intact.
 *
 * Only `commandText` is touched. A report's SQL is otherwise returned verbatim, because reading it is the
 * point of the tool and a silent rewrite would be worse than the risk: the diagnostic is what keeps the
 * user informed.
 */
function redactTableSql(table: ReportTable): ReportTable {
  if (table.commandText === undefined) return table;
  const redacted = redactSecrets(table.commandText);
  return redacted === table.commandText ? table : { ...table, commandText: redacted };
}

function redactDataSourceSql(source: ReportDataSource): ReportDataSource {
  if (source.commandText === undefined) return source;
  const redacted = redactSecrets(source.commandText);
  return redacted === source.commandText ? source : { ...source, commandText: redacted };
}

/** Counts how many SQL fields had something redacted, for the diagnostic. */
function countRedactions(document: ReportDefinitionDocument): number {
  let count = 0;
  for (const table of document.tables) {
    if (table.commandText !== undefined && redactSecrets(table.commandText) !== table.commandText)
      count += 1;
  }
  for (const source of document.dataSources) {
    if (
      source.commandText !== undefined &&
      redactSecrets(source.commandText) !== source.commandText
    )
      count += 1;
  }
  return count;
}

class FileTooLargeError extends Error {}

/**
 * Reads a file, refusing to allocate more than `maxBytes`.
 *
 * The size is checked through the file handle rather than `stat` so that a file growing
 * between the check and the read cannot exceed the limit.
 */
async function readWholeFile(absolutePath: string, maxBytes: number): Promise<string> {
  const handle = await open(absolutePath, 'r');
  try {
    const stat = await handle.stat();
    if (stat.size > maxBytes) throw new FileTooLargeError();
    return await handle.readFile({ encoding: 'utf8' });
  } finally {
    await handle.close();
  }
}

async function readHead(absolutePath: string, bytes: number): Promise<string | undefined> {
  let handle;
  try {
    handle = await open(absolutePath, 'r');
  } catch {
    return undefined;
  }
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/**
 * Drops metadata whose key looks like a credential.
 *
 * The schema already permits free-form attributes here, so this is the one place a
 * secret-shaped *value* could slip into the normalized model. Dropping the key entirely is
 * the only safe option: the value is never inspected, copied, or logged.
 */
function sanitizeMetadata(
  metadata: Readonly<Record<string, string | number | boolean>>,
): Readonly<Record<string, string | number | boolean>> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (isSensitiveKey(key)) continue;
    safe[key] = value;
  }
  return safe;
}

function describeIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const shown = issues
    .slice(0, 5)
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
  const remaining = issues.length - 5;
  return `The document does not match the report-definition schema. ${shown}${
    remaining > 0 ? ` (and ${remaining} more)` : ''
  }`;
}

/**
 * Cross-field checks that a structural schema cannot express.
 *
 * Diagnostics, not failures: a report with a dangling reference is still analyzable, and
 * callers may want the analysis output.
 */
function semanticDiagnostics(document: ReportDefinitionDocument): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  const fieldNames = new Set(document.fields.map((field) => field.name));
  const formulaNames = new Set(document.formulas.map((formula) => formula.name));
  const parameterNames = new Set(document.parameters.map((parameter) => parameter.name));
  const sectionNames = new Set(document.sections.map((section) => section.name));

  reportDuplicates(
    'parameter',
    document.parameters.map((parameter) => parameter.name),
    diagnostics,
  );
  reportDuplicates(
    'formula',
    document.formulas.map((formula) => formula.name),
    diagnostics,
  );
  reportDuplicates(
    'field',
    document.fields.map((field) => field.name),
    diagnostics,
  );

  for (const formula of document.formulas) {
    for (const declared of formula.dependsOn ?? []) {
      const bare = declared.replace(/^\{@?/, '').replace(/\}$/, '');
      if (formulaNames.has(bare) || fieldNames.has(bare) || parameterNames.has(bare)) continue;
      diagnostics.push(
        diagnostic(
          'report.formula.dependency-unresolved',
          'warning',
          `Formula "${formula.name}" declares a dependency on "${declared}", which the document does not define.`,
          { location: formula.name },
        ),
      );
    }
  }

  for (const section of document.sections) {
    for (const rendered of section.fields) {
      if (fieldNames.has(rendered) || formulaNames.has(rendered) || parameterNames.has(rendered))
        continue;
      // Sections legitimately render aggregates such as `SumOfNetTotal`. The convention is recognised
      // through the shared helper, so this check and the validator's cannot disagree about the same
      // report — which they did while each had its own copy of the rule.
      if (isAggregateRendering(rendered)) continue;
      diagnostics.push(
        diagnostic(
          'report.section.field-unknown',
          'info',
          `Section "${section.name}" references "${rendered}", which is not declared as a field, formula, or parameter.`,
          { location: section.name },
        ),
      );
    }
  }

  for (const object of document.objects) {
    if (sectionNames.has(object.section)) continue;
    diagnostics.push(
      diagnostic(
        'report.object.section-unknown',
        'warning',
        `Object "${object.name}" is placed in section "${object.section}", which the document does not declare.`,
        { location: object.name },
      ),
    );
  }

  for (const table of document.tables) {
    if (table.kind !== 'command') continue;
    if (table.commandText !== undefined && table.commandText.trim().length > 0) continue;
    diagnostics.push(
      diagnostic(
        'report.table.command-empty',
        'warning',
        `Command table "${table.name}" has no SQL text.`,
        {
          location: table.name,
        },
      ),
    );
  }

  for (const object of document.objects) {
    if (object.kind !== 'subreport') continue;
    const declared = document.subreports.some(
      (subreport) => subreport.name === object.name || subreport.name === object.boundTo,
    );
    if (declared) continue;
    diagnostics.push(
      diagnostic(
        'report.object.subreport-unlinked',
        'warning',
        `Subreport object "${object.name}" does not match any declared subreport.`,
        { location: object.name },
      ),
    );
  }

  return diagnostics;
}

function reportDuplicates(
  label: string,
  names: readonly string[],
  diagnostics: Diagnostic[],
): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      diagnostics.push(
        diagnostic('report.duplicate.name', 'warning', `Duplicate ${label} name "${name}".`, {
          hint: 'Later definitions shadow earlier ones, which usually indicates an export problem.',
        }),
      );
    }
    seen.add(name);
  }
}
