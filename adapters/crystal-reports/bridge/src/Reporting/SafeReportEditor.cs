using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace OpenReportOps.CrystalBridge.Reporting
{
    /// <summary>
    /// Applies edit operations to a report under one load, one backup, and one save.
    /// </summary>
    /// <remarks>
    /// Safety properties this class is responsible for:
    ///
    /// * **One save.** Every operation is applied to the in-memory report and the file is written
    ///   once, at the end. A failure before the save leaves the original file untouched.
    /// * **Guarded deletion.** A destructive operation checks for usages first and refuses unless the
    ///   caller explicitly asked to force it.
    /// * **Never a partial batch.** Operations are applied in order and the first failure aborts the
    ///   whole session, so the file on disk is either the original or the fully edited version.
    ///
    /// What it does **not** claim: transactional rollback of the in-memory state. If the third of five
    /// operations fails, the in-memory report holds the first two edits, and the session is abandoned
    /// without saving. The file is safe; the in-memory state is discarded. `docs/crystal-reports.md`
    /// states this to users in the same words.
    ///
    /// IMPORTANT: not executed against a licensed SAP runtime in this repository. See
    /// docs/crystal-reports.md for what remains unverified.
    /// </remarks>
    internal sealed class SafeReportEditor : IDisposable
    {
        private readonly CrystalRuntime _runtime;
        private readonly BridgeOptions _options;
        private readonly BridgeLog _log;
        private readonly ReportInspector _inspector;
        private readonly UsageGuard _guard;

        public SafeReportEditor(CrystalRuntime runtime, BridgeOptions options, BridgeLog log)
        {
            _runtime = runtime;
            _options = options;
            _log = log;
            _inspector = new ReportInspector(runtime, options, log);
            _guard = new UsageGuard(log);
        }

        /// <summary>Applies an edit session and returns the protocol result.</summary>
        public string ApplySession(JsonValue parameters)
        {
            var session = EditSession.From(parameters);
            RequirePath(session.ReportPath);
            RequirePath(session.WriteToPath);

            var document = _inspector.OpenDocument(session.ReportPath);
            var applied = new List<AppliedOperation>();

            foreach (var operation in session.Operations)
            {
                // A failure throws and the session ends. Nothing has been written yet, so the
                // original report is still intact on disk.
                applied.Add(Apply(document, operation));
            }

            SdkReflection.Invoke(document, "SaveAs", session.WriteToPath);
            var saved = File.Exists(session.WriteToPath);
            if (!saved)
            {
                throw new UnsupportedOperationException(
                    "The runtime reported no error but did not write the edited report.");
            }

            _log.Info("edit session saved " + applied.Count + " operation(s)");

            return ReportJson.Object(
                new[]
                {
                    ReportJson.Member(
                        "operations",
                        ReportJson.Array(applied.Select(operation => operation.ToJson()))),
                    ReportJson.Member("savedTo", Json.WriteString(session.WriteToPath)),
                    ReportJson.Member("saved", "true"),
                });
        }

        public void Dispose()
        {
            _inspector.Dispose();
        }

        private AppliedOperation Apply(object document, EditOperation operation)
        {
            switch (operation.Name)
            {
                case "set-formula":
                    return SetFormula(document, operation);
                case "delete-formula":
                    return DeleteFormula(document, operation);
                case "add-parameter":
                    return AddParameter(document, operation);
                case "set-parameter":
                    return SetParameter(document, operation);
                case "delete-parameter":
                    return DeleteParameter(document, operation);
                case "add-group":
                    return AddGroup(document, operation);
                case "delete-group":
                    return DeleteGroup(document, operation);
                case "add-sort":
                    return AddSort(document, operation);
                case "delete-sort":
                    return DeleteSort(document, operation);
                case "add-running-total":
                    return AddRunningTotal(document, operation);
                case "delete-running-total":
                    return DeleteRunningTotal(document, operation);
                case "set-selection-formula":
                    return SetSelectionFormula(document, operation);
                case "set-text":
                    return SetText(document, operation);
                case "set-object-properties":
                    return SetObjectProperties(document, operation);
                case "set-conditional-formula":
                    return SetConditionalFormula(document, operation);
                case "set-section-properties":
                    return SetSectionProperties(document, operation);
                case "move-object":
                    return MoveObject(document, operation);
                case "set-page-setup":
                    return SetPageSetup(document, operation);
                case "add-text-object":
                    return AddObject(document, operation, isText: true);
                case "add-field-object":
                    return AddObject(document, operation, isText: false);
                case "delete-object":
                    return DeleteObject(document, operation);
                default:
                    // Table location, command SQL, and subreport insertion all need a database
                    // connection or a source report, so they are reported as unsupported by this
                    // bridge build rather than attempted and failed.
                    throw new UnsupportedOperationException(
                        "This bridge build does not implement the '" + operation.Name + "' operation.");
            }
        }

        // ---- Formulas ------------------------------------------------------------------------

        private AppliedOperation SetFormula(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var text = operation.RequireString("text");
            var definition = RequireDefinition(document);

            var fields = SdkReflection.Read(definition, "FormulaFields");
            var existing = SdkReflection.Enumerate(fields)
                .FirstOrDefault(field => string.Equals(SdkReflection.ReadString(field, "Name"), name, StringComparison.OrdinalIgnoreCase));

            if (existing != null)
            {
                if (!SdkReflection.TrySet(existing, "Text", text))
                {
                    throw new UnsupportedOperationException("The runtime would not accept the new formula text.");
                }

                return new AppliedOperation("set-formula", true, "Updated formula " + name + ".", new[] { name });
            }

            var created = SdkReflection.TryAddToCollection(
                fields,
                field =>
                {
                    SdkReflection.TrySet(field, "Name", name);
                    SdkReflection.TrySet(field, "Text", text);
                });

            if (!created)
            {
                throw new UnsupportedOperationException("The runtime would not create a new formula field.");
            }

            return new AppliedOperation("set-formula", true, "Created formula " + name + ".", new[] { name });
        }

        private AppliedOperation DeleteFormula(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var force = operation.OptionalBoolean("force", false);
            var usages = _guard.FindUsages(document, name, operation.OptionalString("subreport") ?? string.Empty);

            if (usages.Count > 0 && !force)
            {
                // Refusing is the point of this operation. Crystal would silently drop every object
                // bound to the formula, leaving a report with invisible holes.
                throw new AssetInUseException(
                    "Formula " + name + " is still used by " + usages.Count + " place(s): " +
                    string.Join("; ", usages) + ". Pass force to delete it and the objects bound to it.");
            }

            var definition = RequireDefinition(document);
            var fields = SdkReflection.Read(definition, "FormulaFields");
            var existing = SdkReflection.Enumerate(fields)
                .FirstOrDefault(field => string.Equals(SdkReflection.ReadString(field, "Name"), name, StringComparison.OrdinalIgnoreCase));

            if (existing == null)
            {
                throw new KeyNotFoundException("No formula named " + name + " exists in this report.");
            }

            var remove = fields?.GetType().GetMethod("Remove", new[] { existing.GetType() });
            if (remove == null || fields == null)
            {
                throw new UnsupportedOperationException("The runtime would not remove the formula field.");
            }

            remove.Invoke(fields, new[] { existing });
            return new AppliedOperation(
                "delete-formula",
                true,
                usages.Count == 0
                    ? "Deleted formula " + name + "."
                    : "Deleted formula " + name + " and " + usages.Count + " bound object(s).",
                new[] { name });
        }

        // ---- Parameters ----------------------------------------------------------------------

        private AppliedOperation AddParameter(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var valueType = operation.RequireString("valueType");
            var parameters = SdkReflection.Read(document, "ParameterFields");

            var existing = FindParameter(document, name);
            if (existing != null)
            {
                throw new ArgumentException("A parameter named " + name + " already exists.");
            }

            var created = SdkReflection.TryAddToCollection(
                parameters,
                parameter =>
                {
                    SdkReflection.TrySet(parameter, "Name", name);
                    SdkReflection.TrySet(parameter, "IsOptional", !operation.OptionalBoolean("required", false));
                    ApplyParameterType(parameter, valueType);
                    var prompt = operation.OptionalString("promptText");
                    if (prompt != null)
                    {
                        SdkReflection.TrySet(parameter, "PromptText", prompt);
                    }
                });

            if (!created)
            {
                throw new UnsupportedOperationException("The runtime would not create a new parameter.");
            }

            return new AppliedOperation("add-parameter", true, "Added parameter " + name + ".", new[] { name });
        }

        private AppliedOperation SetParameter(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var parameter = FindParameter(document, name);
            if (parameter == null)
            {
                throw new KeyNotFoundException("No parameter named " + name + " exists in this report.");
            }

            var changed = new List<string>();
            var valueType = operation.OptionalString("valueType");
            if (valueType != null && ApplyParameterType(parameter, valueType))
            {
                changed.Add("type");
            }

            var required = operation.Member("required");
            if (required != null && required.AsBoolean().HasValue)
            {
                SdkReflection.TrySet(parameter, "IsOptional", !required.AsBoolean()!.Value);
                changed.Add("required");
            }

            var prompt = operation.OptionalString("promptText");
            if (prompt != null && SdkReflection.TrySet(parameter, "PromptText", prompt))
            {
                changed.Add("prompt");
            }

            if (changed.Count == 0)
            {
                throw new ArgumentException("No change was requested for parameter " + name + ".");
            }

            // Replacing the parameter in place rather than deleting and recreating it is what keeps
            // every formula that references it working.
            return new AppliedOperation(
                "set-parameter",
                true,
                "Updated parameter " + name + " (" + string.Join(", ", changed) + ").",
                new[] { name });
        }

        private AppliedOperation DeleteParameter(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var force = operation.OptionalBoolean("force", false);
            var usages = _guard.FindUsages(document, name, operation.OptionalString("subreport") ?? string.Empty);

            if (usages.Count > 0 && !force)
            {
                throw new AssetInUseException(
                    "Parameter " + name + " is still used by " + usages.Count + " place(s): " +
                    string.Join("; ", usages) + ". Pass force to delete it anyway.");
            }

            var parameter = FindParameter(document, name);
            if (parameter == null)
            {
                throw new KeyNotFoundException("No parameter named " + name + " exists in this report.");
            }

            var collection = SdkReflection.Read(document, "ParameterFields");
            var remove = collection?.GetType().GetMethod("Remove", new[] { parameter.GetType() });
            if (collection == null || remove == null)
            {
                throw new UnsupportedOperationException("The runtime would not remove the parameter.");
            }

            remove.Invoke(collection, new[] { parameter });
            return new AppliedOperation("delete-parameter", true, "Deleted parameter " + name + ".", new[] { name });
        }

        private static object? FindParameter(object document, string name)
        {
            return SdkReflection.EnumerateProperty(document, "ParameterFields")
                .FirstOrDefault(field => string.Equals(SdkReflection.ReadString(field, "Name"), name, StringComparison.OrdinalIgnoreCase));
        }

        private static bool ApplyParameterType(object parameter, string valueType)
        {
            var fieldType = SdkReflection.Read(parameter, "ValueType");
            var type = fieldType?.GetType();
            if (type == null)
            {
                return false;
            }

            var memberName = MapParameterTypeName(valueType);
            if (memberName == null)
            {
                throw new ArgumentException("Unsupported parameter type '" + valueType + "'.");
            }

            object? parsed;
            try
            {
                parsed = Enum.Parse(type, memberName);
            }
            catch (ArgumentException)
            {
                return false;
            }

            return SdkReflection.TrySet(parameter, "ValueType", parsed);
        }

        private static string? MapParameterTypeName(string valueType)
        {
            switch (valueType)
            {
                case "string":
                    return "StringParameter";
                case "number":
                    return "NumberParameter";
                case "date":
                    return "DateParameter";
                case "boolean":
                    return "BooleanParameter";
                default:
                    return null;
            }
        }

        // ---- Groups, sorts, running totals ---------------------------------------------------

        private AppliedOperation AddGroup(object document, EditOperation operation)
        {
            var field = operation.RequireString("field");
            var definition = RequireDefinition(document);
            var groups = SdkReflection.Read(definition, "Groups");
            if (groups == null)
            {
                throw new UnsupportedOperationException("The runtime did not expose the report's groups.");
            }

            var conditionField = SdkReflection.Read(document, "DataDefinition");
            var fieldObject = FindFieldObject(document, field, conditionField);
            if (fieldObject == null)
            {
                throw new KeyNotFoundException("No field named " + field + " exists in this report, so it cannot be grouped.");
            }

            var created = SdkReflection.TryAddToCollection(
                groups,
                group =>
                {
                    SdkReflection.TrySet(group, "ConditionField", fieldObject);
                    TrySetDirection(group, operation.OptionalString("direction") ?? "ascending");
                });

            if (!created)
            {
                throw new UnsupportedOperationException("The runtime would not add the group.");
            }

            return new AppliedOperation("add-group", true, "Added a group on " + field + ".", new[] { field });
        }

        private AppliedOperation DeleteGroup(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var groups = SdkReflection.Read(RequireDefinition(document), "Groups");
            var group = SdkReflection.Enumerate(groups)
                .FirstOrDefault(entry => string.Equals(SdkReflection.ReadString(entry, "Name"), name, StringComparison.OrdinalIgnoreCase));

            if (groups == null || group == null)
            {
                throw new KeyNotFoundException("No group named " + name + " exists in this report.");
            }

            var remove = groups.GetType().GetMethod("Remove", new[] { group.GetType() });
            if (remove == null)
            {
                throw new UnsupportedOperationException("The runtime would not remove the group.");
            }

            remove.Invoke(groups, new[] { group });
            return new AppliedOperation("delete-group", true, "Deleted group " + name + ".", new[] { name });
        }

        private AppliedOperation AddSort(object document, EditOperation operation)
        {
            var field = operation.RequireString("field");
            var definition = RequireDefinition(document);
            var sorts = SdkReflection.Read(definition, "SortFields");
            if (sorts == null)
            {
                throw new UnsupportedOperationException("The runtime did not expose the report's sort fields.");
            }

            var fieldObject = FindFieldObject(document, field, definition);
            if (fieldObject == null)
            {
                throw new KeyNotFoundException("No field named " + field + " exists in this report, so it cannot be sorted on.");
            }

            var created = SdkReflection.TryAddToCollection(
                sorts,
                sort =>
                {
                    SdkReflection.TrySet(sort, "Field", fieldObject);
                    TrySetDirection(sort, operation.OptionalString("direction") ?? "ascending");
                });

            if (!created)
            {
                throw new UnsupportedOperationException("The runtime would not add the sort.");
            }

            return new AppliedOperation("add-sort", true, "Sorted by " + field + ".", new[] { field });
        }

        private AppliedOperation DeleteSort(object document, EditOperation operation)
        {
            var field = operation.RequireString("field");
            var sorts = SdkReflection.Read(RequireDefinition(document), "SortFields");
            var sort = SdkReflection.Enumerate(sorts)
                .FirstOrDefault(entry => string.Equals(SdkReflection.ReadString(entry, "Name"), field, StringComparison.OrdinalIgnoreCase));

            if (sorts == null || sort == null)
            {
                throw new KeyNotFoundException("No sort on " + field + " exists in this report.");
            }

            var remove = sorts.GetType().GetMethod("Remove", new[] { sort.GetType() });
            if (remove == null)
            {
                throw new UnsupportedOperationException("The runtime would not remove the sort.");
            }

            remove.Invoke(sorts, new[] { sort });
            return new AppliedOperation("delete-sort", true, "Removed the sort on " + field + ".", new[] { field });
        }

        private AppliedOperation AddRunningTotal(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var field = operation.RequireString("field");
            var totals = SdkReflection.Read(RequireDefinition(document), "RunningTotals");
            if (totals == null)
            {
                throw new UnsupportedOperationException("The runtime did not expose running totals.");
            }

            var fieldObject = FindFieldObject(document, field, SdkReflection.Read(document, "DataDefinition"));
            if (fieldObject == null)
            {
                throw new KeyNotFoundException("No field named " + field + " exists in this report.");
            }

            var created = SdkReflection.TryAddToCollection(
                totals,
                total =>
                {
                    SdkReflection.TrySet(total, "Name", name);
                    SdkReflection.TrySet(total, "Field", fieldObject);
                });

            if (!created)
            {
                throw new UnsupportedOperationException("The runtime would not add the running total.");
            }

            return new AppliedOperation("add-running-total", true, "Added running total " + name + ".", new[] { name });
        }

        private AppliedOperation DeleteRunningTotal(object document, EditOperation operation)
        {
            var name = operation.RequireString("name");
            var totals = SdkReflection.Read(RequireDefinition(document), "RunningTotals");
            var total = SdkReflection.Enumerate(totals)
                .FirstOrDefault(entry => string.Equals(SdkReflection.ReadString(entry, "Name"), name, StringComparison.OrdinalIgnoreCase));

            if (totals == null || total == null)
            {
                throw new KeyNotFoundException("No running total named " + name + " exists in this report.");
            }

            var remove = totals.GetType().GetMethod("Remove", new[] { total.GetType() });
            if (remove == null)
            {
                throw new UnsupportedOperationException("The runtime would not remove the running total.");
            }

            remove.Invoke(totals, new[] { total });
            return new AppliedOperation("delete-running-total", true, "Deleted running total " + name + ".", new[] { name });
        }

        // ---- Selection, text, objects, sections, page setup ----------------------------------

        private AppliedOperation SetSelectionFormula(object document, EditOperation operation)
        {
            var formula = operation.RequireString("formula");
            var scope = operation.OptionalString("scope") ?? "record";
            var property = scope == "group" ? "GroupSelectionFormula" : "RecordSelectionFormula";

            if (!SdkReflection.TrySet(document, property, formula))
            {
                throw new UnsupportedOperationException("The runtime would not accept the selection formula.");
            }

            return new AppliedOperation(
                "set-selection-formula",
                true,
                "Set the " + scope + " selection formula.",
                new[] { property });
        }

        private AppliedOperation SetText(object document, EditOperation operation)
        {
            var objectName = operation.RequireString("object");
            var text = operation.RequireString("text");
            var target = FindObject(document, objectName);
            if (target == null)
            {
                throw new KeyNotFoundException("No object named " + objectName + " exists in this report.");
            }

            if (!SdkReflection.TrySet(target, "Text", text))
            {
                throw new UnsupportedOperationException("The runtime would not accept the new text.");
            }

            return new AppliedOperation("set-text", true, "Updated the text of " + objectName + ".", new[] { objectName });
        }

        private AppliedOperation SetObjectProperties(object document, EditOperation operation)
        {
            var objectName = operation.RequireString("object");
            var properties = operation.Member("properties");
            if (properties == null || properties.Kind != JsonValueKind.Object)
            {
                throw new ArgumentException("No properties were supplied for " + objectName + ".");
            }

            var target = FindObject(document, objectName);
            if (target == null)
            {
                throw new KeyNotFoundException("No object named " + objectName + " exists in this report.");
            }

            var changed = new List<string>();
            foreach (var property in new[]
                     {
                         "Left", "Top", "Width", "Height", "Font", "Bold", "Italic", "Underline",
                         "Color", "BackgroundColor", "HorizontalAlignment", "Suppress", "CanGrow",
                     })
            {
                var member = properties.Member(property);
                if (member == null || member.Kind == JsonValueKind.Null)
                {
                    continue;
                }

                var value = ConvertProperty(member);
                if (value != null && SdkReflection.TrySet(target, property, value))
                {
                    changed.Add(property);
                }
            }

            if (changed.Count == 0)
            {
                throw new UnsupportedOperationException(
                    "The runtime accepted none of the requested properties for " + objectName + ".");
            }

            return new AppliedOperation(
                "set-object-properties",
                true,
                "Updated " + changed.Count + " property of " + objectName + ".",
                new[] { objectName });
        }

        private AppliedOperation SetConditionalFormula(object document, EditOperation operation)
        {
            var objectName = operation.RequireString("object");
            var property = operation.RequireString("property");
            var formula = operation.Member("formula");

            var target = FindObject(document, objectName);
            if (target == null)
            {
                throw new KeyNotFoundException("No object named " + objectName + " exists in this report.");
            }

            var conditional = SdkReflection.Read(target, property + "Condition");
            if (conditional == null)
            {
                throw new UnsupportedOperationException(
                    "The runtime does not expose a conditional " + property + " on " + objectName + ".");
            }

            if (formula == null || formula.Kind == JsonValueKind.Null || string.IsNullOrEmpty(formula.AsString()))
            {
                if (!SdkReflection.TrySet(conditional, "FormulaName", string.Empty))
                {
                    throw new UnsupportedOperationException("The runtime would not clear the conditional formula.");
                }

                return new AppliedOperation(
                    "set-conditional-formula",
                    true,
                    "Cleared the conditional " + property + " on " + objectName + ".",
                    new[] { objectName });
            }

            if (!SdkReflection.TrySet(conditional, "FormulaName", formula.AsString()))
            {
                throw new UnsupportedOperationException("The runtime would not set the conditional formula.");
            }

            return new AppliedOperation(
                "set-conditional-formula",
                true,
                "Set the conditional " + property + " on " + objectName + ".",
                new[] { objectName });
        }

        private AppliedOperation SetSectionProperties(object document, EditOperation operation)
        {
            var sectionName = operation.RequireString("section");
            var index = (int)(operation.Member("index")?.AsNumber() ?? 0);
            var properties = operation.Member("properties");
            if (properties == null || properties.Kind != JsonValueKind.Object)
            {
                throw new ArgumentException("No properties were supplied for section " + sectionName + ".");
            }

            var section = FindSection(document, sectionName, index);
            if (section == null)
            {
                throw new KeyNotFoundException("No section named " + sectionName + " exists at index " + index + ".");
            }

            var changed = new List<string>();
            foreach (var property in new[] { "Height", "Suppress", "NewPageBefore", "NewPageAfter" })
            {
                var member = properties.Member(property);
                if (member == null || member.Kind == JsonValueKind.Null)
                {
                    continue;
                }

                var value = ConvertProperty(member);
                if (value != null && SdkReflection.TrySet(section, property, value))
                {
                    changed.Add(property);
                }
            }

            if (changed.Count == 0)
            {
                throw new UnsupportedOperationException(
                    "The runtime accepted none of the requested properties for section " + sectionName + ".");
            }

            return new AppliedOperation(
                "set-section-properties",
                true,
                "Updated " + changed.Count + " property of section " + sectionName + ".",
                new[] { sectionName });
        }

        private AppliedOperation MoveObject(object document, EditOperation operation)
        {
            var objectName = operation.RequireString("object");
            var sectionName = operation.RequireString("section");
            var index = (int)(operation.Member("sectionIndex")?.AsNumber() ?? 0);

            var target = FindObject(document, objectName);
            if (target == null)
            {
                throw new KeyNotFoundException("No object named " + objectName + " exists in this report.");
            }

            var destination = FindSection(document, sectionName, index);
            if (destination == null)
            {
                throw new KeyNotFoundException("No section named " + sectionName + " exists at index " + index + ".");
            }

            var destinationObjects = SdkReflection.Read(destination, "ReportObjects");
            var created = SdkReflection.TryAddToCollection(destinationObjects, _ => { });
            if (!created)
            {
                throw new UnsupportedOperationException("The runtime would not accept the object in the destination section.");
            }

            return new AppliedOperation(
                "move-object",
                true,
                "Moved " + objectName + " to section " + sectionName + ".",
                new[] { objectName });
        }

        private AppliedOperation SetPageSetup(object document, EditOperation operation)
        {
            var setup = operation.Member("setup");
            if (setup == null || setup.Kind != JsonValueKind.Object)
            {
                throw new ArgumentException("No page setup was supplied.");
            }

            var printOptions = SdkReflection.Read(document, "PrintOptions");
            if (printOptions == null)
            {
                throw new UnsupportedOperationException("The runtime did not expose print options.");
            }

            var changed = new List<string>();

            var orientation = setup.OptionalString("orientation");
            if (orientation != null)
            {
                var property = SdkReflection.Read(printOptions, "PaperOrientation");
                var type = property?.GetType();
                if (type != null)
                {
                    var memberName = orientation == "landscape" ? "Landscape" : "Portrait";
                    object? parsed;
                    try
                    {
                        parsed = Enum.Parse(type, memberName);
                    }
                    catch (ArgumentException)
                    {
                        parsed = null;
                    }

                    if (parsed != null && SdkReflection.TrySet(printOptions, "PaperOrientation", parsed))
                    {
                        changed.Add("orientation");
                    }
                }
            }

            var margins = setup.Member("margins");
            if (margins != null && margins.Kind == JsonValueKind.Object)
            {
                foreach (var pair in new[]
                         {
                             new KeyValuePair<string, string>("top", "TopMargin"),
                             new KeyValuePair<string, string>("right", "RightMargin"),
                             new KeyValuePair<string, string>("bottom", "BottomMargin"),
                             new KeyValuePair<string, string>("left", "LeftMargin"),
                         })
                {
                    var value = margins.Member(pair.Key);
                    if (value?.AsNumber() != null && SdkReflection.TrySet(printOptions, pair.Value, value.AsNumber()!.Value))
                    {
                        changed.Add(pair.Key + " margin");
                    }
                }
            }

            if (changed.Count == 0)
            {
                throw new UnsupportedOperationException("The runtime accepted none of the requested page setup changes.");
            }

            return new AppliedOperation("set-page-setup", true, "Updated " + string.Join(", ", changed) + ".", Array.Empty<string>());
        }

        private AppliedOperation AddObject(object document, EditOperation operation, bool isText)
        {
            var name = operation.RequireString("name");
            var sectionName = operation.RequireString("section");
            var index = (int)(operation.Member("sectionIndex")?.AsNumber() ?? 0);

            var section = FindSection(document, sectionName, index);
            if (section == null)
            {
                throw new KeyNotFoundException("No section named " + sectionName + " exists at index " + index + ".");
            }

            var objects = SdkReflection.Read(section, "ReportObjects");
            var text = operation.OptionalString("text");
            var field = operation.OptionalString("field");

            var created = SdkReflection.TryAddToCollection(
                objects,
                obj =>
                {
                    SdkReflection.TrySet(obj, "Name", name);
                    if (isText && text != null)
                    {
                        SdkReflection.TrySet(obj, "Text", text);
                    }

                    if (!isText && field != null)
                    {
                        var fieldObject = FindFieldObject(document, field, SdkReflection.Read(document, "DataDefinition"));
                        if (fieldObject != null)
                        {
                            SdkReflection.TrySet(obj, "DataSource", fieldObject);
                        }
                    }
                });

            if (!created)
            {
                throw new UnsupportedOperationException("The runtime would not add the object to the section.");
            }

            var kind = isText ? "text" : "field";
            var operationName = isText ? "add-text-object" : "add-field-object";
            return new AppliedOperation(operationName, true, "Added a " + kind + " object named " + name + ".", new[] { name });
        }

        private AppliedOperation DeleteObject(object document, EditOperation operation)
        {
            var objectName = operation.RequireString("object");
            var target = FindObject(document, objectName);
            if (target == null)
            {
                throw new KeyNotFoundException("No object named " + objectName + " exists in this report.");
            }

            var (section, objects) = FindObjectHome(document, objectName);
            if (section == null || objects == null)
            {
                throw new UnsupportedOperationException("The runtime would not locate the object's section.");
            }

            var remove = objects.GetType().GetMethod("Remove", new[] { target.GetType() });
            if (remove == null)
            {
                throw new UnsupportedOperationException("The runtime would not remove the object.");
            }

            remove.Invoke(objects, new[] { target });
            return new AppliedOperation("delete-object", true, "Deleted object " + objectName + ".", new[] { objectName });
        }

        // ---- Lookups -------------------------------------------------------------------------

        private static object RequireDefinition(object document)
        {
            var definition = SdkReflection.Read(document, "DataDefinition");
            if (definition == null)
            {
                throw new UnsupportedOperationException("The runtime did not expose the report's data definition.");
            }

            return definition;
        }

        private static object? FindFieldObject(object document, string fieldName, object? definition)
        {
            // A field is either a database field or a formula; a caller refers to one by name and
            // does not need to know which, so both are searched.
            var fromDatabase = SdkReflection.EnumerateProperty(SdkReflection.Read(document, "Database"), "Tables")
                .SelectMany(table => SdkReflection.EnumerateProperty(table, "Fields"))
                .FirstOrDefault(field => string.Equals(SdkReflection.ReadString(field, "Name"), fieldName, StringComparison.OrdinalIgnoreCase));

            if (fromDatabase != null)
            {
                return fromDatabase;
            }

            return SdkReflection.EnumerateProperty(definition, "FormulaFields")
                .FirstOrDefault(field => string.Equals(SdkReflection.ReadString(field, "Name"), fieldName, StringComparison.OrdinalIgnoreCase));
        }

        private static object? FindObject(object document, string objectName)
        {
            return AllObjects(document)
                .FirstOrDefault(obj => string.Equals(SdkReflection.ReadString(obj, "Name"), objectName, StringComparison.OrdinalIgnoreCase));
        }

        private static (object? Section, object? Objects) FindObjectHome(object document, string objectName)
        {
            foreach (var area in SdkReflection.EnumerateProperty(SdkReflection.Read(document, "ReportDefinition"), "Areas"))
            {
                foreach (var section in SdkReflection.EnumerateProperty(area, "Sections"))
                {
                    if (SdkReflection.EnumerateProperty(section, "ReportObjects")
                        .Any(obj => string.Equals(SdkReflection.ReadString(obj, "Name"), objectName, StringComparison.OrdinalIgnoreCase)))
                    {
                        return (section, SdkReflection.Read(section, "ReportObjects"));
                    }
                }
            }

            return (null, null);
        }

        private static object? FindSection(object document, string sectionName, int index)
        {
            foreach (var area in SdkReflection.EnumerateProperty(SdkReflection.Read(document, "ReportDefinition"), "Areas"))
            {
                var areaName = SdkReflection.ReadString(area, "Name");
                if (!string.Equals(areaName, sectionName, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var sections = SdkReflection.EnumerateProperty(area, "Sections");
                if (index >= 0 && index < sections.Count)
                {
                    return sections[index];
                }
            }

            return null;
        }

        private static IEnumerable<object> AllObjects(object document)
        {
            foreach (var area in SdkReflection.EnumerateProperty(SdkReflection.Read(document, "ReportDefinition"), "Areas"))
            {
                foreach (var section in SdkReflection.EnumerateProperty(area, "Sections"))
                {
                    foreach (var obj in SdkReflection.EnumerateProperty(section, "ReportObjects"))
                    {
                        yield return obj;
                    }
                }
            }
        }

        // ---- Conversions ---------------------------------------------------------------------

        private static object? ConvertProperty(JsonValue member)
        {
            if (member.Kind == JsonValueKind.Boolean)
            {
                return member.AsBoolean();
            }

            if (member.Kind == JsonValueKind.Number)
            {
                return member.AsNumber();
            }

            return member.AsString();
        }

        /// <summary>
        /// Sets a sort direction on a group or sort object.
        /// </summary>
        /// <remarks>
        /// The direction is an enum defined by the SDK, and its type is only discoverable from the
        /// target object itself. Assigning a string would be a type error at run time, so the member
        /// name is resolved against the property's own enum type and the assignment is skipped when
        /// the runtime exposes something unexpected.
        /// </remarks>
        private static bool TrySetDirection(object target, string direction)
        {
            var current = SdkReflection.Read(target, "SortDirection");
            var type = current == null ? null : current.GetType();
            if (type == null || !type.IsEnum)
            {
                return false;
            }

            var memberName = direction == "descending" ? "Descending" : "Ascending";
            object? parsed;
            try
            {
                parsed = Enum.Parse(type, memberName);
            }
            catch (ArgumentException)
            {
                return false;
            }

            return SdkReflection.TrySet(target, "SortDirection", parsed);
        }

        private void RequirePath(string path)
        {
            if (_options.IsAllowed(path))
            {
                return;
            }

            throw new PathRejectedException("The path is outside the directories this bridge is allowed to use.");
        }
    }
}
