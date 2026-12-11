# @openreportops/validators

Validation of a report definition against a database schema snapshot.

Everything here is a pure function of a definition plus, optionally, a snapshot. No connection is
opened, so validation is deterministic, fast, and safe to run on every commit.

## The governing rule

**A result never overstates what it checked.**

`ValidationScope` records which checks actually ran. With no snapshot, `checkedMissingTables` and
`checkedMissingColumns` are `false`, so "no errors" can never be misread as "the database was
verified". This is the same principle as the parser's coverage flags, applied to validation.

## Checks

| Check                                               | Needs a schema | Severity |
| --------------------------------------------------- | -------------- | -------- |
| A referenced formula is not defined                 | no             | error    |
| A referenced parameter is not declared              | no             | error    |
| A subreport target is not declared                  | no             | warning  |
| An object is bound to something undefined           | no             | warning  |
| An object is placed in an undeclared section        | no             | warning  |
| A section renders an unknown name                   | no             | info     |
| A declared subreport is never placed                | no             | info     |
| A referenced table does not exist                   | yes            | error    |
| A referenced column does not exist in its table     | yes            | error    |
| A table name is ambiguous across schemas            | yes            | error    |
| A data type categorically disagrees with the schema | opt-in         | warning  |
| A parameter nothing uses                            | n/a            | info     |

## Design decisions worth knowing

- **A missing column is an error; an unknown section field is `info`.** An unknown name in a section is
  usually an aggregate rendering such as `SumOfNetTotal` or a typo, and reporting either as an error
  would train people to ignore errors.
- **An ambiguous bare table name is an error, not a guess.** When two schemas both contain `Orders`, a
  report that writes `Orders` is told to qualify it rather than silently checked against whichever came
  first.
- **A data type mismatch is opt-in.** A report's notion of a type is coarse — `number` maps to a dozen
  SQL types — so a mismatch is frequently a false positive. When enabled, only a categorical
  disagreement is reported, and the hint acknowledges that a formula may be handling the conversion.
- **Diagnostics are ordered by severity, then code.** Two runs produce byte-identical output.
- **A missing-column hint lists available columns.** It turns a dead end into something a user can act
  on.

## Not verified here

The schema-backed checks follow the documented catalogue schema and are tested against synthetic
snapshots. They have not been exercised against a live database in this repository.
