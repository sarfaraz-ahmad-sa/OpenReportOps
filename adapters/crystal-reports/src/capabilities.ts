import type { AdapterCapabilities } from '@openreportops/core';

import type { BridgeExportFormat, BridgeHandshake, BridgeOperation } from './bridge/protocol.js';

/**
 * A user-facing Crystal Reports capability.
 *
 * Features are named after what a user wants to do, not after the bridge operation that
 * implements it, because one feature may need several operations (an edit also needs a save) and
 * one operation may serve several features.
 */
export type CrystalFeature =
  // Inspection
  | 'inspect.metadata'
  | 'inspect.tables'
  | 'inspect.fields'
  | 'inspect.formulas'
  | 'inspect.parameters'
  | 'inspect.groups'
  | 'inspect.sorts'
  | 'inspect.sections'
  | 'inspect.objects'
  | 'inspect.subreports'
  | 'inspect.conditional-formatting'
  // Verification
  | 'verify.database'
  // Editing
  | 'edit.formula'
  | 'edit.delete-formula'
  | 'edit.parameter'
  | 'edit.delete-parameter'
  | 'edit.group'
  | 'edit.sort'
  | 'edit.running-total'
  | 'edit.selection-formula'
  | 'edit.command-sql'
  | 'edit.add-table'
  | 'edit.remove-table'
  | 'edit.datasource'
  | 'edit.text'
  | 'edit.object-properties'
  | 'edit.field-format'
  | 'edit.conditional-formatting'
  | 'edit.section-properties'
  | 'edit.section'
  | 'edit.move-object'
  | 'edit.subreport'
  | 'edit.page-setup'
  | 'edit.add-object'
  | 'edit.delete-object'
  | 'edit.batch'
  // Export
  | 'export.pdf'
  | 'export.spreadsheet'
  | 'export.csv'
  | 'export.word'
  | 'export.image';

/** What a feature needs in order to work. */
interface FeatureRequirement {
  /** Operations that must all be available. */
  readonly operations: readonly BridgeOperation[];
  /** Export format that must additionally be renderable, if the feature produces a file. */
  readonly exportFormat?: BridgeExportFormat;
  /** One-sentence description shown by the CLI and in generated documentation. */
  readonly description: string;
  /**
   * Whether the feature has been executed against a real licensed runtime in this repository.
   *
   * Encoding this in data rather than in prose is what stops documentation from drifting into
   * claiming that editing is proven when it has not been tested here.
   */
  readonly verification: 'verified' | 'unverified';
}

/**
 * Feature-to-operation map.
 *
 * Every entry is `unverified` today: the bridge architecture, protocol, and TypeScript side are
 * implemented and tested, but no operation has been run against a real report and a licensed SAP
 * runtime in this environment. The engine still offers the operations — refusing outright would
 * be less useful than labelling them clearly — but every user-facing surface must say so.
 */
