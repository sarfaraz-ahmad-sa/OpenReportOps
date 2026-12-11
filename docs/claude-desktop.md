# Claude Desktop

Claude Desktop reads MCP servers from a JSON configuration file. There is no command-line registration, so
you edit the file directly.

## Where the file is

| Platform | Path                                                              |
| -------- | ----------------------------------------------------------------- |
| macOS    | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows  | `%APPDATA%\Claude\claude_desktop_config.json`                     |
| Linux    | `~/.config/Claude/claude_desktop_config.json`                     |

If it does not exist, create it.

## Configuration

```json
{
  "mcpServers": {
    "openreportops": {
      "command": "npx",
      "args": ["-y", "@openreportops/mcp-server", "--root", "/absolute/path/to/your/reports"]
    }
  }
}
```

Two details matter:

- **`--root` must be absolute.** Claude Desktop does not start the server in any directory you control, so a
  relative path would resolve somewhere unexpected — or be refused.
- **No credentials belong in this file.** OpenReportOps never needs one. If you are adding a password here to
  make something work, the design is being used wrongly: a schema snapshot is captured separately by the CLI
  and passed to the server as data.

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
        "/absolute/path/to/your/reports"
      ]
    }
  }
}
```

Use an absolute path to `main.js`: Claude Desktop will not resolve a relative one against your shell's
working directory.

## Apply the change

Quit Claude Desktop completely and reopen it. A window reload is not enough — the MCP configuration is read
at start-up.

Then check the tools icon in a conversation; `openreportops` should be listed with twenty tools.

## Verify it works

Ask something specific:

```text
List the reports under my analysis root, then inspect the first one and tell me which database tables it
depends on.
```

If the server is reachable, Claude will call `report_inventory` then `report_inspect`. If it is not, the
tools list will be missing or the call will fail with a transport error — check the paths first.

## Troubleshooting

**The tools list does not show openreportops.** The configuration was not read: check the file path for your
platform, and confirm the JSON is valid (`python3 -m json.tool < claude_desktop_config.json`). A trailing
comma or a comment is enough to make Claude Desktop ignore the whole file.

**Tools appear but every call fails.** Run the command by hand from a terminal:

```bash
npx -y @openreportops/mcp-server --root /absolute/path/to/your/reports --help
```

If that fails, the message will say why. The most common cause is a `--root` that does not exist.

**`ERR_PATH_REJECTED`.** The path you asked about is outside `--root`. Paths given to a tool are relative to
the root, not to your home directory.

**Nothing happens at all.** On macOS, Claude Desktop may need the Node binary on `PATH` as seen by a
GUI application, which differs from your terminal's `PATH`. Using an absolute path to `node` in `command`
resolves it.
