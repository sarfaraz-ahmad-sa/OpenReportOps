# Cursor

Cursor reads MCP servers from a project file or a global configuration.

## Project configuration

Create `.cursor/mcp.json` in the project root:

```json
{
  "mcpServers": {
    "openreportops": {
      "command": "npx",
      "args": ["-y", "@openreportops/mcp-server", "--root", "./reports"]
    }
  }
}
```

Cursor starts the server with the project root as its working directory, so a relative `--root` resolves
against the project. If your reports live elsewhere, use an absolute path: a relative one that resolves
outside the project would be refused anyway, and an explicit path makes that obvious.

## Global configuration

Add the same `mcpServers` block to `~/.cursor/mcp.json` to make the server available in every project. Use an
absolute `--root` there, since a relative one would resolve differently per project.

## Installing from source

```bash
git clone https://github.com/sarfaraz-ahmad-sa/OpenReportOps.git
cd OpenReportOps && pnpm install && pnpm build
```

```json
{
  "mcpServers": {
    "openreportops": {
      "command": "node",
      "args": [
        "/absolute/path/to/openreportops/apps/mcp-server/dist/main.js",
        "--root",
        "./reports"
      ]
    }
  }
}
```

## Confirm it loaded

Open Cursor's MCP settings panel. `openreportops` should appear as connected with twenty tools. If it shows as
failed, the panel usually surfaces the server's stderr, which is where the reason will be.

## Example prompts

```text
Inventory ./reports and tell me which reports depend on dbo.Customers.
```

```text
Compare before.json and after.json in ./reports and explain anything that would change the numbers a user
sees.
```

```text
Assess ./reports/production-summary.json for a Power BI migration and give me an ordered plan.
```

## Read-only by design

Every tool is read-only and confined to `--root`. Nothing writes to a report, and no database connection is
opened: verification compares against a schema snapshot you capture separately with the CLI. That means it is
safe to leave the server configured while you work, and safe to ask it about a production report.

The one caveat worth knowing: a tool result states which areas it actually read and which checks it actually
ran. If a summary reads more confidently than those fields support, ask which tool produced it.
