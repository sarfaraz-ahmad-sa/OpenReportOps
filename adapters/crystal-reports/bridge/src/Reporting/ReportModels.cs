using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;

namespace OpenReportOps.CrystalBridge.Reporting
{
    /// <summary>
    /// Shapes read from a report, and their JSON representation.
    /// </summary>
    /// <remarks>
    /// These are the bridge's half of the protocol contract. They mirror the Zod schemas in
    /// <c>adapters/crystal-reports/src/operations/results.ts</c>; if one side changes, the other must
    /// change with it, and the engine's protocol tests are what catch a mismatch.
    ///
    /// Immutable by construction: a report reading is a value, and nothing in the engine can mutate
    /// one into disagreeing with the file it came from.
    /// </remarks>
    internal sealed class ReportField
    {
        public ReportField(string name, string? dataType, string? source, string table)
        {
            Name = name;
            DataType = dataType;
            Source = source;
            Table = table;
        }

        public string Name { get; private set; }

        public string? DataType { get; private set; }

        public string? Source { get; private set; }

        public string Table { get; private set; }
    }

    internal sealed class ReportFormula
    {
        public ReportFormula(string name, string kind, string text)
        {
            Name = name;
            Kind = kind;
            Text = text;
        }

        public string Name { get; private set; }

        public string Kind { get; private set; }

        public string Text { get; private set; }
    }

    internal sealed class ReportParameter
    {
        public ReportParameter(string name, string kind, string? valueType, bool required, bool hasDefault)
        {
            Name = name;
            Kind = kind;
            ValueType = valueType;
            Required = required;
            HasDefault = hasDefault;
        }

        public string Name { get; private set; }

        public string Kind { get; private set; }

        public string? ValueType { get; private set; }

        public bool Required { get; private set; }

        public bool HasDefault { get; private set; }
    }

    internal sealed class ReportTable
    {
        public ReportTable(string name, string kind, string? location, IReadOnlyList<string> columns)
        {
            Name = name;
            Kind = kind;
            Location = location;
            Columns = columns;
        }

        public string Name { get; private set; }

        public string Kind { get; private set; }

        /// <summary>Logical location recorded in the report, e.g. a server and database pair.</summary>
        public string? Location { get; private set; }

        public IReadOnlyList<string> Columns { get; private set; }
    }

    internal sealed class ReportSection
    {
        public ReportSection(string name, string kind, int index, IReadOnlyList<string> objects, double? height, bool suppress)
        {
            Name = name;
            Kind = kind;
            Index = index;
            Objects = objects;
            Height = height;
            Suppress = suppress;
        }

        public string Name { get; private set; }

        public string Kind { get; private set; }

        public int Index { get; private set; }

        public IReadOnlyList<string> Objects { get; private set; }

        public double? Height { get; private set; }

        public bool Suppress { get; private set; }
    }

    internal sealed class ReportGroup
    {
        public ReportGroup(string name, IReadOnlyList<string> fields, string? direction)
        {
            Name = name;
            Fields = fields;
            Direction = direction;
        }

        public string Name { get; private set; }

        public IReadOnlyList<string> Fields { get; private set; }

        public string? Direction { get; private set; }
    }

    internal sealed class ReportSort
    {
        public ReportSort(string field, string direction)
        {
            Field = field;
            Direction = direction;
        }

        public string Field { get; private set; }

        public string Direction { get; private set; }
    }

    internal sealed class ReportRunningTotal
    {
        public ReportRunningTotal(string name, string? field, string operation, string evaluateOn, string resetOn)
        {
            Name = name;
            Field = field;
            Operation = operation;
            EvaluateOn = evaluateOn;
            ResetOn = resetOn;
        }

        public string Name { get; private set; }

        public string? Field { get; private set; }

        public string Operation { get; private set; }

        public string EvaluateOn { get; private set; }

        public string ResetOn { get; private set; }
    }

    internal sealed class ReportSubreport
    {
        public ReportSubreport(string name, string target, IReadOnlyList<string> linkFields)
        {
            Name = name;
            Target = target;
            LinkFields = linkFields;
        }

        public string Name { get; private set; }

        public string Target { get; private set; }

        public IReadOnlyList<string> LinkFields { get; private set; }
    }

