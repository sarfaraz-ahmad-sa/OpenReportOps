import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Workspace alias map.
 *
 * Tests resolve workspace packages straight to their TypeScript sources, so coverage reflects the code
 * under test rather than compiled output.
 *
 * What that buys depends on the project:
 *
 * - The `unit` and `security` projects import workspace packages in-process, so the aliases resolve
 *   them and those suites run on a tree with no build output.
 * - Some `integration` tests spawn the CLI and MCP server as child processes. A spawned process cannot
 *   use a bundler alias, so those suites need real compiled entrypoints — `apps/cli/dist/main.js` and
 *   `apps/mcp-server/dist/main.js`.
 *
 * From a clean checkout, run `pnpm build` before the full suite. `pnpm verify:clean` is the
 * recommended full verification command: it removes every `dist/`, runs the gate, and fails if the
 * clean step did not actually happen. Note that the aliases do not make `pnpm test` itself
 * build-free — plain `pnpm test` on an unbuilt tree fails those integration suites.
 */
const workspaceAliases: Record<string, string> = {
  '@openreportops/shared': './packages/shared/src/index.ts',
  '@openreportops/core': './packages/core/src/index.ts',
  '@openreportops/engine': './packages/engine/src/index.ts',
  '@openreportops/parsers': './packages/parsers/src/index.ts',
  '@openreportops/analyzers': './packages/analyzers/src/index.ts',
  '@openreportops/validators': './packages/validators/src/index.ts',
  '@openreportops/migration': './packages/migration/src/index.ts',
  '@openreportops/adapter-crystal-reports': './adapters/crystal-reports/src/index.ts',
  '@openreportops/adapter-sql-server': './adapters/sql-server/src/index.ts',
  '@openreportops/adapter-mysql': './adapters/mysql/src/index.ts',
  '@openreportops/adapter-postgresql': './adapters/postgresql/src/index.ts',
  '@openreportops/cli': './apps/cli/src/index.ts',
  '@openreportops/mcp-server': './apps/mcp-server/src/index.ts',
};

export const alias: Record<string, string> = Object.fromEntries(
  Object.entries(workspaceAliases).map(([name, relativePath]) => [
    name,
    fileURLToPath(new URL(relativePath, import.meta.url)),
  ]),
);

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          include: ['packages/*/src/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**'],
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'integration',
          include: [
            'apps/*/src/**/*.test.ts',
            'adapters/*/src/**/*.test.ts',
            'tests/integration/**/*.test.ts',
          ],
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'security',
          include: ['tests/security/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.ts', 'adapters/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.d.ts'],
    },
  },
});
