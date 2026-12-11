#!/usr/bin/env node
/**
 * OpenReportOps MCP server.
 *
 * Speaks the Model Context Protocol over stdio, so an AI assistant can inspect, validate, compare, and
 * document reporting systems through this engine rather than by guessing at file contents.
 *
 * Usage:
 *   openreportops-mcp --root <directory> [--allow-outside-... is deliberately not an option]
 *
 * The server is scoped to one root at start-up. Every path a client supplies is resolved against it and
 * rejected if it escapes, so no tool can be used to read a file the operator did not intend to expose.
 * There is no option to widen this at run time.
 *
 * Transport: stdio only. Streamable HTTP is intentionally absent: it would need an authentication and
 * authorisation model that this project has not implemented, and shipping it without one would be worse
 * than not shipping it.
 */
export * from './prompts.js';
export * from './resources.js';
export * from './server.js';
export * from './tools/contract.js';
export * from './tools/report-tools.js';
export * from './tools/validation-tools.js';