    internal sealed class ReportObject
    {
        public ReportObject(
            string name,
            string kind,
            string section,
            string? text,
            string? boundTo,
            ReportGeometry? geometry,
            IReadOnlyList<KeyValuePair<string, string>>? conditionalFormulas)
        {
            Name = name;
            Kind = kind;
            Section = section;
            Text = text;
            BoundTo = boundTo;
            Geometry = geometry;
            ConditionalFormulas = conditionalFormulas;
        }

        public string Name { get; private set; }

        public string Kind { get; private set; }

        public string Section { get; private set; }

        public string? Text { get; private set; }

        public string? BoundTo { get; private set; }

        public ReportGeometry? Geometry { get; private set; }

        public IReadOnlyList<KeyValuePair<string, string>>? ConditionalFormulas { get; private set; }
    }

    /// <summary>Position and size, in twips as the Crystal SDK reports them.</summary>
    internal sealed class ReportGeometry
    {
        public ReportGeometry(double left, double top, double width, double height)
        {
            Left = left;
            Top = top;
            Width = width;
            Height = height;
        }

        public double Left { get; private set; }

        public double Top { get; private set; }

        public double Width { get; private set; }

        public double Height { get; private set; }
    }

    internal sealed class ReportDiagnostic
    {
        public ReportDiagnostic(string code, string severity, string message, string? location)
        {
            Code = code;
            Severity = severity;
            Message = message;
            Location = location;
        }

        public string Code { get; private set; }

        public string Severity { get; private set; }

        public string Message { get; private set; }

        public string? Location { get; private set; }
    }

    /// <summary>Serialises report shapes to protocol JSON.</summary>
    /// <remarks>
    /// Sorted member order throughout, so a payload is byte-stable across runs and the engine's
    /// tests can compare it directly.
    /// </remarks>
    internal static class ReportJson
    {
        public static KeyValuePair<string, string> Member(string name, string value)
        {
            return new KeyValuePair<string, string>(name, value);
        }

        public static string Object(IEnumerable<KeyValuePair<string, string>> members)
        {
            return Json.WriteObject(Json.SortedMembers(members));
        }

        public static string Array(IEnumerable<string> items)
        {
            return Json.WriteArray(items);
        }

        /// <summary>Adds a member only when the value is present, so absent stays absent.</summary>
        public static void AddIfPresent(ICollection<KeyValuePair<string, string>> members, string name, string? value)
        {
            if (!string.IsNullOrEmpty(value))
            {
                members.Add(Member(name, Json.WriteString(value!)));
            }
        }

        public static string WriteField(ReportField field)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("name", Json.WriteString(field.Name)),
                Member("confidence", Json.WriteString("exact")),
            };

