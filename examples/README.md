# Examples

Synthetic, redistributable sample data for documentation and tests. Every file here is
original and contains no customer data, no real server names, and no real credentials.

| File                                         | Purpose                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `report-definitions/sales-summary.json`      | A well-formed report definition with parameters, formulas, sections, a subreport, and table dependencies. |
| `report-definitions/customer-address.json`   | The subreport referenced by `sales-summary.json`.                                                         |
| `report-definitions/malformed.json`          | Intentionally truncated JSON, used to prove parsers fail loudly instead of returning partial results.     |
| `report-definitions/credentials-sample.json` | Contains a fake connection string, used by the security suite to prove credentials are never emitted.     |
| `sample-schemas/retail.schema-snapshot.json` | A credential-free schema snapshot. Note that `dbo.OrderLines.DiscountCategory` is deliberately missing.   |
| `mcp-configurations/`                        | Example MCP client configurations.                                                                        |

## Why some things are deliberately wrong

`sales-summary.json` references `dbo.OrderLines.DiscountCategory`, which the sample schema
does not define. That is intentional: it gives the validation examples and integration tests a
real missing-column finding to detect once Phase 5 lands.

## Using these files

```bash
# Planned, not implemented yet:
openreportops inspect examples/report-definitions/sales-summary.json
openreportops validate examples/report-definitions/sales-summary.json \
  --schema examples/sample-schemas/retail.schema-snapshot.json
```

## Contributing a fixture

Fixtures must be redistributable. Prefer synthetic files you wrote yourself. Do not commit
customer reports, reports with real data, server names, or vendor sample files under a
restrictive licence. See [CONTRIBUTING.md](../CONTRIBUTING.md) and
[docs/crystal-reports.md](../docs/crystal-reports.md).
