using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.IO;
using System.Reflection;

namespace OpenReportOps.CrystalBridge.Reporting
{
    /// <summary>
    /// Detects whether the SAP Crystal Reports runtime is present and what it can do.
    /// </summary>
    /// <remarks>
    /// Everything the engine reports about Crystal support is derived from this probe, because
    /// capability claims must reflect the machine rather than a wish list. When the runtime is
    /// absent the bridge stays fully functional: it answers the handshake, reports no operations, and
    /// lets the engine produce installation guidance instead of a runtime crash.
    ///
    /// The runtime is loaded reflectively rather than through a compile-time reference. Two reasons:
    ///
    /// 1. The assemblies are proprietary and are not part of this repository. A hard reference would
    ///    make the project impossible to build without a licensed installation.
    /// 2. Reflection means a machine without the runtime can still run the bridge, which is what
    ///    makes the supported/unsupported distinction testable.
    ///
    /// The assembly name comes from SAP's documented .NET API. Nothing is redistributed here.
    /// </remarks>
    internal sealed class CrystalRuntime : IDisposable
    {
        /// <summary>Assembly that hosts the report engine types.</summary>
        private const string EngineAssembly = "CrystalDecisions.CrystalReports.Engine";

        /// <summary>Documented type name of the report document.</summary>
        private const string ReportDocumentType = "CrystalDecisions.CrystalReports.Engine.ReportDocument";

        private readonly List<string> _notes = new List<string>();

        private CrystalRuntime(bool isAvailable, string platform, string? version)
        {
            IsAvailable = isAvailable;
            Platform = platform;
            Version = version;
        }

        public bool IsAvailable { get; private set; }

        public string Platform { get; private set; }

        public string? Version { get; private set; }

        /// <summary>
        /// Whether operations that contact a database are usable.
        /// </summary>
        /// <remarks>
        /// The bridge reports these operations as implemented when the engine loaded, and leaves the
        /// final decision to a connection attempt. Claiming them as unavailable up front would be
        /// wrong: a report whose tables are already located can be edited without touching a
        /// database at all.
        /// </remarks>
        public bool SupportsDatabaseOperations
        {
            get { return IsAvailable; }
        }

        /// <summary>Whether export is usable at all.</summary>
        /// <remarks>
        /// Export is only offered when the engine assembly loaded. Individual renderers ship inside
        /// that assembly for modern runtimes, so the bridge does not invent a per-format probe it
        /// cannot actually perform; a missing renderer surfaces as an export failure with the
        /// engine's own message.
        /// </remarks>
        public bool SupportsExport
        {
            get { return IsAvailable; }
        }

        public IReadOnlyList<string> Notes
        {
            get { return new ReadOnlyCollection<string>(_notes); }
        }

        public static CrystalRuntime Detect(BridgeLog log)
        {
            var platform = Path.DirectorySeparatorChar == '\\' ? "win32" : "unix";

            try
            {
                var engine = Assembly.Load(EngineAssembly);
                var version = engine.GetName().Version;
                var runtime = new CrystalRuntime(true, platform, version == null ? null : version.ToString());
                runtime._notes.Add("runtime=available");
                log.Info("Crystal Reports runtime loaded: " + (runtime.Version ?? "unknown version"));
                return runtime;
            }
            catch (Exception exception)
            {
                // Absence is an expected state, not an error. The detail goes to stderr for local
                // troubleshooting, and the engine turns the state into installation guidance.
                log.Info("Crystal Reports runtime is not present: " + exception.GetType().Name);
                var runtime = new CrystalRuntime(false, platform, null);
                runtime._notes.Add("runtime=missing");

                // The engine treats a `=unavailable` note as a hard capability denial.
                runtime._notes.Add("renderer:pdf=unavailable");
                runtime._notes.Add("renderer:xlsx=unavailable");
                runtime._notes.Add("renderer:csv=unavailable");
                runtime._notes.Add("renderer:docx=unavailable");
                runtime._notes.Add("renderer:png=unavailable");
                return runtime;
            }
        }

        /// <summary>Loads a report document without the engine needing a compile-time reference.</summary>
        /// <remarks>
        /// Kept here so every entry point fails the same way when the runtime is missing, and so the
        /// reflective call is written once. The returned value is the SDK's <c>ReportDocument</c>; it
        /// is typed as <see cref="object"/> because the assembly may not be loadable at all.
        /// </remarks>
        public object CreateReportDocument()
        {
            RequireRuntime();

            var engine = Assembly.Load(EngineAssembly);
            var type = engine.GetType(ReportDocumentType, throwOnError: true);
            if (type == null)
            {
                throw new RuntimeUnavailableException("the Crystal Reports report engine type could not be loaded");
            }

            var instance = Activator.CreateInstance(type);
            if (instance == null)
            {
                throw new RuntimeUnavailableException("the Crystal Reports report engine could not be created");
            }

            return instance;
        }

        /// <summary>Throws when the runtime is absent. Used to fail early with clear wording.</summary>
        public void RequireRuntime()
        {
            if (!IsAvailable)
            {
                throw new RuntimeUnavailableException(
                    "the SAP Crystal Reports runtime is not installed, so the report cannot be opened");
            }
        }

        public void Dispose()
        {
            _notes.Clear();
        }
    }
}
