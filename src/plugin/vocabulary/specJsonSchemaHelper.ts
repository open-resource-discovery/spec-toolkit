import { log } from "../../util/log.js";
import type { SpecJsonSchemaWithUmsSupport } from "./types.js";

/** Capitalizes the first letter. */
export function capitalizeFirstLetter(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Converts an arbitrary token (`odata-v2`, `terms of use`) to camelCase (`odataV2`, `termsOfUse`)
 * for use inside a minted IRI local name. Characters that are not letters or digits act as separators.
 */
export function toCamelCase(value: string): string {
  const parts = value.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length === 0) {
    return value;
  }
  return parts
    .map((part, index) => (index === 0 ? part.charAt(0).toLowerCase() + part.slice(1) : capitalizeFirstLetter(part)))
    .join("");
}

/** Whether a property (or its array items) declares an association via `x-association-target`. */
export function isAssociation(property: SpecJsonSchemaWithUmsSupport): boolean {
  const schema = property.items || property;
  return !!schema["x-association-target"];
}

/** Whether a property is a "complex" enum expressed as `oneOf` of `const` values. */
export function isComplexEnum(property: SpecJsonSchemaWithUmsSupport): boolean {
  const schema = property.items || property;
  if (!schema.oneOf || schema.oneOf.length === 0) {
    return false;
  }
  return schema.oneOf.every((entry) => entry.const !== undefined);
}

/** Whether a property is an "extensible" enum expressed as `anyOf` of a free string plus `const` values. */
export function isExtensibleEnum(property: SpecJsonSchemaWithUmsSupport): boolean {
  const schema = property.items || property;
  if (!schema.anyOf) {
    return false;
  }
  let constCount = 0;
  let stringCount = 0;
  for (const entry of schema.anyOf) {
    if (entry.const !== undefined) {
      constCount++;
    } else if (entry.type === "string") {
      stringCount++;
    }
  }
  return constCount > 0 && stringCount > 0;
}

export interface EnumEntry {
  value: string;
  description?: string | undefined;
}

/**
 * Extracts controlled values from the three enum shapes the toolkit supports:
 * plain `enum`, `oneOf` of `const`, and `anyOf` of `const` (+ a free string branch).
 * Returns `undefined` when the property is not an enum.
 */
export function getEnumEntries(property: SpecJsonSchemaWithUmsSupport): EnumEntry[] | undefined {
  const schema = property.items || property;

  if (isComplexEnum(property) || isExtensibleEnum(property)) {
    const branches = schema.oneOf || schema.anyOf || [];
    const entries: EnumEntry[] = [];
    for (const branch of branches) {
      if (branch.const !== undefined) {
        entries.push({ value: String(branch.const), description: branch.description });
      }
    }
    return entries;
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((value) => ({ value: String(value) }));
  }

  return undefined;
}

/** Returns the referenced definition name for a `$ref` (on the property or its array items). */
export function getReferenceName(property: SpecJsonSchemaWithUmsSupport): string | undefined {
  const ref = property.$ref || property.items?.$ref;
  return ref ? ref.replace("#/definitions/", "").split("/")[0] : undefined;
}

/** Returns the first association target definition name from `x-association-target`. */
export function getAssociationTargetName(property: SpecJsonSchemaWithUmsSupport): string | undefined {
  const schema = property.items || property;
  const targets = schema["x-association-target"];
  if (!targets || targets.length === 0) {
    return undefined;
  }
  // A target is like "#/definitions/Vendor" or "#/definitions/Vendor/ordId"; take the definition name.
  return targets[0].replace("#/definitions/", "").split("/")[0];
}

/** Maps a scalar JSON Schema property to an `xsd:` datatype CURIE. */
export function toXsdDatatype(property: SpecJsonSchemaWithUmsSupport): string {
  const schema = property.items || property;
  if (schema.format === "date-time") {
    return "xsd:dateTime";
  }
  if (schema.format === "date") {
    return "xsd:date";
  }
  switch (schema.type) {
    case "integer":
      return "xsd:integer";
    case "number":
      return "xsd:decimal";
    case "boolean":
      return "xsd:boolean";
    default:
      return "xsd:string";
  }
}

/** Whether the property models an array (`type: array` with `items`). */
export function isArrayProperty(property: SpecJsonSchemaWithUmsSupport): boolean {
  return !!property.items;
}

/**
 * Normalizes a property schema to the subset that determines its *identity* for global consolidation.
 * Presentation-only keys (examples, description, title) are dropped: an anchored property is
 * structurally equal across all its usages, so structural equality is the faithful, dependency-free
 * proxy for "defined via the same YAML anchor".
 */
export function propertyIdentityKey(property: SpecJsonSchemaWithUmsSupport): string {
  const schema = property.items || property;
  const identity = {
    array: !!property.items,
    type: schema.type,
    format: schema.format,
    pattern: schema.pattern,
    minLength: schema.minLength,
    maxLength: schema.maxLength,
    minimum: schema.minimum,
    maximum: schema.maximum,
    $ref: schema.$ref,
    association: schema["x-association-target"],
    enum: getEnumEntries(property)?.map((entry) => entry.value),
  };
  return JSON.stringify(identity);
}

/** Logs an informational message about a skipped or tolerated construct. */
export function warnOnce(seen: Set<string>, key: string, message: string): void {
  if (seen.has(key)) {
    return;
  }
  seen.add(key);
  log.warn(message);
}
