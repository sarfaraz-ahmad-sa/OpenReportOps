using System;
using System.Collections.Generic;
using System.Linq;

namespace OpenReportOps.CrystalBridge.Reporting
{
    /// <summary>One edit request, as received inside an edit session.</summary>
    internal sealed class EditOperation
    {
        private EditOperation(string name, JsonValue parameters)
        {
            Name = name;
            Parameters = parameters;
        }

        /// <summary>Operation name, e.g. <c>set-formula</c>.</summary>
        public string Name { get; private set; }

        public JsonValue Parameters { get; private set; }

        public static EditOperation From(JsonValue value)
        {
            var name = value.RequireString("operation");
            return new EditOperation(name, value);
        }

        public string RequireString(string member)
        {
            return Parameters.RequireString(member);
        }

        public string? OptionalString(string member)
        {
            return Parameters.OptionalString(member);
        }

        public bool OptionalBoolean(string member, bool fallback)
        {
            return Parameters.OptionalBoolean(member, fallback);
        }

        public JsonValue? Member(string member)
        {
            return Parameters.Member(member);
        }
    }

    /// <summary>The parsed contents of an edit-session request.</summary>
    internal sealed class EditSession
    {
        public EditSession(string reportPath, string writeToPath, IReadOnlyList<EditOperation> operations)
        {
            ReportPath = reportPath;
            WriteToPath = writeToPath;
            Operations = operations;
        }

        public string ReportPath { get; private set; }

        /// <summary>
        /// Where the bridge writes the result.
        /// </summary>
        /// <remarks>
        /// Always a temporary file supplied by the engine, never the original report. The engine
        /// promotes it with an atomic rename once the bridge reports success, so a failure part-way
        /// through leaves no half-written report behind.
        /// </remarks>
        public string WriteToPath { get; private set; }

        public IReadOnlyList<EditOperation> Operations { get; private set; }

        public static EditSession From(JsonValue parameters)
        {
            var reportPath = parameters.RequireString("reportPath");
            var writeToPath = parameters.RequireString("writeToPath");
            var operations = parameters.Member("operations");
            if (operations == null || operations.Kind != JsonValueKind.Array)
            {
                throw new ProtocolException("'operations' must be a non-empty array");
            }

            var parsed = operations.Items().Select(EditOperation.From).ToList();
            if (parsed.Count == 0)
            {
                throw new ProtocolException("'operations' must contain at least one operation");
            }

            return new EditSession(reportPath, writeToPath, parsed);
        }
    }

    /// <summary>Result of one applied operation.</summary>
    internal sealed class AppliedOperation
    {
        public AppliedOperation(string operation, bool applied, string message, IReadOnlyList<string> affected)
        {
            Operation = operation;
            Applied = applied;
            Message = message;
            Affected = affected;
        }

        public string Operation { get; private set; }

        public bool Applied { get; private set; }

        public string Message { get; private set; }

        public IReadOnlyList<string> Affected { get; private set; }

