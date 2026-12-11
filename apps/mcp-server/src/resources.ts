import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ReportEngine } from '@openreportops/engine';

/**
 * MCP resources: context a client can read without calling a tool.
 *
 * Resources are URIs rather than paths, on purpose. A resource URI is a name the server resolves, so a
 * client cannot use a resource to probe the file system: there is no URI shape that accepts an arbitrary
 * path. That is the whole reason the two are separated here.
 *
 * These three are the ones a client genuinely benefits from having up front, because they change how a
 * tool result should be read: capabilities says what is available, limits says how far the server will
 * go, and formats says why a file might be refused.
 */

/** Static resource URIs this server exposes. */
export const RESOURCE_URIS = Object.freeze({
  capabilities: 'openreportops://capabilities',
  limits: 'openreportops://limits',
  formats: 'openreportops://formats',
});

export function registerResources(server: McpServer, engine: ReportEngine): void {
  server.registerResource(
    'capabilities',
    RESOURCE_URIS.capabilities,
    {
      title: 'Adapter capabilities',
      description:
        'The adapters this server has loaded and the capability flags each one declares. A flag of false means the area is not extracted for that format, not that the report lacks it.',
      mimeType: 'application/json',
    },
    (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              adapters: engine.adapters.map((adapter) => ({
                id: adapter.id,
                displayName: adapter.displayName,
                version: adapter.version,
                formats: adapter.formats,
                capabilities: adapter.capabilities,
              })),
              note: 'A capability flag of false means OpenReportOps does not extract that area for this format. It never means the area is absent from the report.',
            },
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerResource(
    'limits',
    RESOURCE_URIS.limits,
    {
      title: 'Resource limits',
      description:
        'The bounds this server enforces on every operation. Exceeding one produces a clear failure rather than a partial result.',
      mimeType: 'application/json',
    },
    (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              limits: engine.limits,
              note: 'A limit that is hit is reported as a failure, never as a silently truncated result.',
            },
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerResource(
    'formats',
    RESOURCE_URIS.formats,
    {
      title: 'Known formats',
      description:
        'Formats OpenReportOps recognises, including ones it deliberately does not parse, so a refusal can be explained rather than guessed at.',
      mimeType: 'application/json',
    },
    (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              adapters: engine.adapters.map((adapter) => ({
                id: adapter.id,
                formats: adapter.formats,
              })),
              unsupported: [
                {
                  format: 'crystal-reports.rpt',
                  reason:
                    'Crystal Reports .rpt is a proprietary binary container. OpenReportOps does not parse it. Export the report definition instead, or run the Windows bridge with a licensed SAP runtime installed.',
                },
              ],
            },
            null,
            2,
          ),
        },
      ],
    }),
  );
}
