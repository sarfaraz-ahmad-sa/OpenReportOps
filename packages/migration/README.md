# @openreportops/migration

Documentation generation and migration readiness assessment.

## Documentation

`renderDocument(definition, format)` produces Markdown or JSON. Both are deterministic: the same report
always yields byte-identical output, so generated documentation can be committed and reviewed without a
spurious diff on every run. Nothing here reads the clock, and every collection is sorted.

The documents are also honest. A section is printed only when the source declared that area, so a
report whose objects were never read says so instead of printing an empty list. Parameter tables state
that default values are deliberately omitted, because a default can contain customer data.

## Migration assessment

`assessMigration(definition, target)` answers the question a team asks before committing to a rewrite:
what will not survive the move, and what can be automated?

Two rules shape the output:

1. **A blocker is a concept the target has no equivalent for**, not merely something that needs work.
   Conflating the two makes an estimate useless, so mechanical work is listed under `automatable`
   instead. A subreport is a Power BI blocker and SSRS work; physical page setup is a Power BI blocker.
2. **An unread area makes the effort `unknown`, never `low`.** If the objects were never read, the
   assessment cannot know whether a chart or a cross-tab is present, and reporting "nothing to migrate"
   would be a false assurance. The rendered document says this in as many words.

Effort is deliberately coarse — `low`, `medium`, `high`, or `unknown`. A numeric estimate would imply a
precision this analysis does not have, since it cannot know how a team's conventions map onto the
target.

Notes about the assessment itself (for example, that no target platform was supplied) are kept in
`notes`, separate from `automatable`, so a reader is never told there is work to do when the only
remark is about the request.
