using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;

namespace OpenReportOps.CrystalBridge.Reporting
{
    /// <summary>
    /// The only place that touches SAP SDK members by name.
    /// </summary>
    /// <remarks>
    /// The Crystal Reports assemblies are proprietary and cannot be referenced at build time, so
    /// every SDK call goes through reflection. Concentrating that in one file means a member renamed
    /// between runtime versions fails in a single, identifiable place instead of silently returning
    /// nothing somewhere deep in an inspection result.
    ///
    /// Every helper returns null or an empty sequence rather than throwing when a member is absent.
    /// A runtime that lacks an optional collection is a supported state: the inspector reports it as
    /// "not read" through the coverage flags, and the engine then says so rather than claiming the
    /// report has no such items.
    /// </remarks>
    internal static class SdkReflection
    {
        private const BindingFlags Instance = BindingFlags.Public | BindingFlags.Instance;

        /// <summary>Reads a property, or null when it is absent or its getter throws.</summary>
        public static object? Read(object? target, string propertyName)
        {
            if (target == null)
            {
                return null;
            }

            var property = target.GetType().GetProperty(propertyName, Instance);
            if (property == null || !property.CanRead)
            {
                return null;
            }

            try
            {
                return property.GetValue(target, null);
            }
            catch (TargetInvocationException)
            {
                // The runtime raises for a property whose prerequisites are missing, for example a
                // connection-dependent property on an unconnected report. That is an expected state.
                return null;
            }
        }

        /// <summary>Reads a property and converts it to a string.</summary>
        public static string? ReadString(object? target, string propertyName)
        {
            var value = Read(target, propertyName);
            if (value == null)
            {
                return null;
            }

            var text = value as string ?? Convert.ToString(value, CultureInfo.InvariantCulture);
            return string.IsNullOrEmpty(text) ? null : text;
        }

        /// <summary>Reads a property and converts it to a double.</summary>
        public static double? ReadNumber(object? target, string propertyName)
        {
            var value = Read(target, propertyName);
            if (value == null)
            {
                return null;
            }

            if (value is double number)
            {
                return number;
            }

            try
            {
                return Convert.ToDouble(value, CultureInfo.InvariantCulture);
            }
            catch (Exception)
            {
                return null;
            }
        }

        /// <summary>Reads a property and converts it to a boolean.</summary>
        public static bool ReadBoolean(object? target, string propertyName, bool fallback)
        {
            var value = Read(target, propertyName);
            if (value is bool flag)
            {
                return flag;
            }

            return value == null ? fallback : fallback;
        }

        /// <summary>Enumerates a collection property, tolerating a missing or non-enumerable value.</summary>
        public static IReadOnlyList<object> Enumerate(object? collection)
        {
            if (collection == null)
            {
                return Array.Empty<object>();
            }

            var enumerable = collection as IEnumerable;
            if (enumerable == null || collection is string)
            {
                return Array.Empty<object>();
            }

            var items = new List<object>();
            foreach (var item in enumerable)
            {
                if (item != null)
                {
                    items.Add(item);
                }
            }

            return items;
        }

        /// <summary>Enumerates a collection property of <paramref name="target"/>.</summary>
        public static IReadOnlyList<object> EnumerateProperty(object? target, string propertyName)
        {
            return Enumerate(Read(target, propertyName));
        }

        /// <summary>Sets a property when it exists and is writable. Returns whether it was set.</summary>
        /// <remarks>
        /// Written as a "try" because a runtime may expose a read-only view of a collection that is
        /// otherwise mutable through a different API. The caller decides what an unset property means.
        /// </remarks>
        public static bool TrySet(object? target, string propertyName, object? value)
        {
            if (target == null)
            {
                return false;
            }

            var property = target.GetType().GetProperty(propertyName, Instance);
            if (property == null || !property.CanWrite)
            {
                return false;
            }

            try
            {
                property.SetValue(target, value, null);
                return true;
            }
            catch (Exception)
            {
                return false;
            }
        }

        /// <summary>Calls a parameterless-or-simple method by name, ignoring an absent method.</summary>
        public static object? Invoke(object? target, string methodName, params object?[] arguments)
        {
            if (target == null)
            {
                return null;
            }

            var types = arguments.Select(argument => argument == null ? typeof(object) : argument.GetType()).ToArray();
            var method = target.GetType().GetMethod(methodName, types);
            if (method == null)
            {
                return null;
            }

            try
            {
                return method.Invoke(target, arguments);
            }
            catch (TargetInvocationException)
            {
                // SDK methods raise for a range of legitimate reasons, and the caller has already
                // decided which of them are fatal for the operation at hand.
                return null;
            }
        }

        /// <summary>Returns the enum member of <paramref name="typeName"/> matching a name, or null.</summary>
        public static object? ParseEnum(Assembly assembly, string typeName, string memberName)
        {
            var type = assembly.GetType(typeName);
            if (type == null || !type.IsEnum)
            {
                return null;
            }

            try
            {
                return Enum.Parse(type, memberName);
            }
            catch (ArgumentException)
            {
                return null;
            }
        }

        /// <summary>
        /// Creates an instance and calls <c>Add</c> on a strongly typed collection.
        /// </summary>
        /// <remarks>
        /// The SDK's collections are typed, so <c>IList.Add</c> will not accept an arbitrary object;
        /// the element type has to be discovered and an instance created from it.
        /// </remarks>
        public static bool TryAddToCollection(object? collection, Action<object> populate)
        {
            var add = collection?.GetType().GetMethod("Add");
            if (collection == null || add == null)
            {
                return false;
            }

            var parameters = add.GetParameters();
            if (parameters.Length != 1)
            {
                return false;
            }

            var elementType = parameters[0].ParameterType;
            object? element;
            try
            {
                element = Activator.CreateInstance(elementType);
            }
            catch (Exception)
            {
                return false;
            }

            if (element == null)
            {
                return false;
            }

            populate(element);
            add.Invoke(collection, new[] { element });
            return true;
        }
    }
}
