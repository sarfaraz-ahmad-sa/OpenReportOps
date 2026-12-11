using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

using OpenReportOps.CrystalBridge.Reporting;

namespace OpenReportOps.CrystalBridge
{
    /// <summary>Reads requests, dispatches them, and writes responses.</summary>
    /// <remarks>
    /// One request at a time, in order. That is a deliberate choice rather than an omission: the
    /// Crystal Reports runtime is not documented as safe for concurrent access to the same report
    /// object, and a batch edit is already a single request. Serialising also keeps the output
    /// stream in the same order as the input, which makes a protocol log readable.
    /// </remarks>
    internal sealed class BridgeHost : IDisposable
    {
        /// <summary>Maximum request size, in characters.</summary>
        private const int MaxRequestLength = 32 * 1024 * 1024;

        private readonly BridgeOptions _options;
        private readonly BridgeLog _log;
        private readonly CrystalRuntime _runtime;
        private readonly ReportInspector _inspector;
        private readonly SafeReportEditor _editor;

        public BridgeHost(BridgeOptions options, BridgeLog log)
        {
            _options = options;
            _log = log;
            _runtime = CrystalRuntime.Detect(log);
            _inspector = new ReportInspector(_runtime, _options, log);
            _editor = new SafeReportEditor(_runtime, _options, log);
        }

        /// <summary>Prints runtime availability to stderr and returns a process exit code.</summary>
        public int Probe()
        {
            Console.Error.WriteLine("runtime-available: " + (_runtime.IsAvailable ? "yes" : "no"));
            Console.Error.WriteLine("runtime-version: " + (_runtime.Version ?? "unknown"));
            Console.Error.WriteLine("platform: " + _runtime.Platform);
            foreach (var note in _runtime.Notes)
            {
                Console.Error.WriteLine("note: " + note);
            }

            return _runtime.IsAvailable ? 0 : 3;
        }

