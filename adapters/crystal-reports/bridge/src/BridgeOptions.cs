using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;

namespace OpenReportOps.CrystalBridge
{
    /// <summary>Command line options for the bridge.</summary>
    public sealed class BridgeOptions
    {
        public const string HelpText =
            "Usage: openreportops-crystal-bridge [options]\n" +
            "\n" +
            "Options:\n" +
            "  --allowed-root <dir>  Only operate on reports inside this directory. Repeatable.\n" +
            "  --log-level <level>   error | warn | info | debug (default: warn).\n" +
            "  --probe               Report runtime availability on stderr and exit.\n" +
            "  --help                Show this text.\n" +
            "\n" +
            "The bridge speaks line-delimited JSON on stdin and stdout and never opens a TCP port.\n" +
            "The SAP Crystal Reports runtime is proprietary and is not distributed with this project.";

        private readonly List<string> _allowedRoots = new List<string>();

        private BridgeOptions()
        {
        }

        /// <summary>
        /// Directories the bridge is permitted to read and write inside.
        /// </summary>
        /// <remarks>
        /// Resolved with <see cref="Path.GetFullPath(string)"/> once at start-up so a containment
        /// check cannot be defeated later by a relative path. Empty means "no restriction", which is
        /// only appropriate when the caller is a local, trusted developer; the engine always
        /// validates containment itself as well.
        /// </remarks>
        public IReadOnlyList<string> AllowedRoots
        {
            get { return _allowedRoots; }
        }

        public LogLevel LogLevel { get; private set; } = LogLevel.Warn;

        public bool Probe { get; private set; }

        public bool ShowHelp { get; private set; }

        public static BridgeOptions Parse(string[] args)
        {
            var options = new BridgeOptions();

            for (var index = 0; index < args.Length; index++)
            {
                var argument = args[index];
                switch (argument)
                {
                    case "--help":
                    case "-h":
                        options.ShowHelp = true;
                        break;

                    case "--probe":
                        options.Probe = true;
                        break;

                    case "--allowed-root":
                        options._allowedRoots.Add(ResolveRoot(RequireValue(args, ref index, argument)));
                        break;

                    case "--log-level":
                        options.LogLevel = ParseLogLevel(RequireValue(args, ref index, argument));
                        break;

                    default:
                        throw new ArgumentException("unknown option: " + argument);
                }
            }

            return options;
        }

        /// <summary>
        /// True when <paramref name="path"/> is inside one of the allowed roots.
        /// </summary>
        /// <remarks>
        /// The comparison is case-insensitive on Windows and is performed on fully resolved paths.
        /// A trailing separator is appended before comparison so that a sibling directory sharing a
        /// name prefix, such as <c>C:\reports-backup</c> against <c>C:\reports</c>, is not accepted.
        /// </remarks>
        public bool IsAllowed(string path)
        {
            if (_allowedRoots.Count == 0)
            {
                return true;
            }

            string full = Path.GetFullPath(path);
            foreach (var root in _allowedRoots)
            {
                var rootWithSeparator = root.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                    ? root
                    : root + Path.DirectorySeparatorChar;

                if (string.Equals(full, root, StringComparison.OrdinalIgnoreCase) ||
                    full.StartsWith(rootWithSeparator, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }

            return false;
        }

        private static string ResolveRoot(string value)
        {
            var full = Path.GetFullPath(value);
            if (!Directory.Exists(full))
            {
                throw new ArgumentException("allowed root does not exist: " + value);
            }

            return full.TrimEnd(Path.DirectorySeparatorChar);
        }

        private static string RequireValue(string[] args, ref int index, string option)
        {
            if (index + 1 >= args.Length)
            {
                throw new ArgumentException("option " + option + " requires a value");
            }

            index++;
            return args[index];
        }

        private static LogLevel ParseLogLevel(string value)
        {
            switch (value.ToLowerInvariant())
            {
                case "error":
                    return LogLevel.Error;
                case "warn":
                    return LogLevel.Warn;
                case "info":
                    return LogLevel.Info;
                case "debug":
                    return LogLevel.Debug;
                default:
                    throw new ArgumentException("unknown log level: " + value);
            }
        }
    }

    public enum LogLevel
    {
        Error = 0,
        Warn = 1,
        Info = 2,
        Debug = 3,
    }

    /// <summary>Writes bridge diagnostics to stderr.</summary>
    /// <remarks>
    /// stderr only, never stdout: stdout carries the protocol, and a stray log line there would
    /// desynchronise the stream. The engine keeps the last few kilobytes for local troubleshooting
    /// and never forwards it to an MCP client, because runtime messages contain file paths.
    /// </remarks>
    public sealed class BridgeLog
    {
        private readonly LogLevel _level;
        private readonly object _gate = new object();

        public BridgeLog(LogLevel level)
        {
            _level = level;
        }

        public void Error(string message)
        {
            Write(LogLevel.Error, message);
        }

        public void Warn(string message)
        {
            Write(LogLevel.Warn, message);
        }

        public void Info(string message)
        {
            Write(LogLevel.Info, message);
        }

        public void Debug(string message)
        {
            Write(LogLevel.Debug, message);
        }

        private void Write(LogLevel level, string message)
        {
            if (level > _level)
            {
                return;
            }

            lock (_gate)
            {
                Console.Error.WriteLine(
                    string.Format(
                        CultureInfo.InvariantCulture,
                        "[{0}] {1:yyyy-MM-ddTHH:mm:ssZ} {2}",
                        level.ToString().ToLowerInvariant(),
                        DateTime.UtcNow,
                        message));
                Console.Error.Flush();
            }
        }
    }
}