export const CRYSTAL_FEATURE_REQUIREMENTS: Readonly<Record<CrystalFeature, FeatureRequirement>> =
  Object.freeze({
    'inspect.metadata': {
      operations: ['inspect'],
      description: 'Report name, saved state, and table, formula, and parameter counts.',
      verification: 'unverified',
    },
    'inspect.tables': {
      operations: ['get-tables'],
      description: 'Tables, views, and SQL command objects the report reads.',
      verification: 'unverified',
    },
    'inspect.fields': {
      operations: ['inspect'],
      description: 'Database fields bound to the report.',
      verification: 'unverified',
    },
    'inspect.formulas': {
      operations: ['get-formulas'],
      description: 'Formula and SQL expression text.',
      verification: 'unverified',
    },
    'inspect.parameters': {
      operations: ['get-parameters'],
      description: 'Report parameters, their types, and their options.',
      verification: 'unverified',
    },
    'inspect.groups': {
      operations: ['inspect'],
      description: 'Group definitions and the fields they group on.',
      verification: 'unverified',
    },
    'inspect.sorts': {
      operations: ['inspect'],
      description: 'Record sort definitions.',
      verification: 'unverified',
    },
    'inspect.sections': {
      operations: ['inspect'],
      description: 'Sections and their properties.',
      verification: 'unverified',
    },
    'inspect.objects': {
      operations: ['inspect'],
      description: 'Objects with position, size, font, and bound field.',
      verification: 'unverified',
    },
    'inspect.subreports': {
      operations: ['inspect'],
      description: 'Subreports referenced by the report, and the fields they link on.',
      verification: 'unverified',
    },
    'inspect.conditional-formatting': {
      operations: ['inspect'],
      description:
        'Conditional formulas hidden inside object formatting such as suppress and colour.',
      verification: 'unverified',
    },
    'verify.database': {
      operations: ['verify-database'],
      description:
        'Check the report against its database for missing columns and changed types. Never saves.',
      verification: 'unverified',
    },
    'edit.formula': {
      operations: ['edit-session', 'set-formula'],
      description: 'Create or update a formula field.',
      verification: 'unverified',
    },
    'edit.delete-formula': {
      operations: ['edit-session', 'delete-formula'],
      description: 'Delete a formula field, guarded by a usage check.',
      verification: 'unverified',
    },
    'edit.parameter': {
      operations: ['edit-session', 'add-parameter', 'set-parameter'],
      description: 'Add or update a report parameter.',
      verification: 'unverified',
    },
    'edit.delete-parameter': {
      operations: ['edit-session', 'delete-parameter'],
      description: 'Delete a parameter, guarded by a usage check.',
      verification: 'unverified',
    },
    'edit.group': {
      operations: ['edit-session', 'add-group', 'delete-group'],
      description: 'Add or remove a group.',
      verification: 'unverified',
    },
    'edit.sort': {
      operations: ['edit-session', 'add-sort', 'delete-sort'],
      description: 'Add or remove a record sort.',
      verification: 'unverified',
    },
    'edit.running-total': {
      operations: ['edit-session', 'add-running-total', 'delete-running-total'],
      description: 'Add or remove a running total.',
      verification: 'unverified',
    },
    'edit.selection-formula': {
      operations: ['edit-session', 'set-selection-formula'],
      description: 'Set the record or group selection formula.',
      verification: 'unverified',
    },
    'edit.command-sql': {
      operations: ['edit-session', 'set-command-sql'],
      description: 'Replace the SQL of an existing command object.',
      verification: 'unverified',
    },
    'edit.add-table': {
      operations: ['edit-session', 'add-table'],
      description: 'Add a database table so its columns can be used.',
      verification: 'unverified',
    },
    'edit.remove-table': {
      operations: ['edit-session', 'remove-table'],
      description: 'Remove a table, guarded by a usage check.',
      verification: 'unverified',
    },
    'edit.datasource': {
      operations: ['edit-session', 'set-datasource'],
      description: 'Repoint tables at another server or database.',
      verification: 'unverified',
    },
    'edit.text': {
      operations: ['edit-session', 'set-text'],
      description: 'Change the text of a text object.',
      verification: 'unverified',
    },
    'edit.object-properties': {
      operations: ['edit-session', 'set-object-properties'],
      description: 'Change position, size, font, colour, or suppression of an object.',
      verification: 'unverified',
    },
    'edit.field-format': {
      operations: ['edit-session', 'set-field-format'],
      description: 'Change the number, date, or boolean format of a field.',
      verification: 'unverified',
    },
    'edit.conditional-formatting': {
      operations: ['edit-session', 'set-conditional-formula'],
      description: 'Set or clear a conditional formatting formula.',
      verification: 'unverified',
    },
    'edit.section-properties': {
      operations: ['edit-session', 'set-section-properties'],
      description: 'Change section height, suppression, or page breaks.',
      verification: 'unverified',
    },
    'edit.section': {
      operations: ['edit-session', 'add-section', 'delete-section'],
      description: 'Add or remove a section.',
      verification: 'unverified',
    },
    'edit.move-object': {
      operations: ['edit-session', 'move-object'],
      description: 'Move an object to another section.',
      verification: 'unverified',
    },
    'edit.subreport': {
      operations: ['edit-session', 'add-subreport', 'set-subreport-links'],
      description: 'Insert a subreport and link it to the parent.',
      verification: 'unverified',
    },
    'edit.page-setup': {
      operations: ['edit-session', 'set-page-setup'],
      description: 'Change paper size, orientation, and margins.',
      verification: 'unverified',
    },
    'edit.add-object': {
      operations: ['edit-session', 'add-text-object', 'add-field-object'],
      description: 'Add a text or field object.',
      verification: 'unverified',
    },
    'edit.delete-object': {
      operations: ['edit-session', 'delete-object'],
      description: 'Remove a report object.',
      verification: 'unverified',
    },
    'edit.batch': {
      operations: ['edit-session'],
      description: 'Apply several edits in one load, backup, and save.',
      verification: 'unverified',
    },
    'export.pdf': {
      operations: ['export'],
      exportFormat: 'pdf',
      description: 'Render the report to PDF.',
      verification: 'unverified',
    },
    'export.spreadsheet': {
      operations: ['export'],
      exportFormat: 'xlsx',
      description: 'Render the report to Excel.',
      verification: 'unverified',
    },
    'export.csv': {
      operations: ['export'],
      exportFormat: 'csv',
      description: 'Render the report to CSV.',
      verification: 'unverified',
    },
    'export.word': {
      operations: ['export'],
      exportFormat: 'docx',
      description: 'Render the report to Word.',
      verification: 'unverified',
    },
    'export.image': {
      operations: ['export'],
      exportFormat: 'png',
      description: 'Render pages to images for visual inspection.',
      verification: 'unverified',
    },
  });

