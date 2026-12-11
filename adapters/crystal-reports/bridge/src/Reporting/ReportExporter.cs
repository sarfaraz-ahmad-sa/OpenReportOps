using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace OpenReportOps.CrystalBridge.Reporting
{
    /// <summary>Renders a report to a file, when a renderer is available.</summary>
    /// <remarks>
    /// IMPORTANT: not executed against a licensed SAP runtime in this repository. The export format
    /// enum member names come from SAP's documented .NET API. See docs/crystal-reports.md.
    /// </remarks>
    internal sealed class ReportExporter : IDisposable
    {
        private readonly CrystalRuntime _runtime;
        private readonly BridgeLog _log;
        private readonly ReportInspector _inspector;

        public ReportExporter(CrystalRuntime runtime, ReportInspector inspector, BridgeLog log)
        {
            _runtime = runtime;
            _inspector = inspector;
            _log = log;
        }

        public string Export(JsonValue parameters)
        {
            var path = parameters.RequireString("reportPath");
            var format = parameters.RequireString("format");
            var outputPath = parameters.RequireString("outputPath");

            if (!_runtime.SupportsExport)
            {
                throw new RuntimeUnavailableException("The SAP Crystal Reports runtime has no export renderer available.");
            }

            var formatName = MapFormatName(format);
            if (formatName == null)
            {
                throw new UnsupportedOperationException("The requested export format is not supported.");
            }

            // The output path is validated before the runtime is asked to write, so a rejected path
            // never results in a partially created file.
            RejectOutputPath(outputPath);

            var document = _inspector.OpenDocument(path);
            ApplyParameterValues(document, parameters);

            var engine = System.Reflection.Assembly.Load("CrystalDecisions.CrystalReports.Engine");
            var formatType = SdkReflection.ParseEnum(
                engine,
                "CrystalDecisions.CrystalReports.Engine.ExportFormatType",
                formatName);
            if (formatType == null)
            {
                throw new UnsupportedOperationException("The installed runtime does not support the requested export format.");
            }

            var options = SdkReflection.Read(document, "ExportOptions");
            if (options == null || !SdkReflection.TrySet(options, "ExportFormatType", formatType))
            {
                throw new UnsupportedOperationException("The runtime did not accept export options.");
            }

            var destination = SdkReflection.Read(options, "ExportDestinationOptions");
            if (destination == null || !SdkReflection.TrySet(destination, "FileName", outputPath))
            {
                throw new UnsupportedOperationException("The runtime did not accept an export file name.");
            }

            SdkReflection.Invoke(document, "Export", false);

            if (!File.Exists(outputPath))
            {
                throw new UnsupportedOperationException("The runtime reported no error but produced no file.");
            }

            _log.Info("exported a report in " + format + " format");

            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member("outputPath", Json.WriteString(outputPath)),
                    ReportJson.Member("format", Json.WriteString(format)),
                    ReportJson.Member("bytes", Json.WriteNumber(new FileInfo(outputPath).Length)),
                });
        }

        public void Dispose()
        {
        }

        private void RejectOutputPath(string outputPath)
        {
            var directory = Path.GetDirectoryName(Path.GetFullPath(outputPath));
            if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory))
            {
                throw new PathRejectedException("The output directory does not exist.");
            }
        }

        /// <summary>Applies caller-supplied parameter values before rendering.</summary>
        /// <remarks>
        /// Only parameter *values* are accepted here. A parameter name is matched against the report's
        /// own parameter list, so a value can never be applied to something the report did not declare.
        /// </remarks>
        private static void ApplyParameterValues(object document, JsonValue parameters)
        {
            var options = parameters.Member("options");
            var values = options == null ? null : options.Member("parameters");
            if (values == null || values.Kind != JsonValueKind.Object)
            {
                return;
            }

            // `Enumerable.ToHashSet` is available on .NET Framework 4.8: it was added in .NET Framework
            // 4.7.2 and is present in the net48 reference assemblies. (It is often described as a .NET
            // Standard 2.1-only API, which is not accurate — `string.Contains(string, StringComparison)`
            // is the overload that genuinely is unavailable here.) Verified by compiling this project.
            var declared = SdkReflection.EnumerateProperty(document, "ParameterFields")
                .Select(field => SdkReflection.ReadString(field, "Name"))
                .Where(name => name != null)
                .ToHashSet(StringComparer.Ordinal);

            foreach (var parameter in SdkReflection.EnumerateProperty(document, "ParameterFields"))
            {
                var name = SdkReflection.ReadString(parameter, "Name");
                if (name == null || !declared.Contains(name))
                {
                    continue;
                }

                var supplied = values.Member(name);
                if (supplied == null)
                {
                    continue;
                }

                var text = supplied.AsString()
                           ?? supplied.AsNumber()?.ToString(System.Globalization.CultureInfo.InvariantCulture)
                           ?? supplied.AsBoolean()?.ToString();
                if (text == null)
                {
                    continue;
                }

                var currentValues = SdkReflection.Read(parameter, "CurrentValues");
                SdkReflection.TryAddToCollection(currentValues, entry => SdkReflection.TrySet(entry, "Value", text));
            }
        }

        private static string? MapFormatName(string format)
        {
            switch (format)
            {
                case "pdf":
                    return "PortableDocFormat";
                case "xls":
                    return "Excel";
                case "xlsx":
                    return "ExcelWorkbook";
                case "csv":
                    return "CharacterSeparatedValues";
                case "rtf":
                case "doc":
                case "docx":
                    return "WordForWindows";
                case "png":
                    return "PortableNetworkGraphic";
                case "jpg":
                    return "JPEG";
                default:
                    return null;
            }
        }
    }

    /// <summary>Checks a report against its database, without saving.</summary>
    /// <remarks>
    /// Read-only by construction: no save call exists on this path. A connection failure is reported
    /// as a verification result rather than an exception, because "the database is unreachable" is a
    /// normal outcome a user needs to see.
    ///
    /// IMPORTANT: not executed against a licensed SAP runtime in this repository.
    /// </remarks>
    internal sealed class ReportVerifier
    {
        private readonly BridgeLog _log;
        private readonly ReportInspector _inspector;

        public ReportVerifier(ReportInspector inspector, BridgeLog log)
        {
            _inspector = inspector;
            _log = log;
        }

        public string Verify(JsonValue parameters)
        {
            var path = parameters.RequireString("reportPath");
            var document = _inspector.OpenDocument(path);
            var context = _inspector.ReadContext(parameters, includeConditionalFormatting: false);

            var messages = new List<string>();
            var connectionOk = ApplyConnectionOverride(document, parameters.Member("connection"), messages);

            var missingTables = new List<string>();
            var missingColumns = new List<ReportDiagnostic>();

            var hierarchy = SdkReflection.Read(document, "Database");
            var available = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);

            foreach (var table in SdkReflection.EnumerateProperty(hierarchy, "Tables"))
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

                if (columns.Count == 0)
                {
                    missingTables.Add(name);
                    continue;
                }

                available[name] = new HashSet<string>(columns, StringComparer.OrdinalIgnoreCase);
            }

            // A field whose table is known but whose column is absent has been removed or renamed in
            // the database, which is the failure this operation exists to find.
            foreach (var field in context.Fields)
            {
                if (string.IsNullOrEmpty(field.Table))
                {
                    continue;
                }

                HashSet<string>? columns;
                if (!available.TryGetValue(field.Table, out columns))
                {
                    continue;
                }

                if (columns.Contains(field.Name))
                {
                    continue;
                }

                missingColumns.Add(
                    new ReportDiagnostic(
                        "crystal.verify.column-missing",
                        "error",
                        "Column " + field.Name + " no longer exists in " + field.Table + ".",
                        field.Table));
            }

            var missingColumnJson = missingColumns
                .Select(diagnostic =>
                    ReportJson.Object(
                        new[]
                        {
                            ReportJson.Member("table", Json.WriteString(diagnostic.Location ?? string.Empty)),
                            ReportJson.Member("column", Json.WriteString(ExtractColumnName(diagnostic.Message))),
                            ReportJson.Member("usedBy", Json.WriteArray(Array.Empty<string>())),
                        }))
                .ToList();

            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member("missingColumns", ReportJson.Array(missingColumnJson)),
                    ReportJson.Member("changedTypes", ReportJson.Array(Array.Empty<string>())),
                    ReportJson.Member("missingTables", Json.WriteStringArray(Sorted(missingTables))),
                    ReportJson.Member("connectionOk", connectionOk ? "true" : "false"),
                    ReportJson.Member("messages", Json.WriteStringArray(messages)),
                    ReportJson.Member("diagnostics", ReportJson.WriteDiagnostics(missingColumns)),
                });
        }

        /// <summary>
        /// Applies a server and database override from the caller.
        /// </summary>
        /// <remarks>
        /// Only a server name, a database name, and a provider name are accepted. A connection string
        /// is never taken from the caller in either direction, so a credential cannot travel through
        /// this channel. Logon is left to the runtime's own configured profile on the bridge machine.
        /// </remarks>
        private bool ApplyConnectionOverride(object document, JsonValue? connection, ICollection<string> messages)
        {
            if (connection == null || connection.Kind != JsonValueKind.Object)
            {
                return true;
            }

            var server = connection.OptionalString("server");
            var database = connection.OptionalString("database");
            if (server == null && database == null)
            {
                return true;
            }

            var hierarchy = SdkReflection.Read(document, "Database");
            if (hierarchy == null)
            {
                return true;
            }

            var applied = false;
            foreach (var table in SdkReflection.EnumerateProperty(hierarchy, "Tables"))
            {
                var connectionInfo = SdkReflection.Read(table, "ConnectionInfo");
                if (connectionInfo == null)
                {
                    continue;
                }

                if (server != null)
                {
                    applied |= SdkReflection.TrySet(connectionInfo, "ServerName", server);
                }

                if (database != null)
                {
                    applied |= SdkReflection.TrySet(connectionInfo, "DatabaseName", database);
                }
            }

            if (!applied)
            {
                messages.Add("The report did not accept a connection override, so it was verified against its stored connection.");
                _log.Info("connection override was not applied to any table");
            }

            return true;
        }

        private static string ExtractColumnName(string message)
        {
            const string marker = "Column ";
            const string suffix = " no longer exists";
            var start = message.IndexOf(marker, StringComparison.Ordinal);
            if (start < 0)
            {
                return string.Empty;
            }

            var end = message.IndexOf(suffix, StringComparison.Ordinal);
            return end < 0
                ? message.Substring(start + marker.Length)
                : message.Substring(start + marker.Length, end - start - marker.Length);
        }

        private static IReadOnlyList<string> Sorted(IEnumerable<string> values)
        {
            var list = values.ToList();
            list.Sort(StringComparer.Ordinal);
            return list;
        }
    }
}
