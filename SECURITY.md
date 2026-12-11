# Security policy

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues,
discussions, or pull requests.**

Report privately using GitHub's
[private vulnerability reporting](https://docs.github.com/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
on this repository (Security tab → "Report a vulnerability").

Please include:

- A description of the issue and its impact.
- Steps to reproduce, or a minimal proof of concept.
- The affected version, commit, or package.
- Any suggested mitigation.

Do not include real customer report files, production connection strings, or other
sensitive data in the report. A reduced or synthetic fixture is always preferred.

## What to expect

| Stage                                          | Target                 |
| ---------------------------------------------- | ---------------------- |
| Acknowledgement of your report                 | 3 business days        |
| Initial assessment and severity triage         | 10 business days       |
| Fix or documented mitigation for high severity | 30 days where feasible |

We will credit reporters in the release notes unless you ask us not to. This is a
volunteer-maintained project: these are good-faith targets, not a contractual SLA.

## Supported versions

OpenReportOps has not had a stable release yet. Once v0.1.0 ships, security fixes
will target the latest released minor version. Pre-release and unreleased commits
are supported on a best-effort basis only.

## Scope

**In scope**

- Directory traversal or sandbox escape when reading report definitions.
- Resource-limit bypass leading to denial of service (memory or disk exhaustion).
- Disclosure of database credentials, connection strings, or file-system paths
  in output, diagnostics, or MCP tool responses.
- Execution of untrusted content extracted from a report definition.
- Overstated analysis results that could cause a user to miss a broken report —
  for example a capability flag set to `true` without a verifying test.
- Vulnerabilities in dependencies that are exploitable through OpenReportOps.

**Out of scope**

- Vulnerabilities in a third-party reporting platform, database, or AI assistant.
- The contents of a report the user chose to analyze.
- Attacks that require the attacker to already control the user's machine, the
  report file, and the configuration.
- Missing hardening that has no demonstrated security impact.
- Reports about functionality that is documented as not implemented or not
  supported (for example, parsing raw Crystal Reports `.rpt` binaries).

## Security model

The full threat model, guarantees, and explicit non-guarantees are documented in
[docs/security.md](docs/security.md). Read it before reporting, and please do not
report a documented non-goal as a vulnerability.
