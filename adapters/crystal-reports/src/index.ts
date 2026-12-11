/**
 * Crystal Reports adapter for OpenReportOps.
 *
 * Read this before relying on this package.
 *
 * Crystal Reports `.rpt` files are a proprietary, undocumented binary container. OpenReportOps does
 * **not** parse raw `.rpt` binaries, does not reverse-engineer the format, and does not bundle,
 * wrap, or redistribute any SAP SDK component.
 *
 * Support works by talking to a small C# bridge process over stdio. The bridge runs on Windows,
 * where the licensed SAP Crystal Reports runtime can be loaded, and it reports every operation it
 * offers through a handshake. The engine derives all capability claims from that handshake, so
 * nothing is advertised that the installed bridge will not do.
 *
 * Verification status: the TypeScript side, the protocol, the capability model, and the safe-edit
 * layer are implemented and covered by tests. The C# bridge targets the documented SDK surface but
 * has **not** been executed against a licensed runtime in this repository, so every Crystal feature
 * is reported as `unverified`. See `docs/crystal-reports.md`.
 */
export * from './bridge-to-definition.js';
export * from './bridge/client.js';
export * from './bridge/errors.js';
export * from './bridge/protocol.js';
export * from './capabilities.js';
export * from './crystal-service.js';
export * from './operations/results.js';
export * from './operations/schemas.js';
export * from './rpt-adapter.js';
export * from './safe-edit.js';
