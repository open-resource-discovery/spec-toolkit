import type { SpecJsonSchema, SpecJsonSchemaRoot } from "../generated/spec/spec-v1/types/index.js";
import { detectExtensibleEnum, detectOneOfEnum } from "../markdown/generateMarkdownUtils.js";

/**
 * Prepare a Spec JSON Schema file, so it is easier to work with.
 *
 * This will do some pre-processing and enrichment:
 * * Adding missing `title` properties
 */
export function preprocessSpecJsonSchema(jsonSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  // Deep clone, just to avoid accidental mutations of input
  let result = JSON.parse(JSON.stringify(jsonSchema));

  result = removeNullProperties(result);

  result.definitions = result.definitions || {};
  for (const definitionName in result.definitions) {
    const definition = result.definitions[definitionName];

    if (!definition.title) {
      definition.title = definitionName;
    }
  }

  return result;
}

/**
 * Convert x-ref-to-doc- to proper $ref
 *
 * So far we use x-ref-to-doc to create a link from a spec extension back to the core spec
 * After we merge the extensions and the core spec into one JSON Schema file, we can use a standard (local) $ref pointer
 */
export function convertRefToDocToStandardRef(jsonSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  // Deep clone, just to avoid accidental mutations of input
  const result = JSON.parse(JSON.stringify(jsonSchema));
  result.definitions = result.definitions || {};
  for (const definitionName in result.definitions) {
    const definition = result.definitions[definitionName];
    if (definition["x-ref-to-doc"]) {
      definition.$ref = definition["x-ref-to-doc"].ref;
    }

    if (definition.properties) {
      for (const propertyName in definition.properties) {
        const property = definition.properties[propertyName];
        if (property["x-ref-to-doc"]) {
          property.$ref = property["x-ref-to-doc"].ref;
        }
      }
    }
  }

  return result;
}

/**
 * Workaround for enums expressed as oneOf const
 * -> oneOf is not well presented in SwaggerUI
 * -> oneOf is not supported by the JSON Schema to TS library
 *
 * This will convert oneOf that represents an enum back to regular enums
 * Mutating function!
 *
 * @see https://github.com/json-schema-org/json-schema-spec/issues/57#issuecomment-247861695
 */
export function convertOneOfEnum(documentSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  // Workaround for enums expressed as oneOf const
  // -> oneOf is not supported by the JSON Schema to TS library
  for (const jsonSchemaObjectId in documentSchema.definitions) {
    const jsonSchemaObject = documentSchema.definitions[jsonSchemaObjectId];

    if (jsonSchemaObject.properties) {
      for (const propertyName in jsonSchemaObject.properties) {
        const property = jsonSchemaObject.properties[propertyName];
        const propertyItems = property.items;

        if (property.oneOf && detectOneOfEnum(property)) {
          property.enum = [];
          for (const oneOfItem of property.oneOf) {
            if (oneOfItem.const) {
              property.enum.push(oneOfItem.const);
            }
          }
          delete property.oneOf;
        } else if (propertyItems?.oneOf && detectOneOfEnum(propertyItems)) {
          // Do the same for .items
          propertyItems.enum = [];
          for (const oneOfItem of propertyItems.oneOf) {
            if (oneOfItem.const) {
              propertyItems.enum.push(oneOfItem.const);
            }
          }
          delete property.oneOf;
        }
      }
    }
  }
  return documentSchema;
}

/**
 * Workaround for extensible enums expressed as anyOf const
 * -> const is not supported by the JSON Schema to TS library
 *
 * This will convert anyOf const that represents an extensible enum back to anyOf enums
 * Mutating function!
 *
 * @see https://github.com/json-schema-org/json-schema-spec/issues/57#issuecomment-247861695
 */
export function convertAnyOfEnum(documentSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  // Workaround for enums expressed as oneOf const
  // -> oneOf is not supported by the JSON Schema to TS library
  for (const jsonSchemaObjectId in documentSchema.definitions) {
    const jsonSchemaObject = documentSchema.definitions[jsonSchemaObjectId];

    if (jsonSchemaObject.properties) {
      for (const propertyName in jsonSchemaObject.properties) {
        const property = jsonSchemaObject.properties[propertyName];
        const propertyItems = property.items;

        if (property.anyOf && detectExtensibleEnum(property)) {
          for (const anyOfItem of property.anyOf) {
            if (anyOfItem.const) {
              anyOfItem.enum = [anyOfItem.const];
              delete anyOfItem.const;
            }
          }
        } else if (propertyItems?.anyOf && detectExtensibleEnum(propertyItems)) {
          // Do the same for .items
          for (const anyOfItem of propertyItems.anyOf) {
            if (anyOfItem.const) {
              anyOfItem.enum = [anyOfItem.const];
              delete anyOfItem.const;
            }
          }
        }
      }
    }
  }

  return documentSchema;
}

