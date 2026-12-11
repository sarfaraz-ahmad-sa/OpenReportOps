/**
 * Error codes the Crystal bridge can produce.
 *
 * These form the contract between the C# bridge, the TypeScript client, and the user-facing
 * report. A code is stable and machine-readable; a message is short, user-facing, and must
 * never contain a stack trace, a filesystem path, or a connection string.
 */
export const CRYSTAL_ERROR_CODES = [
  /** The bridge executable could not be found or started. */
  'ERR_BRIDGE_UNAVAILABLE',
  /** The bridge started but did not complete a handshake in time. */
  'ERR_BRIDGE_HANDSHAKE_FAILED',
  /** A response was malformed, or arrived with an unexpected id. */
  'ERR_BRIDGE_PROTOCOL',
  /** The bridge did not answer within the configured timeout. */
  'ERR_BRIDGE_TIMEOUT',
  /** The SAP Crystal Reports runtime is not installed or could not be loaded. */
  'ERR_CRYSTAL_RUNTIME_MISSING',
  /** The runtime is present but the bridge does not implement the requested operation. */
  'ERR_CRYSTAL_OPERATION_UNSUPPORTED',
  /** The report could not be opened. */
  'ERR_CRYSTAL_REPORT_OPEN_FAILED',
  /** The report could not be saved. */
  'ERR_CRYSTAL_REPORT_SAVE_FAILED',
  /** An edit was refused because an asset is still in use. */
  'ERR_CRYSTAL_ASSET_IN_USE',
  /** An edit was refused because the target does not exist. */
  'ERR_CRYSTAL_NOT_FOUND',
  /** A request failed local validation before reaching the bridge. */
  'ERR_CRYSTAL_INVALID_REQUEST',
  /** The database could not be reached during verification or table location. */
  'ERR_CRYSTAL_DATABASE',
  /** The requested export renderer is not installed. */
  'ERR_CRYSTAL_EXPORT_UNAVAILABLE',
  /** The target path is outside the permitted root. */
  'ERR_CRYSTAL_PATH_REJECTED',
] as const;

export type CrystalErrorCode = (typeof CRYSTAL_ERROR_CODES)[number];

/**
 * A failure from the Crystal bridge layer.
 *
 * Carries a code and a message that is safe to show a user or return to an MCP client. The
 * optional `hint` explains how to fix the problem; it is written by this project, not taken
 * from the bridge, so it cannot carry leaked internals.
 */
export class CrystalBridgeError extends Error {
  public readonly code: CrystalErrorCode;
  public readonly hint: string | undefined;

  public constructor(code: CrystalErrorCode, message: string, hint?: string) {
    super(message);
    this.name = 'CrystalBridgeError';
    this.code = code;
    this.hint = hint;
  }

  /** True when the failure is caused by environment rather than by the request. */
  public get isEnvironmental(): boolean {
    return (
      this.code === 'ERR_BRIDGE_UNAVAILABLE' ||
      this.code === 'ERR_BRIDGE_HANDSHAKE_FAILED' ||
      this.code === 'ERR_CRYSTAL_RUNTIME_MISSING'
    );
  }
}

/**
 * Explains what a user must install for Crystal support, given the current machine.
 *
 * Centralised so the CLI, the MCP server, and generated documentation all give the same
 * answer instead of three slightly different ones.
 */
export function crystalRuntimeGuidance(platform: string): string {
  if (platform === 'win32') {
    return 'Install SAP Crystal Reports runtime for .NET (v13, 64-bit) or SAP Crystal Reports for Visual Studio, then restart the bridge.';
  }
  return 'The SAP Crystal Reports runtime is Windows-only. Run the bridge on a Windows machine and point OPENREPORTOPS_CRYSTAL_BRIDGE at it, or export the report definition and analyze that instead.';
}