        public async Task<int> RunAsync(TextReader input, TextWriter output, CancellationToken cancellationToken)
        {
            _log.Info("bridge started; runtime available: " + (_runtime.IsAvailable ? "yes" : "no"));

            while (!cancellationToken.IsCancellationRequested)
            {
                string? line;
                try
                {
                    line = await LineReader.ReadLineAsync(input, MaxRequestLength, cancellationToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }

                if (line == null)
                {
                    break;
                }

                string response;
                try
                {
                    response = Dispatch(line);
                }
                catch (Exception exception)
                {
                    // The engine treats a non-response line as a protocol violation, so a failure
                    // to even parse the request must still produce a well-formed response when an
                    // id could be recovered.
                    _log.Warn("failed to handle a request: " + exception.Message);
                    response = ErrorResponse(RecoveredId(line), "ERR_BRIDGE_PROTOCOL", "The request could not be understood.");
                }

                try
                {
                    await output.WriteLineAsync(response).ConfigureAwait(false);
                    await output.FlushAsync().ConfigureAwait(false);
                }
                catch (IOException)
                {
                    // The engine closed the pipe, which is a normal way to stop the bridge.
                    break;
                }
            }

            _log.Info("bridge stopped");
            return 0;
        }

        public void Dispose()
        {
            _editor.Dispose();
            _inspector.Dispose();
            _runtime.Dispose();
        }

        private string Dispatch(string line)
        {
            BridgeRequest request;
            try
            {
                request = RequestReader.Read(line);
            }
            catch (ProtocolException exception)
            {
                return ErrorResponse(RecoveredId(line), "ERR_BRIDGE_PROTOCOL", exception.Message);
            }

            if (!string.Equals(request.Protocol, ProtocolVersion.Value, StringComparison.Ordinal))
            {
                return ErrorResponse(
                    request.Id,
                    "ERR_BRIDGE_PROTOCOL",
                    "protocol version mismatch: the request declared " + request.Protocol);
            }

            try
            {
                switch (request.Operation)
                {
                    case "handshake":
                        return SuccessResponse(request.Id, WriteHandshake());

                    case "inspect":
                        return SuccessResponse(request.Id, _inspector.Inspect(request.Parameters));

                    case "get-formulas":
                        return SuccessResponse(request.Id, _inspector.GetFormulas(request.Parameters));

                    case "get-parameters":
                        return SuccessResponse(request.Id, _inspector.GetParameters(request.Parameters));

                    case "get-tables":
                        return SuccessResponse(request.Id, _inspector.GetTables(request.Parameters));

                    case "verify-database":
                        return SuccessResponse(request.Id, _inspector.VerifyDatabase(request.Parameters));

                    case "export":
                        return SuccessResponse(request.Id, _inspector.Export(request.Parameters));

                    case "edit-session":
                        return SuccessResponse(request.Id, _editor.ApplySession(request.Parameters));

                    default:
                        return ErrorResponse(
                            request.Id,
                            "ERR_CRYSTAL_OPERATION_UNSUPPORTED",
                            "the bridge does not implement '" + request.Operation + "'");
                }
            }
            catch (UnsupportedOperationException exception)
            {
                return ErrorResponse(request.Id, "ERR_CRYSTAL_OPERATION_UNSUPPORTED", exception.Message);
            }
            catch (AssetInUseException exception)
            {
                return ErrorResponse(request.Id, "ERR_CRYSTAL_ASSET_IN_USE", exception.Message);
            }
            catch (KeyNotFoundException exception)
            {
                return ErrorResponse(request.Id, "ERR_CRYSTAL_NOT_FOUND", exception.Message);
            }
            catch (RuntimeUnavailableException exception)
            {
                return ErrorResponse(request.Id, "ERR_CRYSTAL_RUNTIME_MISSING", exception.Message);
            }
            catch (DatabaseUnavailableException exception)
            {
                return ErrorResponse(request.Id, "ERR_CRYSTAL_DATABASE", exception.Message);
            }
            catch (PathRejectedException exception)
            {
                return ErrorResponse(request.Id, "ERR_CRYSTAL_PATH_REJECTED", exception.Message);
            }
            catch (ArgumentException exception)
            {
                // A malformed parameter is the caller's fault, and the message is written here
                // rather than surfaced from the runtime, so it carries no internal detail.
                return ErrorResponse(request.Id, "ERR_CRYSTAL_INVALID_REQUEST", exception.Message);
            }
            catch (Exception exception)
            {
                _log.Error("operation '" + request.Operation + "' failed: " + exception);
                return ErrorResponse(
                    request.Id,
                    "ERR_CRYSTAL_REPORT_SAVE_FAILED",
                    "the operation failed while the report was open; the report was not saved");
            }
        }

        private string WriteHandshake()
        {
            var members = new List<KeyValuePair<string, string>>
            {
                new KeyValuePair<string, string>("bridgeVersion", Json.WriteString(ProtocolVersion.BridgeVersion)),
                new KeyValuePair<string, string>("protocolVersion", Json.WriteString(ProtocolVersion.Value)),
                new KeyValuePair<string, string>("runtimeAvailable", _runtime.IsAvailable ? "true" : "false"),
                new KeyValuePair<string, string>("platform", Json.WriteString(_runtime.Platform)),
                new KeyValuePair<string, string>("operations", Json.WriteStringArray(SupportedOperations())),
                new KeyValuePair<string, string>("notes", Json.WriteStringArray(_runtime.Notes)),
            };

            if (_runtime.Version != null)
            {
                members.Add(new KeyValuePair<string, string>("runtimeVersion", Json.WriteString(_runtime.Version)));
            }

            return Json.WriteObject(Json.SortedMembers(members));
        }

        /// <summary>
        /// Operations this bridge implements, given the runtime that was found.
        /// </summary>
        /// <remarks>
        /// Derived from the runtime rather than hardcoded, because the engine turns this list into
        /// capability claims. A machine without the runtime must report no operations at all, and a
        /// runtime without a renderer must not advertise the formats it cannot produce.
        /// </remarks>
        private IReadOnlyList<string> SupportedOperations()
        {
            if (!_runtime.IsAvailable)
            {
                return new string[0];
            }

            var operations = new List<string>
            {
                "handshake",
                "inspect",
                "get-formulas",
                "get-parameters",
                "get-tables",
                "verify-database",
                "edit-session",
                "set-formula",
                "delete-formula",
                "add-parameter",
                "set-parameter",
                "delete-parameter",
                "add-group",
                "delete-group",
                "add-sort",
                "delete-sort",
                "add-running-total",
                "delete-running-total",
                "set-selection-formula",
                "set-text",
                "set-object-properties",
                "set-section-properties",
                "move-object",
                "set-page-setup",
                "add-text-object",
                "add-field-object",
                "delete-object",
            };

            // Table location and export both need a database or a renderer at run time, so their
            // availability is decided by the runtime probe rather than assumed.
            if (_runtime.SupportsDatabaseOperations)
            {
                operations.Add("set-command-sql");
                operations.Add("add-table");
                operations.Add("remove-table");
                operations.Add("set-datasource");
            }

            if (_runtime.SupportsExport)
            {
                operations.Add("export");
            }

            operations.Sort(StringComparer.Ordinal);
            return new ReadOnlyCollection<string>(operations);
        }

        private static string SuccessResponse(int id, string result)
        {
            var members = new List<KeyValuePair<string, string>>
            {
                new KeyValuePair<string, string>("id", id.ToString(CultureInfo.InvariantCulture)),
                new KeyValuePair<string, string>("ok", "true"),
                new KeyValuePair<string, string>("result", result),
            };

            return Json.WriteObject(members);
        }

        private static string ErrorResponse(int id, string code, string message)
        {
            var error = Json.WriteObject(
                new List<KeyValuePair<string, string>>
                {
                    new KeyValuePair<string, string>("code", Json.WriteString(code)),
                    new KeyValuePair<string, string>("message", Json.WriteString(message)),
                });

            var members = new List<KeyValuePair<string, string>>
            {
                new KeyValuePair<string, string>("id", id.ToString(CultureInfo.InvariantCulture)),
                new KeyValuePair<string, string>("ok", "false"),
                new KeyValuePair<string, string>("error", error),
            };

            return Json.WriteObject(members);
        }

        /// <summary>
        /// Best-effort recovery of the request id from a line that failed to parse.
        /// </summary>
        /// <remarks>
        /// The id is never guessed from position or order: only a leading <c>"id"</c> member written
        /// by the engine is accepted, and <c>-1</c> is returned otherwise. Sending a response for
        /// the wrong request would be worse than sending an unaddressable error.
        /// </remarks>
        private static int RecoveredId(string line)
        {
            const string marker = "\"id\"";
            var index = line.IndexOf(marker, StringComparison.Ordinal);
            if (index < 0)
            {
                return -1;
            }

            index += marker.Length;
            while (index < line.Length && (line[index] == ':' || char.IsWhiteSpace(line[index])))
            {
                index++;
            }

            var start = index;
            while (index < line.Length && char.IsDigit(line[index]))
            {
                index++;
            }

            int id;
            return start < index &&
                   int.TryParse(line.Substring(start, index - start), NumberStyles.Integer, CultureInfo.InvariantCulture, out id)
                ? id
                : -1;
        }
    }

    /// <summary>Version constants for the protocol.</summary>
    internal static class ProtocolVersion
    {
        public const string Value = "1.0";

        public const string BridgeVersion = "0.1.0";
    }

    /// <summary>Raised when an operation needs a runtime capability that is not present.</summary>
    internal sealed class RuntimeUnavailableException : Exception
    {
        public RuntimeUnavailableException(string message)
            : base(message)
        {
        }
    }

    internal sealed class UnsupportedOperationException : Exception
    {
        public UnsupportedOperationException(string message)
            : base(message)
        {
        }
    }

    /// <summary>Raised when a destructive edit is refused because the asset is still in use.</summary>
    internal sealed class AssetInUseException : Exception
    {
        public AssetInUseException(string message)
            : base(message)
        {
        }
    }

    internal sealed class DatabaseUnavailableException : Exception
    {
        public DatabaseUnavailableException(string message)
            : base(message)
        {
        }
    }

    internal sealed class PathRejectedException : Exception
    {
        public PathRejectedException(string message)
            : base(message)
        {
        }
    }
}