/**
 * Workaround for allOf with if/then
 * -> if/then/else is not supported by the JSON Schema to TS library
 *
 * This will convert allOf with if/then $refs back to oneOf $refs
 * Mutating function!
 *
 * Feature request: @see https://github.com/bcherny/json-schema-to-typescript/issues/426
 *
 * Why we use allOf if if/then in json schema spec?:
 * @see https://json-schema.org/understanding-json-schema/reference/conditionals#ifthenelse
 * @see https://github.com/orgs/json-schema-org/discussions/529#discussioncomment-7569552
 */
export function convertAllOfWithIfThenDiscriminatorToOneOf(documentSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  for (const jsonSchemaObjectId in documentSchema.definitions) {
    const jsonSchemaObject = documentSchema.definitions[jsonSchemaObjectId];
    const allOf = jsonSchemaObject.allOf;
    if (allOf) {
      const allOfReferences: SpecJsonSchema[] = [];
      for (const allOfItem of allOf) {
        if (allOfItem.if && allOfItem.then?.$ref) {
          allOfReferences.push({ $ref: allOfItem.then.$ref });
        } else {
        }
      }
      jsonSchemaObject.oneOf = [...allOfReferences];
      delete jsonSchemaObject.allOf;
    }
  }
  return documentSchema;
}

/**
 * Will remove descriptions from objects which should only carry a `$ref` pointer
 * The description is used by the human readable interface documentation,
 * but it causes problems (e.g. duplicates) for the TypeScript definition generation
 */
export function removeDescriptionsFromRefPointers(jsonSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  if (jsonSchema.definitions) {
    for (const definitionName in jsonSchema.definitions) {
      const definition = jsonSchema.definitions[definitionName];
      if (definition.$ref && definition.description) {
        delete definition.description;
      }
      if (definition.properties) {
        for (const propertyName in definition.properties) {
          const property = definition.properties[propertyName];
          if (property.$ref && property.description) {
            delete property.description;
          }
          // Also remove x-introduced-in-version as we use this for documentation as well
          if (property.$ref && property["x-introduced-in-version"]) {
            delete property["x-introduced-in-version"];
          }
        }
      }
    }
  }
  return jsonSchema;
}

/**
 * Clean up all x- properties from schema
 *
 */
export function removeAllExtensionProperties(jsonSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  return JSON.parse(
    JSON.stringify(jsonSchema, (key, val) => {
      return key.startsWith("x-") ? undefined : val;
    }),
  );
}

const DATA_VALUE_KEYWORDS = new Set(["examples", "default", "const", "enum"]);
const SUBSCHEMA_MAP_KEYWORDS = new Set(["properties", "patternProperties", "definitions", "$defs", "dependencies"]);

function stripTsTypeKeywords(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => stripTsTypeKeywords(item));
  }
  if (!node || typeof node !== "object") {
    return node;
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(node)) {
    // `tsType` is a json-schema-to-typescript authoring hint, not a standard JSON Schema keyword.
    if (key === "tsType" && typeof val === "string") {
      continue;
    }
    if (DATA_VALUE_KEYWORDS.has(key)) {
      result[key] = val;
    } else if (SUBSCHEMA_MAP_KEYWORDS.has(key) && val && typeof val === "object" && !Array.isArray(val)) {
      const cleanedMap: Record<string, unknown> = {};
      for (const [memberName, memberSchema] of Object.entries(val)) {
        cleanedMap[memberName] = stripTsTypeKeywords(memberSchema);
      }
      result[key] = cleanedMap;
    } else {
      result[key] = stripTsTypeKeywords(val);
    }
  }
  return result;
}

/**
 * Clean up non-standard extension properties (`x-*` and `tsType`) from the emitted JSON Schema.
 *
 */
export function removeSomeExtensionProperties(
  jsonSchema: SpecJsonSchemaRoot,
  preservedCoreSpecificXProperties: string[] = [],
  preservedPluginSpecificXProperties: ReadonlySet<string> = new Set(),
): SpecJsonSchemaRoot {
  // If this is the case when spec-toolkit self documents it's own spec schema, we want to keep all x- properties as part of the generated documentation
  if (jsonSchema.$id?.includes("spec.schema.json") && jsonSchema.title?.includes("Spec Json Schema Root")) {
    return jsonSchema;
  }

  const withoutXProps = JSON.parse(
    JSON.stringify(jsonSchema, (key, val) => {
      return key.startsWith("x-") &&
        !preservedPluginSpecificXProperties.has(key) &&
        preservedCoreSpecificXProperties.indexOf(key) < 0
        ? undefined
        : val;
    }),
  );

  return stripTsTypeKeywords(withoutXProps) as SpecJsonSchemaRoot;
}

/**
 * Clean up x- properties which should not appear in final schema
 *
 * Done in a very generic manner
 */
export function removeNullProperties(jsonSchema: SpecJsonSchemaRoot): SpecJsonSchemaRoot {
  return JSON.parse(
    JSON.stringify(jsonSchema, (_key, val) => {
      return val === null ? undefined : val;
    }),
  );
}