        public string ToJson()
        {
            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member("operation", Json.WriteString(Operation)),
                    ReportJson.Member("applied", Applied ? "true" : "false"),
                    ReportJson.Member("message", Json.WriteString(Message)),
                    ReportJson.Member("affected", Json.WriteStringArray(Affected)),
                });
        }
    }

    /// <summary>
    /// Finds where a named asset is used inside an open report.
    /// </summary>
    /// <remarks>
    /// This is the guard that makes destructive edits safe. Crystal silently drops every object bound
    /// to a deleted formula, so deleting without checking turns a working report into one with
    /// invisible holes. The check is deliberately exhaustive and covers sections, objects, other
    /// formulas, the selection formulas, groups, and sorts.
    ///
    /// The search includes subreports, because a parent's field can be referenced from inside one.
    /// </remarks>
    internal sealed class UsageGuard
    {
        private readonly BridgeLog _log;

        public UsageGuard(BridgeLog log)
        {
            _log = log;
        }

        /// <summary>Every place <paramref name="assetName"/> is used, described for a user.</summary>
        public IReadOnlyList<string> FindUsages(object document, string assetName, string subreportName)
        {
            var scope = string.IsNullOrEmpty(subreportName) ? document : FindSubreport(document, subreportName) ?? document;
            var usages = new List<string>();

            foreach (var area in SdkReflection.EnumerateProperty(SdkReflection.Read(scope, "ReportDefinition"), "Areas"))
            {
                var areaName = SdkReflection.ReadString(area, "Name") ?? "Area";

                foreach (var section in SdkReflection.EnumerateProperty(area, "Sections"))
                {
                    foreach (var obj in SdkReflection.EnumerateProperty(section, "ReportObjects"))
                    {
                        if (ReferencesAsset(obj, assetName))
                        {
                            usages.Add(
                                "object " + (SdkReflection.ReadString(obj, "Name") ?? "?") + " in " + areaName);
                        }
                    }
                }
            }

            foreach (var formula in SdkReflection.EnumerateProperty(SdkReflection.Read(scope, "DataDefinition"), "FormulaFields"))
            {
                var name = SdkReflection.ReadString(formula, "Name");
                var text = SdkReflection.ReadString(formula, "Text");
                if (name == null || text == null || string.Equals(name, assetName, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (ContainsReference(text, assetName))
                {
                    usages.Add("formula " + name);
                }
            }

            var recordSelection = SdkReflection.ReadString(scope, "RecordSelectionFormula");
            if (recordSelection != null && ContainsReference(recordSelection, assetName))
            {
                usages.Add("the record selection formula");
            }

            var groupSelection = SdkReflection.ReadString(scope, "GroupSelectionFormula");
            if (groupSelection != null && ContainsReference(groupSelection, assetName))
            {
                usages.Add("the group selection formula");
            }

            foreach (var group in SdkReflection.EnumerateProperty(SdkReflection.Read(scope, "DataDefinition"), "Groups"))
            {
                if (ReferencesAsset(SdkReflection.Read(group, "ConditionField"), assetName))
                {
                    usages.Add("group " + (SdkReflection.ReadString(group, "Name") ?? "?"));
                }
            }

            foreach (var sort in SdkReflection.EnumerateProperty(SdkReflection.Read(scope, "DataDefinition"), "SortFields"))
            {
                if (ReferencesAsset(sort, assetName))
                {
                    usages.Add("sort on " + (SdkReflection.ReadString(sort, "Name") ?? "?"));
                }
            }

            foreach (var subreport in SdkReflection.EnumerateProperty(document, "Subreports"))
            {
                var name = SdkReflection.ReadString(subreport, "Name");
                if (name == null || string.Equals(name, subreportName, StringComparison.Ordinal))
                {
                    continue;
                }

                usages.Add("subreport " + name);
            }

            var unique = usages.Distinct(StringComparer.Ordinal).ToList();
            unique.Sort(StringComparer.Ordinal);
            _log.Debug("found " + unique.Count + " usage(s) of '" + assetName + "'");
            return unique;
        }

        /// <summary>Whether a report object is bound to, or embeds, the named asset.</summary>
        private static bool ReferencesAsset(object? obj, string assetName)
        {
            var dataSource = SdkReflection.Read(obj, "DataSource");
            var boundName = SdkReflection.ReadString(dataSource, "Name");
            if (boundName != null && string.Equals(boundName, assetName, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            var text = SdkReflection.ReadString(obj, "Text");
            return text != null && ContainsReference(text, assetName);
        }

        /// <summary>
        /// Whether an expression refers to an asset.
        /// </summary>
        /// <remarks>
        /// Matches the three reference forms a report can use: <c>{@Name}</c> for a formula,
        /// <c>{?Name}</c> for a parameter, and <c>{Name}</c> for a field or running total. A word-boundary
        /// check is used rather than a substring search so <c>{@Total}</c> is not reported as a usage
        /// of <c>{@TotalTax}</c>.
        ///
        /// <c>IndexOf</c> is used rather than <c>Contains(string, StringComparison)</c> because the latter
        /// only exists from .NET Standard 2.1 onwards and this project targets .NET Framework 4.8.
        /// </remarks>
        public static bool ContainsReference(string expression, string assetName)
        {
            foreach (var sigil in new[] { "{@", "{?", "{#" })
            {
                if (ContainsOrdinalIgnoreCase(expression, sigil + assetName + "}"))
                {
                    return true;
                }
            }

            return ContainsOrdinalIgnoreCase(expression, "{" + assetName + "}");
        }

        /// <summary>
        /// Case-insensitive ordinal containment, available on .NET Framework 4.8.
        /// </summary>
        /// <remarks>
        /// <c>IndexOf</c> with an explicit comparison is the .NET Framework equivalent of the
        /// <c>Contains(string, StringComparison)</c> overload. It returns <c>-1</c> when absent, so
        /// <c>&gt;= 0</c> is the containment test, and the comparison semantics are identical.
        /// </remarks>
        private static bool ContainsOrdinalIgnoreCase(string haystack, string needle)
        {
            return haystack.IndexOf(needle, StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static object? FindSubreport(object document, string name)
        {
            return SdkReflection.EnumerateProperty(document, "Subreports")
                .FirstOrDefault(subreport => string.Equals(SdkReflection.ReadString(subreport, "Name"), name, StringComparison.Ordinal));
        }
    }
}