            AddIfPresent(members, "dataType", field.DataType);
            AddIfPresent(members, "source", field.Source);
            AddIfPresent(members, "table", field.Table);
            return Object(members);
        }

        public static string WriteFormula(ReportFormula formula)
        {
            return Object(
                new[]
                {
                    Member("name", Json.WriteString(formula.Name)),
                    Member("kind", Json.WriteString(formula.Kind)),
                    Member("text", Json.WriteString(formula.Text)),
                    Member("confidence", Json.WriteString("exact")),
                });
        }

        public static string WriteParameter(ReportParameter parameter)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("name", Json.WriteString(parameter.Name)),
                Member("kind", Json.WriteString(parameter.Kind)),
                Member("required", parameter.Required ? "true" : "false"),
                Member("hasDefault", parameter.HasDefault ? "true" : "false"),
                Member("confidence", Json.WriteString("exact")),
            };

            AddIfPresent(members, "valueType", parameter.ValueType);
            return Object(members);
        }

        public static string WriteTable(ReportTable table)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("name", Json.WriteString(table.Name)),
                Member("kind", Json.WriteString(table.Kind)),
                Member("fields", Json.WriteStringArray(table.Columns)),
                Member("confidence", Json.WriteString("exact")),
            };

            AddIfPresent(members, "database", table.Location);
            return Object(members);
        }

        public static string WriteSection(ReportSection section)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("name", Json.WriteString(section.Name)),
                Member("kind", Json.WriteString(section.Kind)),
                Member("fields", Json.WriteStringArray(section.Objects)),
                Member("index", section.Index.ToString(CultureInfo.InvariantCulture)),
                Member("suppress", section.Suppress ? "true" : "false"),
                Member("confidence", Json.WriteString("exact")),
            };

            if (section.Height.HasValue)
            {
                members.Add(Member("height", Json.WriteNumber(section.Height.Value)));
            }

            return Object(members);
        }

        public static string WriteGroup(ReportGroup group)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("name", Json.WriteString(group.Name)),
                Member("fields", Json.WriteStringArray(group.Fields)),
                Member("confidence", Json.WriteString("exact")),
            };

            AddIfPresent(members, "direction", group.Direction);
            return Object(members);
        }

        public static string WriteSort(ReportSort sort)
        {
            return Object(
                new[]
                {
                    Member("field", Json.WriteString(sort.Field)),
                    Member("direction", Json.WriteString(sort.Direction)),
                    Member("confidence", Json.WriteString("exact")),
                });
        }

        public static string WriteRunningTotal(ReportRunningTotal total)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("name", Json.WriteString(total.Name)),
                Member("operation", Json.WriteString(total.Operation)),
                Member("evaluateOn", Json.WriteString(total.EvaluateOn)),
                Member("resetOn", Json.WriteString(total.ResetOn)),
                Member("confidence", Json.WriteString("exact")),
            };

            AddIfPresent(members, "field", total.Field);
            return Object(members);
        }

        public static string WriteSubreport(ReportSubreport subreport)
        {
            return Object(
                new[]
                {
                    Member("name", Json.WriteString(subreport.Name)),
                    Member("target", Json.WriteString(subreport.Target)),
                    Member("linkFields", Json.WriteStringArray(subreport.LinkFields)),
                    Member("confidence", Json.WriteString("exact")),
                });
        }

        public static string WriteObject(ReportObject value)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("name", Json.WriteString(value.Name)),
                Member("kind", Json.WriteString(value.Kind)),
                Member("section", Json.WriteString(value.Section)),
                Member("confidence", Json.WriteString("exact")),
            };

            AddIfPresent(members, "text", value.Text);
            AddIfPresent(members, "boundTo", value.BoundTo);

            if (value.Geometry != null)
            {
                members.Add(
                    Member(
                        "geometry",
                        Object(
                            new[]
                            {
                                Member("x", Json.WriteNumber(value.Geometry.Left)),
                                Member("y", Json.WriteNumber(value.Geometry.Top)),
                                Member("width", Json.WriteNumber(value.Geometry.Width)),
                                Member("height", Json.WriteNumber(value.Geometry.Height)),
                                Member("unit", Json.WriteString("twips")),
                            })));
            }

            if (value.ConditionalFormulas != null && value.ConditionalFormulas.Count > 0)
            {
                members.Add(
                    Member(
                        "conditionalFormulas",
                        Object(
                            value.ConditionalFormulas.Select(
                                pair => Member(pair.Key, Json.WriteString(pair.Value))))));
            }

            return Object(members);
        }

        public static string WriteDiagnostic(ReportDiagnostic diagnostic)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                Member("code", Json.WriteString(diagnostic.Code)),
                Member("severity", Json.WriteString(diagnostic.Severity)),
                Member("message", Json.WriteString(diagnostic.Message)),
            };

            AddIfPresent(members, "location", diagnostic.Location);
            return Object(members);
        }

        public static string WriteDiagnostics(IEnumerable<ReportDiagnostic> diagnostics)
        {
            return Array(diagnostics.Select(WriteDiagnostic));
        }

        /// <summary>Writes a coverage object, so the engine never infers "not read" from "empty".</summary>
        /// <summary>Writes a coverage object, so the engine never infers "not read" from "empty".</summary>
        public static string WriteCoverage(IEnumerable<string> areasRead)
        {
            var read = new HashSet<string>(areasRead, StringComparer.Ordinal);
            var members = CoverageAreas()
                .Select(area => Member(area, read.Contains(area) ? "true" : "false"));
            return Object(members);
        }

        /// <summary>
        /// Every area the engine tracks a coverage flag for.
        /// </summary>
        /// <remarks>
        /// Kept in one place and ordered, so a missing area is impossible to overlook and the
        /// payload stays byte-stable.
        /// </remarks>
        public static IEnumerable<string> CoverageAreas()
        {
            yield return "fields";
            yield return "formulas";
            yield return "parameters";
            yield return "tables";
            yield return "sections";
            yield return "groups";
            yield return "sorts";
            yield return "runningTotals";
            yield return "subreports";
            yield return "objects";
            yield return "pageSetup";
        }
    }
}
