using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace OpenReportOps.CrystalBridge
{
    /// <summary>
    /// JSON serialisation and message shapes for the bridge protocol.
    /// </summary>
    /// <remarks>
    /// The bridge deliberately does not depend on a JSON library. It targets .NET Framework 4.8,
    /// where the choice is a NuGet package or the ageing <c>System.Web.Extensions</c> serializer;
    /// neither is worth a dependency for the handful of shapes this process exchanges. Parsing is a
    /// small, explicit reader instead, and anything it cannot parse is reported as a protocol error
    /// rather than guessed at.
    ///
    /// Only what the protocol actually needs is supported: objects, arrays, strings, numbers,
    /// booleans, and null. Nothing here executes or evaluates input.
    /// </remarks>
    internal static class Json
    {
        public static string WriteString(string? value)
        {
            if (value == null)
            {
                return "null";
            }

            var builder = new StringBuilder(value.Length + 2);
            builder.Append('"');
            foreach (var character in value)
            {
                switch (character)
                {
                    case '"':
                        builder.Append("\\\"");
                        break;
                    case '\\':
                        builder.Append("\\\\");
                        break;
                    case '\n':
                        builder.Append("\\n");
                        break;
                    case '\r':
                        builder.Append("\\r");
                        break;
                    case '\t':
                        builder.Append("\\t");
                        break;
                    case '\b':
                        builder.Append("\\b");
                        break;
                    case '\f':
                        builder.Append("\\f");
                        break;
                    default:
                        if (character < ' ')
                        {
                            builder.Append("\\u");
                            builder.Append(((int)character).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            builder.Append(character);
                        }

                        break;
                }
            }

            builder.Append('"');
            return builder.ToString();
        }

        public static string WriteNumber(double value)
        {
            return value.ToString("R", CultureInfo.InvariantCulture);
        }

        public static string WriteObject(IEnumerable<KeyValuePair<string, string>> members)
        {
            var builder = new StringBuilder();
            builder.Append('{');
            var first = true;
            foreach (var member in members)
            {
                if (!first)
                {
                    builder.Append(',');
                }

                first = false;
                builder.Append(WriteString(member.Key));
                builder.Append(':');
                builder.Append(member.Value);
            }

            builder.Append('}');
            return builder.ToString();
        }

        public static string WriteArray(IEnumerable<string> items)
        {
            return "[" + string.Join(",", items) + "]";
        }

        public static string WriteStringArray(IEnumerable<string> items)
        {
            return WriteArray(items.Select(WriteString));
        }

        /// <summary>Builds a member list in a deterministic order.</summary>
        /// <remarks>
        /// Deterministic ordering matters because the engine's tests compare bridge payloads. A
        /// <c>Dictionary</c> enumeration order is not guaranteed, so every payload builder sorts.
        /// </remarks>
        public static IReadOnlyList<KeyValuePair<string, string>> SortedMembers(
            IEnumerable<KeyValuePair<string, string>> members)
        {
            return members
                .OrderBy(member => member.Key, StringComparer.Ordinal)
                .ToList();
        }
    }

    /// <summary>A parsed request line.</summary>
    internal sealed class BridgeRequest
    {
        public int Id { get; set; }

        public string Operation { get; set; } = string.Empty;

        public JsonValue Parameters { get; set; } = JsonValue.Null;

        public string Protocol { get; set; } = string.Empty;
    }

    /// <summary>Minimal JSON value used to read request parameters.</summary>
    internal sealed class JsonValue
    {
        public static readonly JsonValue Null = new JsonValue(JsonValueKind.Null, null);

        private readonly JsonValueKind _kind;
        private readonly object? _value;

        private JsonValue(JsonValueKind kind, object? value)
        {
            _kind = kind;
            _value = value;
        }

        public JsonValueKind Kind
        {
            get { return _kind; }
        }

        public static JsonValue FromString(string value)
        {
            return new JsonValue(JsonValueKind.String, value);
        }

        public static JsonValue FromNumber(double value)
        {
            return new JsonValue(JsonValueKind.Number, value);
        }

        public static JsonValue FromBoolean(bool value)
        {
            return new JsonValue(JsonValueKind.Boolean, value);
        }

        public static JsonValue FromObject(Dictionary<string, JsonValue> members)
        {
            return new JsonValue(JsonValueKind.Object, members);
        }

        public static JsonValue FromArray(List<JsonValue> items)
        {
            return new JsonValue(JsonValueKind.Array, items);
        }

        public string? AsString()
        {
            return _kind == JsonValueKind.String ? (string?)_value : null;
        }

        public double? AsNumber()
        {
            return _kind == JsonValueKind.Number ? (double?)_value : null;
        }

        public bool? AsBoolean()
        {
            return _kind == JsonValueKind.Boolean ? (bool?)_value : null;
        }

        /// <summary>Returns a member of an object, or null when absent or not an object.</summary>
        public JsonValue? Member(string name)
        {
            if (_kind != JsonValueKind.Object)
            {
                return null;
            }

            var members = (Dictionary<string, JsonValue>)_value!;
            JsonValue? found;
            return members.TryGetValue(name, out found) ? found : null;
        }

        public IReadOnlyList<JsonValue> Items()
        {
            return _kind == JsonValueKind.Array
                ? (IReadOnlyList<JsonValue>)_value!
                : Array.Empty<JsonValue>();
        }

        /// <summary>Reads a required string member, throwing when it is missing.</summary>
        public string RequireString(string name)
        {
            var member = Member(name);
            var value = member == null ? null : member.AsString();
            // An explicit null and length check rather than `string.IsNullOrEmpty`. The .NET Framework
            // reference assemblies predate nullable annotations, so `IsNullOrEmpty` carries no
            // null-state information and the compiler could not see that `value` is non-null on the
            // non-nullable return below. Testing `value == null` directly narrows it without needing a
            // null-forgiving operator.
            if (value == null || value.Length == 0)
            {
                throw new ProtocolException("parameter '" + name + "' must be a non-empty string");
            }

            return value;
        }

        public string? OptionalString(string name)
        {
            var member = Member(name);
            return member == null ? null : member.AsString();
        }

        public bool OptionalBoolean(string name, bool fallback)
        {
            var member = Member(name);
            var value = member == null ? null : member.AsBoolean();
            return value ?? fallback;
        }
    }

    internal enum JsonValueKind
    {
        Null,
        Boolean,
        Number,
        String,
        Array,
        Object,
    }

    /// <summary>Raised when a request cannot be understood. Reported, never fatal.</summary>
    internal sealed class ProtocolException : Exception
    {
        public ProtocolException(string message)
            : base(message)
        {
        }
    }

    /// <summary>Parses the subset of JSON the protocol uses.</summary>
    internal sealed class JsonReader
    {
        private const int MaxDepth = 64;

        private readonly string _text;
        private int _position;

        private JsonReader(string text)
        {
            _text = text;
        }

        public static JsonValue Parse(string text)
        {
            var reader = new JsonReader(text);
            reader.SkipWhitespace();
            var value = reader.ReadValue(0);
            reader.SkipWhitespace();
            if (reader._position != reader._text.Length)
            {
                throw new ProtocolException("unexpected trailing content");
            }

            return value;
        }

        private JsonValue ReadValue(int depth)
        {
            if (depth > MaxDepth)
            {
                throw new ProtocolException("request nesting is too deep");
            }

            if (_position >= _text.Length)
            {
                throw new ProtocolException("unexpected end of input");
            }

            var character = _text[_position];
            switch (character)
            {
                case '{':
                    return ReadObject(depth);
                case '[':
                    return ReadArray(depth);
                case '"':
                    return JsonValue.FromString(ReadString());
                case 't':
                    Expect("true");
                    return JsonValue.FromBoolean(true);
                case 'f':
                    Expect("false");
                    return JsonValue.FromBoolean(false);
                case 'n':
                    Expect("null");
                    return JsonValue.Null;
                default:
                    return JsonValue.FromNumber(ReadNumber());
            }
        }

        private JsonValue ReadObject(int depth)
        {
            var members = new Dictionary<string, JsonValue>(StringComparer.Ordinal);
            _position++;
            SkipWhitespace();
            if (Peek() == '}')
            {
                _position++;
                return JsonValue.FromObject(members);
            }

            while (true)
            {
                SkipWhitespace();
                if (Peek() != '"')
                {
                    throw new ProtocolException("expected a property name");
                }

                var name = ReadString();
                SkipWhitespace();
                if (Peek() != ':')
                {
                    throw new ProtocolException("expected ':' after a property name");
                }

                _position++;
                SkipWhitespace();
                members[name] = ReadValue(depth + 1);
                SkipWhitespace();

                var next = Peek();
                if (next == ',')
                {
                    _position++;
                    continue;
                }

                if (next == '}')
                {
                    _position++;
                    return JsonValue.FromObject(members);
                }

                throw new ProtocolException("expected ',' or '}' in an object");
            }
        }

        private JsonValue ReadArray(int depth)
        {
            var items = new List<JsonValue>();
            _position++;
            SkipWhitespace();
            if (Peek() == ']')
            {
                _position++;
                return JsonValue.FromArray(items);
            }

            while (true)
            {
                SkipWhitespace();
                items.Add(ReadValue(depth + 1));
                SkipWhitespace();

                var next = Peek();
                if (next == ',')
                {
                    _position++;
                    continue;
                }

                if (next == ']')
                {
                    _position++;
                    return JsonValue.FromArray(items);
                }

                throw new ProtocolException("expected ',' or ']' in an array");
            }
        }

        private string ReadString()
        {
            _position++;
            var builder = new StringBuilder();

            while (true)
            {
                if (_position >= _text.Length)
                {
                    throw new ProtocolException("unterminated string");
                }

                var character = _text[_position++];
                if (character == '"')
                {
                    return builder.ToString();
                }

                if (character != '\\')
                {
                    builder.Append(character);
                    continue;
                }

                if (_position >= _text.Length)
                {
                    throw new ProtocolException("unterminated escape sequence");
                }

                var escape = _text[_position++];
                switch (escape)
                {
                    case '"':
                        builder.Append('"');
                        break;
                    case '\\':
                        builder.Append('\\');
                        break;
                    case '/':
                        builder.Append('/');
                        break;
                    case 'b':
                        builder.Append('\b');
                        break;
                    case 'f':
                        builder.Append('\f');
                        break;
                    case 'n':
                        builder.Append('\n');
                        break;
                    case 'r':
                        builder.Append('\r');
                        break;
                    case 't':
                        builder.Append('\t');
                        break;
                    case 'u':
                        if (_position + 4 > _text.Length)
                        {
                            throw new ProtocolException("truncated unicode escape");
                        }

                        var hex = _text.Substring(_position, 4);
                        int code;
                        if (!int.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code))
                        {
                            throw new ProtocolException("invalid unicode escape");
                        }

                        builder.Append((char)code);
                        _position += 4;
                        break;
                    default:
                        throw new ProtocolException("unsupported escape sequence");
                }
            }
        }

        private double ReadNumber()
        {
            var start = _position;
            if (Peek() == '-')
            {
                _position++;
            }

            while (_position < _text.Length)
            {
                var character = _text[_position];
                if ((character >= '0' && character <= '9') || character == '.' || character == 'e' || character == 'E' ||
                    character == '+' || character == '-')
                {
                    _position++;
                    continue;
                }

                break;
            }

            var text = _text.Substring(start, _position - start);
            double value;
            if (!double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value))
            {
                throw new ProtocolException("invalid number: " + text);
            }

            return value;
        }

        private void SkipWhitespace()
        {
            while (_position < _text.Length && char.IsWhiteSpace(_text[_position]))
            {
                _position++;
            }
        }

        private char Peek()
        {
            return _position < _text.Length ? _text[_position] : '\0';
        }

        private void Expect(string literal)
        {
            if (_position + literal.Length > _text.Length ||
                string.CompareOrdinal(_text, _position, literal, 0, literal.Length) != 0)
            {
                throw new ProtocolException("expected " + literal);
            }

            _position += literal.Length;
        }
    }

    /// <summary>Parses a request line into a <see cref="BridgeRequest"/>.</summary>
    internal static class RequestReader
    {
        public static BridgeRequest Read(string line)
        {
            var value = JsonReader.Parse(line);
            var id = value.Member("id");
            var operation = value.Member("operation");
            var protocol = value.Member("protocol");
            var parameters = value.Member("params");

            var request = new BridgeRequest
            {
                Id = (int)(id == null || id.AsNumber() == null ? -1 : id.AsNumber()!.Value),
                Operation = operation == null ? string.Empty : operation.AsString() ?? string.Empty,
                Protocol = protocol == null ? string.Empty : protocol.AsString() ?? string.Empty,
                Parameters = parameters ?? JsonValue.Null,
            };

            if (request.Id < 0)
            {
                throw new ProtocolException("request 'id' must be a non-negative integer");
            }

            if (request.Operation.Length == 0)
            {
                throw new ProtocolException("request 'operation' must be a non-empty string");
            }

            return request;
        }
    }
}
