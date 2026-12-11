#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ReportEngine } from '@openreportops/engine';
import { DEFAULT_LIMITS, withLimits, type ResourceLimits } from '@openreportops/shared';

import { createServer, SERVER_NAME, SERVER_VERSION } from './server.js';

/**
 * Process entry point for the MCP server.
 *
 * All diagnostics go to stderr. stdout carries the protocol, and a stray line there would desynchronise
 * the stream and break every subsequent request, so nothing here writes to it directly.
 */

interface Options {
  readonly root: string;
  readonly limits: ResourceLimits;
}

const HELP = `${SERVER_NAME} ${SERVER_VERSION}

An MCP server for inspecting, validating, comparing, and documenting reporting systems.

Usage:
  openreportops-mcp --root <directory> [options]

Options:
  --root <dir>              Directory the server may read. Required.
  --max-file-size <bytes>   Largest report to read (default ${DEFAULT_LIMITS.maxFileSizeBytes}).
  --max-depth <n>           Maximum directory depth for a walk (default ${DEFAULT_LIMITS.maxDepth}).
  --max-files <n>           Maximum files visited in one walk (default ${DEFAULT_LIMITS.maxFiles}).
  --help                    Show this text.

Environment:
  OPENREPORTOPS_CRYSTAL_BRIDGE   Path to the Windows Crystal Reports bridge, if installed.

Paths supplied by a client are resolved against --root and rejected if they escape it. This cannot be
disabled: a server that could be talked into reading any file would be a liability to run.`;

function parseOptions(argv: readonly string[]): Options | undefined {
  let root: string | undefined;
  const overrides: Record<string, number> = {};

  const readValue = (flag: string, index: number): string => {
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${flag} requires a value`);
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case '--root':
        root = readValue('--root', index);
        index += 1;
        break;
      case '--max-file-size':
        overrides['maxFileSizeBytes'] = Number(readValue('--max-file-size', index));
        index += 1;
        break;
      case '--max-depth':
        overrides['maxDepth'] = Number(readValue('--max-depth', index));
        index += 1;
        break;
      case '--max-files':
        overrides['maxFiles'] = Number(readValue('--max-files', index));
        index += 1;
        break;
      default:
        throw new Error(`unknown option: ${argument ?? ''}`);
    }
  }

  if (root === undefined) return undefined;

  // A non-numeric override would silently become NaN and disable the bound it was meant to tighten, so
  // it is rejected here rather than accepted and ignored.
  for (const [key, value] of Object.entries(overrides)) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be a positive number`);
  }

  return { root, limits: withLimits(overrides) };
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);

  if (argv.includes('--help') || argv.includes('-h')) {
    process.stderr.write(`${HELP}\n`);
    return 0;
  }

  let options: Options | undefined;
  try {
    options = parseOptions(argv);
  } catch (cause) {
    process.stderr.write(
      `openreportops-mcp: ${cause instanceof Error ? cause.message : 'invalid arguments'}\n`,
    );
    process.stderr.write(`${HELP}\n`);
    return 2;
  }

  if (options === undefined) {
    // A root is required, not defaulted. A server that defaulted to the working directory could expose
    // whatever happened to be there.
    process.stderr.write('openreportops-mcp: --root is required.\n');
    process.stderr.write(`${HELP}\n`);
    return 2;
  }

  const engine = new ReportEngine({ root: options.root, limits: options.limits });
  const server = createServer(engine);

  await server.connect(new StdioServerTransport());
  process.stderr.write(
    `${SERVER_NAME} ${SERVER_VERSION} listening on stdio, root ${engine.root}\n`,
  );

  return 0;
}

main()
  .then((code) => {
    if (code !== 0) process.exitCode = code;
  })
  .catch((cause: unknown) => {
    process.stderr.write(
      `openreportops-mcp: failed to start: ${cause instanceof Error ? cause.message : 'unknown error'}\n`,
    );
    process.exitCode = 4;
  });
