using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace OpenReportOps.CrystalBridge.Reporting
{
    /// <summary>
    /// Reads a report through the Crystal Reports SDK.
    /// </summary>
    /// <remarks>
    /// Every method here is read-only. There is no save call on any path, so a bug in this class can
    /// produce a wrong reading but cannot damage a report.
    ///
    /// IMPORTANT: this code has not been executed against a licensed SAP runtime in this repository.
    /// The SDK member names come from SAP's documented .NET API, and the shapes are covered by
    /// protocol tests on the TypeScript side, but verification against a real runtime is outstanding.
    /// See docs/crystal-reports.md.
    /// </remarks>
    internal sealed class ReportInspector : IDisposable
    {
        private readonly CrystalRuntime _runtime;
        private readonly BridgeOptions _options;
        private readonly BridgeLog _log;
        private readonly List<object> _open = new List<object>();

        public ReportInspector(CrystalRuntime runtime, BridgeOptions options, BridgeLog log)
        {
            _runtime = runtime;
            _options = options;
            _log = log;
        }

        public string Inspect(JsonValue parameters)
        {
            var includeConditional = parameters.OptionalBoolean("includeConditionalFormatting", false);
            var context = ReadContext(parameters, includeConditional);

            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member("metadata", context.Metadata),
                    ReportJson.Member("fields", ReportJson.Array(context.Fields.Select(ReportJson.WriteField))),
                    ReportJson.Member("formulas", ReportJson.Array(context.Formulas.Select(ReportJson.WriteFormula))),
                    ReportJson.Member("parameters", ReportJson.Array(context.Parameters.Select(ReportJson.WriteParameter))),
                    ReportJson.Member("tables", ReportJson.Array(context.Tables.Select(ReportJson.WriteTable))),
                    ReportJson.Member("sections", ReportJson.Array(context.Sections.Select(ReportJson.WriteSection))),
                    ReportJson.Member("groups", ReportJson.Array(context.Groups.Select(ReportJson.WriteGroup))),
                    ReportJson.Member("sorts", ReportJson.Array(context.Sorts.Select(ReportJson.WriteSort))),
                    ReportJson.Member("runningTotals", ReportJson.Array(context.RunningTotals.Select(ReportJson.WriteRunningTotal))),
                    ReportJson.Member("subreports", ReportJson.Array(context.Subreports.Select(ReportJson.WriteSubreport))),
                    ReportJson.Member("objects", ReportJson.Array(context.Objects.Select(ReportJson.WriteObject))),
                    ReportJson.Member("pageSetup", context.PageSetup),
                    ReportJson.Member("coverage", ReportJson.WriteCoverage(context.AreasRead)),
                    ReportJson.Member("diagnostics", ReportJson.WriteDiagnostics(context.Diagnostics)),
                });
        }

        public string GetFormulas(JsonValue parameters)
        {
            var context = ReadContext(parameters, includeConditionalFormatting: false);
            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member("formulas", ReportJson.Array(context.Formulas.Select(ReportJson.WriteFormula))),
                    ReportJson.Member("diagnostics", ReportJson.WriteDiagnostics(context.Diagnostics)),
                });
        }

        public string GetParameters(JsonValue parameters)
        {
            var context = ReadContext(parameters, includeConditionalFormatting: false);
            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member("parameters", ReportJson.Array(context.Parameters.Select(ReportJson.WriteParameter))),
                    ReportJson.Member("diagnostics", ReportJson.WriteDiagnostics(context.Diagnostics)),
                });
        }

        public string GetTables(JsonValue parameters)
        {
            var context = ReadContext(parameters, includeConditionalFormatting: false);
            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member("tables", ReportJson.Array(context.Tables.Select(ReportJson.WriteTable))),
                    ReportJson.Member("diagnostics", ReportJson.WriteDiagnostics(context.Diagnostics)),
                });
        }

        /// <summary>Verifies the report's stored database references against the current database.</summary>
        /// <remarks>
        /// The work lives in <see cref="ReportVerifier"/>, which owns the connection-override handling and
        /// the message classification. This method is the operation entry point the bridge dispatches to.
        /// </remarks>
        public string VerifyDatabase(JsonValue parameters)
        {
            var verifier = new ReportVerifier(this, _log);
            return verifier.Verify(parameters);
        }

        /// <summary>Exports the report to a file in one of the supported formats.</summary>
        /// <remarks>
        /// The work lives in <see cref="ReportExporter"/>, which owns format mapping and output-path
        /// validation. <see cref="_runtime"/> is shared rather than detected again, so the runtime is
        /// loaded once per process.
        /// </remarks>
        public string Export(JsonValue parameters)
        {
            using (var exporter = new ReportExporter(_runtime, this, _log))
            {
                return exporter.Export(parameters);
            }
        }

        /// <summary>Reads everything in one pass over one open report.</summary>
        /// <remarks>
        /// One load per request. Loading a report is by far the most expensive part of any operation,
        /// so nothing in this class opens a report twice.
        /// </remarks>
        internal InspectionContext ReadContext(JsonValue parameters, bool includeConditionalFormatting)
        {
            var path = RequireReportPath(parameters);
            var document = OpenDocument(path);
            var diagnostics = new List<ReportDiagnostic>();
            var areasRead = new List<string>();

            if (SdkReflection.ReadBoolean(document, "HasSavedData", false))
            {
                diagnostics.Add(
                    new ReportDiagnostic(
                        "crystal.report.has-saved-data",
                        "info",
                        "The report contains data saved from a previous run, so the runtime may show stale rows.",
                        null));
            }

            // Probe each area in turn. An area that cannot be read is left out of `areasRead`,
            // which is what stops the engine from reporting "no groups" when the truth is "the
            // groups could not be read".
            var fields = TryRead(areasRead, "fields", () => ReadFields(document));
            var formulas = TryRead(areasRead, "formulas", () => ReadFormulas(document));
            var parametersRead = TryRead(areasRead, "parameters", () => ReadParameters(document));
            var tables = TryRead(areasRead, "tables", () => ReadTables(document));
            var sections = TryRead(areasRead, "sections", () => ReadSections(document));
            var groups = TryRead(areasRead, "groups", () => ReadGroups(document));
            var sorts = TryRead(areasRead, "sorts", () => ReadSorts(document));
            var runningTotals = TryRead(areasRead, "runningTotals", () => ReadRunningTotals(document));
            var subreports = TryRead(areasRead, "subreports", () => ReadSubreports(document));
            var objects = TryRead(areasRead, "objects", () => ReadObjects(document, includeConditionalFormatting));
            var pageSetup = TryRead(areasRead, "pageSetup", () => new[] { WritePageSetup(document) });

            foreach (var failure in fields.Failures.Concat(formulas.Failures).Concat(tables.Failures))
            {
                diagnostics.Add(failure);
            }

            return new InspectionContext
            {
                Metadata = WriteMetadata(document),
                Fields = fields.Items,
                Formulas = formulas.Items,
                Parameters = parametersRead.Items,
                Tables = tables.Items,
                Sections = sections.Items,
                Groups = groups.Items,
                Sorts = sorts.Items,
                RunningTotals = runningTotals.Items,
                Subreports = subreports.Items,
                Objects = objects.Items,
                PageSetup = pageSetup.Items.Count == 0 ? ReportJson.Object(new[] { ReportJson.Member("unit", Json.WriteString("twips")) }) : pageSetup.Items[0],
                AreasRead = areasRead,
                Diagnostics = diagnostics,
            };
        }

        public void Dispose()
        {
            foreach (var report in _open)
            {
                CloseDocument(report);
            }

            _open.Clear();
        }

        /// <summary>Opens a report and registers it for disposal at the end of the request.</summary>
        internal object OpenDocument(string path)
        {
            RequireAllowed(path);
            _runtime.RequireRuntime();

            if (!File.Exists(path))
            {
                throw new PathRejectedException("The report file does not exist.");
            }

            var document = _runtime.CreateReportDocument();
            var loaded = SdkReflection.Invoke(document, "Load", path);
            if (loaded == null && SdkReflection.Read(document, "ReportDefinition") == null)
            {
                throw new UnsupportedOperationException(
                    "The report could not be opened. It may be corrupt, or created by a Crystal Reports version whose runtime is not installed here.");
            }

            _open.Add(document);
            return document;
        }

        private static void CloseDocument(object report)
        {
            try
            {
                SdkReflection.Invoke(report, "Close");
                SdkReflection.Invoke(report, "Dispose");
            }
            catch (Exception)
            {
                // A disposal failure is not actionable and must not replace the real result.
            }
        }

        private string RequireReportPath(JsonValue parameters)
        {
            var path = parameters.RequireString("reportPath");
            RequireAllowed(path);
            return path;
        }

        private void RequireAllowed(string path)
        {
            if (_options.IsAllowed(path))
            {
                return;
            }

            // The message omits the path on purpose: it can contain a user name or a customer
            // identifier, and the caller already knows what it asked for.
            throw new PathRejectedException("The path is outside the directories this bridge is allowed to use.");
        }

        // ---- Area readers --------------------------------------------------------------------

        private static string WriteMetadata(object document)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                ReportJson.Member("name", Json.WriteString(SdkReflection.ReadString(document, "Name") ?? "Report")),
                ReportJson.Member(
                    "hasSavedData",
                    SdkReflection.ReadBoolean(document, "HasSavedData", false) ? "true" : "false"),
            };

            ReportJson.AddIfPresent(
                members,
                "selectionFormula",
                SdkReflection.ReadString(document, "RecordSelectionFormula"));
            ReportJson.AddIfPresent(
                members,
                "groupSelectionFormula",
                SdkReflection.ReadString(document, "GroupSelectionFormula"));

            return ReportJson.Object(members);
        }

        private static IReadOnlyList<ReportField> ReadFields(object document)
        {
            var fields = new List<ReportField>();
            var database = SdkReflection.Read(document, "Database");

            foreach (var table in SdkReflection.EnumerateProperty(database, "Tables"))
            {
                var tableName = SdkReflection.ReadString(table, "Name") ?? string.Empty;
                var location = SdkReflection.ReadString(table, "Location");

                foreach (var field in SdkReflection.EnumerateProperty(table, "Fields"))
                {
                    var name = SdkReflection.ReadString(field, "Name");
                    if (name == null)
                    {
                        continue;
                    }

                    fields.Add(
                        new ReportField(
                            name,
                            SdkReflection.ReadString(field, "ValueType"),
                            location == null ? name : location + "." + name,
                            // Written as an explicit null-or-empty test rather than
                            // `string.IsNullOrEmpty(location)`. The semantics are identical, but the .NET
                            // Framework reference assemblies carry no nullable annotations, so
                            // `IsNullOrEmpty` gives the compiler no null-state information and the
                            // non-nullable `table` parameter could not be satisfied. Spelling out
                            // `location == null ||` is what narrows `location` in the else branch.
                            // `tableName` is already non-null, so the fallback is unchanged.
                            location == null || location.Length == 0 ? tableName : location));
                }
            }

            fields.Sort((left, right) => string.CompareOrdinal(left.Name, right.Name));
            return fields;
        }

        private static IReadOnlyList<ReportFormula> ReadFormulas(object document)
        {
            var formulas = new List<ReportFormula>();
            var definition = SdkReflection.Read(document, "DataDefinition");

            foreach (var formula in SdkReflection.EnumerateProperty(definition, "FormulaFields"))
            {
                var name = SdkReflection.ReadString(formula, "Name");
                if (name == null)
                {
                    continue;
                }

                formulas.Add(new ReportFormula(name, "formula", SdkReflection.ReadString(formula, "Text") ?? string.Empty));
            }

            formulas.Sort((left, right) => string.CompareOrdinal(left.Name, right.Name));
            return formulas;
        }

        private static IReadOnlyList<ReportParameter> ReadParameters(object document)
        {
            var parameters = new List<ReportParameter>();

            foreach (var parameter in SdkReflection.EnumerateProperty(document, "ParameterFields"))
            {
                var name = SdkReflection.ReadString(parameter, "Name");
                if (name == null)
                {
                    continue;
                }

                parameters.Add(
                    new ReportParameter(
                        name,
                        MapParameterKind(SdkReflection.ReadString(parameter, "ParameterFieldUsage")),
                        SdkReflection.ReadString(parameter, "ValueType"),
                        // `IsOptional` is inverted deliberately: an optional parameter is not required.
                        !SdkReflection.ReadBoolean(parameter, "IsOptional", false),
                        SdkReflection.EnumerateProperty(parameter, "DefaultValues").Count > 0));
            }

            parameters.Sort((left, right) => string.CompareOrdinal(left.Name, right.Name));
            return parameters;
        }

        private static IReadOnlyList<ReportTable> ReadTables(object document)
        {
            var tables = new List<ReportTable>();
            var database = SdkReflection.Read(document, "Database");

            foreach (var table in SdkReflection.EnumerateProperty(database, "Tables"))
            {
                var name = SdkReflection.ReadString(table, "Name");
                if (name == null)
                {
                    continue;
                }

                var columns = SdkReflection.EnumerateProperty(table, "Fields")
                    .Select(field => SdkReflection.ReadString(field, "Name"))
                    .Where(column => column != null)
                    .Select(column => column!)
                    .ToList();

                tables.Add(
                    new ReportTable(
                        name,
                        SdkReflection.ReadString(table, "ClassName") == "Command" ? "command" : "table",
                        SdkReflection.ReadString(table, "Location"),
                        columns));
            }

            tables.Sort((left, right) => string.CompareOrdinal(left.Name, right.Name));
            return tables;
        }

        private static IReadOnlyList<ReportSection> ReadSections(object document)
        {
            var sections = new List<ReportSection>();
            var areas = SdkReflection.Read(document, "ReportDefinition");

            foreach (var area in SdkReflection.EnumerateProperty(areas, "Areas"))
            {
                var areaName = SdkReflection.ReadString(area, "Name") ?? "Area";
                var inArea = SdkReflection.EnumerateProperty(area, "Sections");

                for (var index = 0; index < inArea.Count; index++)
                {
                    var section = inArea[index];
                    var objects = SdkReflection.EnumerateProperty(section, "ReportObjects")
                        .Select(obj => SdkReflection.ReadString(obj, "Name"))
                        .Where(name => name != null)
                        .Select(name => name!)
                        .ToList();

                    sections.Add(
                        new ReportSection(
                            areaName,
                            MapSectionKind(areaName),
                            index,
                            objects,
                            SdkReflection.ReadNumber(section, "Height"),
                            SdkReflection.ReadBoolean(section, "Suppress", false)));
                }
            }

            return sections;
        }

        private static IReadOnlyList<ReportGroup> ReadGroups(object document)
        {
            var groups = new List<ReportGroup>();
            var definition = SdkReflection.Read(document, "DataDefinition");

            foreach (var group in SdkReflection.EnumerateProperty(definition, "Groups"))
            {
                var name = SdkReflection.ReadString(group, "Name") ?? "Group";
                var condition = SdkReflection.Read(group, "ConditionField");
                var fieldName = SdkReflection.ReadString(condition, "Name");
                var fields = fieldName == null ? new List<string>() : new List<string> { fieldName };

                groups.Add(new ReportGroup(name, fields, MapDirection(SdkReflection.ReadString(group, "SortDirection"))));
            }

            return groups;
        }

        private static IReadOnlyList<ReportSort> ReadSorts(object document)
        {
            var sorts = new List<ReportSort>();
            var definition = SdkReflection.Read(document, "DataDefinition");

            foreach (var sort in SdkReflection.EnumerateProperty(definition, "SortFields"))
            {
                var field = SdkReflection.ReadString(sort, "Name");
                if (field == null)
                {
                    continue;
                }

                sorts.Add(new ReportSort(field, MapDirection(SdkReflection.ReadString(sort, "SortDirection")) ?? "ascending"));
            }

            return sorts;
        }

        private static IReadOnlyList<ReportRunningTotal> ReadRunningTotals(object document)
        {
            var totals = new List<ReportRunningTotal>();
            var definition = SdkReflection.Read(document, "DataDefinition");

            foreach (var total in SdkReflection.EnumerateProperty(definition, "RunningTotals"))
            {
                var name = SdkReflection.ReadString(total, "Name");
                if (name == null)
                {
                    continue;
                }

                var field = SdkReflection.Read(total, "Field");
                totals.Add(
                    new ReportRunningTotal(
                        name,
                        SdkReflection.ReadString(field, "Name"),
                        MapAggregation(SdkReflection.ReadString(total, "Operation")),
                        SdkReflection.ReadString(total, "EvaluateCondition") ?? "each-record",
                        SdkReflection.ReadString(total, "ResetCondition") ?? "never"));
            }

            return totals;
        }

        private static IReadOnlyList<ReportSubreport> ReadSubreports(object document)
        {
            var subreports = new List<ReportSubreport>();

            foreach (var subreport in SdkReflection.EnumerateProperty(document, "Subreports"))
            {
                var name = SdkReflection.ReadString(subreport, "Name");
                var target = SdkReflection.ReadString(subreport, "ReportFileName");
                if (name == null || target == null)
                {
                    continue;
                }

                subreports.Add(new ReportSubreport(name, target, new List<string>()));
            }

            return subreports;
        }

        private static IReadOnlyList<ReportObject> ReadObjects(object document, bool includeConditionalFormatting)
        {
            var objects = new List<ReportObject>();
            var definition = SdkReflection.Read(document, "ReportDefinition");

            foreach (var area in SdkReflection.EnumerateProperty(definition, "Areas"))
            {
                var areaName = SdkReflection.ReadString(area, "Name") ?? "Area";

                foreach (var section in SdkReflection.EnumerateProperty(area, "Sections"))
                {
                    foreach (var obj in SdkReflection.EnumerateProperty(section, "ReportObjects"))
                    {
                        var name = SdkReflection.ReadString(obj, "Name");
                        if (name == null)
                        {
                            continue;
                        }

                        objects.Add(
                            new ReportObject(
                                name,
                                MapObjectKind(SdkReflection.ReadString(obj, "Kind")),
                                areaName,
                                SdkReflection.ReadString(obj, "Text"),
                                SdkReflection.ReadString(SdkReflection.Read(obj, "DataSource"), "Name"),
                                ReadGeometry(obj),
                                includeConditionalFormatting ? ReadConditionalFormulas(obj) : null));
                    }
                }
            }

            objects.Sort((left, right) => string.CompareOrdinal(left.Name, right.Name));
            return objects;
        }

        private static ReportGeometry? ReadGeometry(object obj)
        {
            var left = SdkReflection.ReadNumber(obj, "Left");
            var top = SdkReflection.ReadNumber(obj, "Top");
            var width = SdkReflection.ReadNumber(obj, "Width");
            var height = SdkReflection.ReadNumber(obj, "Height");

            if (left == null || top == null || width == null || height == null)
            {
                return null;
            }

            return new ReportGeometry(left.Value, top.Value, width.Value, height.Value);
        }

        /// <summary>
        /// Reads the conditional formulas the report designer keeps outside the formula editor.
        /// </summary>
        /// <remarks>
        /// These matter because a suppressed or colour-coded object looks identical to a normal one
        /// until it runs, and nothing else in an inspection report exposes them.
        /// </remarks>
        private static IReadOnlyList<KeyValuePair<string, string>> ReadConditionalFormulas(object obj)
        {
            var found = new List<KeyValuePair<string, string>>();
            var properties = new[]
            {
                "Suppress",
                "Color",
                "BackgroundColor",
                "Border",
                "NumberFormat",
                "Hyperlink",
            };

            foreach (var property in properties)
            {
                var conditional = SdkReflection.Read(obj, property + "Condition");
                var formula = SdkReflection.ReadString(conditional, "FormulaName");
                if (formula != null)
                {
                    found.Add(new KeyValuePair<string, string>(property, formula));
                }
            }

            return found;
        }

        private static string WritePageSetup(object document)
        {
            var members = new List<KeyValuePair<string, string>> { ReportJson.Member("unit", Json.WriteString("twips")) };
            var printOptions = SdkReflection.Read(document, "PrintOptions");
            if (printOptions == null)
            {
                return ReportJson.Object(members);
            }

            var orientation = SdkReflection.ReadString(printOptions, "PaperOrientation");
            if (orientation != null)
            {
                members.Add(
                    ReportJson.Member(
                        "orientation",
                        Json.WriteString(orientation.ToLowerInvariant().Contains("landscape") ? "landscape" : "portrait")));
            }

            ReportJson.AddIfPresent(members, "paperSize", SdkReflection.ReadString(printOptions, "PaperSize"));

            members.Add(
                ReportJson.Member(
                    "margins",
                    ReportJson.Object(
                        new[]
                        {
                            ReportJson.Member("top", Json.WriteNumber(SdkReflection.ReadNumber(printOptions, "TopMargin") ?? 0)),
                            ReportJson.Member("right", Json.WriteNumber(SdkReflection.ReadNumber(printOptions, "RightMargin") ?? 0)),
                            ReportJson.Member("bottom", Json.WriteNumber(SdkReflection.ReadNumber(printOptions, "BottomMargin") ?? 0)),
                            ReportJson.Member("left", Json.WriteNumber(SdkReflection.ReadNumber(printOptions, "LeftMargin") ?? 0)),
                        })));

            return ReportJson.Object(members);
        }

        // ---- Area reading with failure containment -------------------------------------------

        /// <summary>
        /// Reads one area, recording it as read only when it succeeded.
        /// </summary>
        /// <remarks>
        /// A failure to read one area must not fail the whole inspection: a report whose groups cannot
        /// be enumerated is still worth analyzing. Reporting the area as *not read* is what stops the
        /// engine from turning a partial reading into a confident claim.
        /// </remarks>
        private AreaResult<T> TryRead<T>(ICollection<string> areasRead, string area, Func<IReadOnlyList<T>> reader)
        {
            try
            {
                var items = reader();
                areasRead.Add(area);
                return new AreaResult<T>(items, Array.Empty<ReportDiagnostic>());
            }
            catch (Exception exception)
            {
                _log.Warn("could not read '" + area + "' from the report: " + exception.GetType().Name);
                return new AreaResult<T>(
                    Array.Empty<T>(),
                    new[]
                    {
                        new ReportDiagnostic(
                            "crystal.inspect.area-unavailable",
                            "warning",
                            "The " + area + " of this report could not be read, so they are reported as not present rather than as empty.",
                            area),
                    });
            }
        }

        // ---- Mapping -------------------------------------------------------------------------

        private static string MapSectionKind(string areaName)
        {
            var normalized = areaName.Replace(" ", string.Empty).ToLowerInvariant();
            if (normalized.Contains("reportheader")) return "report-header";
            if (normalized.Contains("pageheader")) return "page-header";
            if (normalized.Contains("groupheader")) return "group-header";
            if (normalized.Contains("detail")) return "detail";
            if (normalized.Contains("groupfooter")) return "group-footer";
            if (normalized.Contains("pagefooter")) return "page-footer";
            if (normalized.Contains("reportfooter")) return "report-footer";
            return "unknown";
        }

        private static string? MapDirection(string? value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return null;
            }

            return value!.ToLowerInvariant().Contains("descending") ? "descending" : "ascending";
        }

        private static string MapAggregation(string? value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return "unknown";
            }

            var normalized = value!.ToLowerInvariant();
            if (normalized.Contains("distinct")) return "distinct-count";
            if (normalized.Contains("sum")) return "sum";
            if (normalized.Contains("count")) return "count";
            if (normalized.Contains("average")) return "average";
            if (normalized.Contains("minimum")) return "minimum";
            if (normalized.Contains("maximum")) return "maximum";
            return "unknown";
        }

        private static string MapParameterKind(string? value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return "unknown";
            }

            var normalized = value!.ToLowerInvariant();
            if (normalized.Contains("range")) return "range";
            if (normalized.Contains("multiple") || normalized.Contains("multi")) return "multi-value";
            if (normalized.Contains("discrete")) return "discrete";
            return "unknown";
        }

        private static string MapObjectKind(string? value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return "unknown";
            }

            var normalized = value!.ToLowerInvariant();
            if (normalized.Contains("text")) return "text";
            if (normalized.Contains("field")) return "field";
            if (normalized.Contains("picture")) return "picture";
            if (normalized.Contains("line")) return "line";
            if (normalized.Contains("box")) return "box";
            if (normalized.Contains("subreport")) return "subreport";
            if (normalized.Contains("cross")) return "cross-tab";
            if (normalized.Contains("chart")) return "chart";
            return "unknown";
        }

        private sealed class AreaResult<T>
        {
            public AreaResult(IReadOnlyList<T> items, IReadOnlyList<ReportDiagnostic> failures)
            {
                Items = items;
                Failures = failures;
            }

            public IReadOnlyList<T> Items { get; private set; }

            public IReadOnlyList<ReportDiagnostic> Failures { get; private set; }
        }
    }

    /// <summary>Everything read from one open report, in one pass.</summary>
    internal sealed class InspectionContext
    {
        public string Metadata { get; set; } = string.Empty;

        public IReadOnlyList<ReportField> Fields { get; set; } = Array.Empty<ReportField>();

        public IReadOnlyList<ReportFormula> Formulas { get; set; } = Array.Empty<ReportFormula>();

        public IReadOnlyList<ReportParameter> Parameters { get; set; } = Array.Empty<ReportParameter>();

        public IReadOnlyList<ReportTable> Tables { get; set; } = Array.Empty<ReportTable>();

        public IReadOnlyList<ReportSection> Sections { get; set; } = Array.Empty<ReportSection>();

        public IReadOnlyList<ReportGroup> Groups { get; set; } = Array.Empty<ReportGroup>();

        public IReadOnlyList<ReportSort> Sorts { get; set; } = Array.Empty<ReportSort>();

        public IReadOnlyList<ReportRunningTotal> RunningTotals { get; set; } = Array.Empty<ReportRunningTotal>();

        public IReadOnlyList<ReportSubreport> Subreports { get; set; } = Array.Empty<ReportSubreport>();

        public IReadOnlyList<ReportObject> Objects { get; set; } = Array.Empty<ReportObject>();

        public string PageSetup { get; set; } = string.Empty;

        public IReadOnlyList<string> AreasRead { get; set; } = Array.Empty<string>();

        public IReadOnlyList<ReportDiagnostic> Diagnostics { get; set; } = Array.Empty<ReportDiagnostic>();
    }
}
