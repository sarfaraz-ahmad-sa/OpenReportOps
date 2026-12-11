# @openreportops/validators

Validation of report definitions against database schema snapshots: missing tables, missing
columns, unresolved references, and dependency cycles.

`ValidationScope` exists so a validation run can state exactly what it checked. A result must
never imply a column check happened when no schema snapshot was supplied. Implementation is
Phase 5.

**Status: contracts only — no validation is implemented yet.**