/** Every feature, in a stable order suitable for documentation. */
export const CRYSTAL_FEATURES: readonly CrystalFeature[] = Object.freeze(
  (Object.keys(CRYSTAL_FEATURE_REQUIREMENTS) as CrystalFeature[]).sort(),
);

/** Why a feature is or is not available. */
export type CrystalFeatureStatus =
  /** The bridge implements it and the runtime prerequisites are present. */
  | 'available'
  /** The bridge is running but does not implement it. */
  | 'unsupported'
  /** The Crystal runtime is not installed, so nothing needing it can work. */
  | 'runtime-missing'
  /** The bridge could not be reached at all. */
  | 'bridge-unavailable';

/** One feature's resolved state. */
export interface CrystalFeatureState {
  readonly feature: CrystalFeature;
  readonly status: CrystalFeatureStatus;
  readonly description: string;
  readonly verification: FeatureRequirement['verification'];
}

/** The resolved capability picture, plus the handshake it was derived from. */
export interface CrystalCapabilityReport {
  readonly status: CrystalFeatureStatus;
  readonly features: readonly CrystalFeatureState[];
  readonly handshake?: BridgeHandshake;
  /** Guidance shown when the runtime or bridge is missing. */
  readonly guidance?: string;
}

/**
 * Resolves what Crystal support is actually available.
 *
 * Capabilities come from the bridge's own handshake rather than from a static list, so the engine
 * cannot advertise an operation the installed bridge will refuse. When the bridge cannot be
 * reached, every feature is reported as `bridge-unavailable` rather than optimistically assumed
 * to work.
 */
export function resolveCrystalCapabilities(
  handshake: BridgeHandshake | undefined,
  guidance?: string,
): CrystalCapabilityReport {
  const status: CrystalFeatureStatus =
    handshake === undefined
      ? 'bridge-unavailable'
      : handshake.runtimeAvailable
        ? 'available'
        : 'runtime-missing';

  const features = CRYSTAL_FEATURES.map((feature): CrystalFeatureState => ({
    feature,
    status: resolveFeatureStatus(CRYSTAL_FEATURE_REQUIREMENTS[feature], handshake),
    description: CRYSTAL_FEATURE_REQUIREMENTS[feature].description,
    verification: CRYSTAL_FEATURE_REQUIREMENTS[feature].verification,
  }));

  return {
    status,
    features,
    ...(handshake === undefined ? {} : { handshake }),
    ...(guidance === undefined ? {} : { guidance }),
  };
}

function resolveFeatureStatus(
  requirement: FeatureRequirement,
  handshake: BridgeHandshake | undefined,
): CrystalFeatureStatus {
  if (handshake === undefined) return 'bridge-unavailable';
  if (!handshake.runtimeAvailable) return 'runtime-missing';
  if (requirement.operations.some((operation) => !handshake.operations.includes(operation))) {
    return 'unsupported';
  }

  // An export feature additionally needs its renderer. A bridge that implements `export` but
  // cannot render PDF must not be reported as able to produce a PDF.
  if (requirement.exportFormat !== undefined) {
    const marker = `renderer:${requirement.exportFormat}=unavailable`;
    if (handshake.notes.includes(marker)) return 'unsupported';
  }

  return 'available';
}

/**
 * Maps the Crystal capability picture onto host-neutral `AdapterCapabilities` flags.
 *
 * Used by the report adapter so a document produced on a machine without a runtime cannot claim
 * that a runtime would have extracted more than it did.
 */
export function toAdapterCapabilities(report: CrystalCapabilityReport): AdapterCapabilities {
  const available = (feature: CrystalFeature): boolean =>
    report.features.find((entry) => entry.feature === feature)?.status === 'available';

  return {
    metadata: available('inspect.metadata'),
    fields: available('inspect.fields'),
    parameters: available('inspect.parameters'),
    formulas: available('inspect.formulas'),
    sections: available('inspect.sections'),
    subreports: available('inspect.subreports'),
    dataSources: available('inspect.tables'),
    dependencies: available('inspect.tables') && available('inspect.fields'),
  };
}

/** Whether any capability beyond the trivial rejects are available. */
export function hasUsableCrystalSupport(report: CrystalCapabilityReport): boolean {
  return report.status === 'available';
}
