using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace OpenReportOps.CrystalBridge
{
    /// <summary>Entry point for the Crystal Reports bridge.</summary>
    /// <remarks>
    /// The bridge is deliberately narrow: it owns the interaction with the SAP Crystal Reports
    /// runtime and nothing else. Validation, dependency analysis, path policy, and every
    /// user-facing message live in the TypeScript engine, so this process stays small enough to
    /// review.
    ///
    /// Protocol: one JSON object per line on stdin (requests) and stdout (responses). Anything that
    /// is not a response goes to stderr, which the engine captures for local diagnostics and never
    /// forwards to a client.
    ///
    /// Exit codes: 0 clean exit, 2 invalid arguments, 4 unexpected failure.
    /// </remarks>
    public static class Program
    {
        public static async Task<int> Main(string[] args)
        {
            BridgeOptions options;
            try
            {
                options = BridgeOptions.Parse(args);
            }
            catch (ArgumentException exception)
            {
                Console.Error.WriteLine("openreportops-crystal-bridge: " + exception.Message);
                Console.Error.WriteLine(BridgeOptions.HelpText);
                return 2;
            }

            if (options.ShowHelp)
            {
                Console.Error.WriteLine(BridgeOptions.HelpText);
                return 0;
            }

            var log = new BridgeLog(options.LogLevel);

            try
            {
                using (var host = new BridgeHost(options, log))
                {
                    if (options.Probe)
                    {
                        return host.Probe();
                    }

                    using (var cancellation = new CancellationTokenSource())
                    {
                        Console.CancelKeyPress += (_, eventArgs) =>
                        {
                            eventArgs.Cancel = true;
                            cancellation.Cancel();
                        };

                        return await host
                            .RunAsync(Console.In, Console.Out, cancellation.Token)
                            .ConfigureAwait(false);
                    }
                }
            }
            catch (Exception exception)
            {
                // A defect must be loud locally and opaque remotely: the detail goes to stderr for
                // a developer, and the engine surfaces its own fixed wording instead.
                log.Error("unexpected failure: " + exception);
                return 4;
            }
        }
    }

    /// <summary>Reads lines from a reader without buffering more than one line at a time.</summary>
    internal static class LineReader
    {
        /// <summary>
        /// Reads the next non-empty line, or null at end of stream.
        /// </summary>
        /// <remarks>
        /// Line-delimited framing means a single unbounded line could exhaust memory, so the length
        /// is capped. A request larger than the cap is a protocol violation rather than a request
        /// to handle: no legitimate edit payload approaches this size.
        /// </remarks>
        public static async Task<string?> ReadLineAsync(TextReader reader, int maxLength, CancellationToken cancellationToken)
        {
            var builder = new StringBuilder(256);
            var buffer = new char[1];

            while (true)
            {
                cancellationToken.ThrowIfCancellationRequested();

                var read = await reader.ReadAsync(buffer, 0, 1).ConfigureAwait(false);
                if (read == 0)
                {
                    return builder.Length == 0 ? null : builder.ToString();
                }

                var character = buffer[0];
                if (character == '\n')
                {
                    var line = builder.ToString().TrimEnd('\r');
                    if (line.Length == 0)
                    {
                        builder.Clear();
                        continue;
                    }

                    return line;
                }

                builder.Append(character);
                if (builder.Length > maxLength)
                {
                    throw new InvalidOperationException(
                        "request exceeded the maximum line length of " + maxLength.ToString(CultureInfo.InvariantCulture) + " characters");
                }
            }
        }
    }
}
