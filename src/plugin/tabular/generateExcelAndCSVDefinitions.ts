import fs from "fs-extra";
import type { JSONSchema7, JSONSchema7Object } from "json-schema";
import { utils, write } from "xlsx";
import type { SpecJsonSchemaRoot } from "../../generated/spec/spec-v1/types/index.js";
import { resolveConfiguredPath } from "../../generationContext.js";
import { log, logWritten } from "../../util/log.js";
import { loadYaml } from "../../util/yaml.js";

export interface OrdSimplifiedTableFormat {
  entityName: string;
  propertyName: string;
  isPropertyMandatory: boolean;
  propertyType: string;
}

export async function generateExcelAndCsvDefinitions(
  mainSpecSourceFilePaths: string[],
  outputPath: string,
): Promise<void> {
  for (const specSourceFilePath of mainSpecSourceFilePaths) {
    const specJsonSchemaRoot = loadYaml(
      fs.readFileSync(resolveConfiguredPath(specSourceFilePath)).toString(),
    ) as SpecJsonSchemaRoot;
    if (!specJsonSchemaRoot.title) {
      log.error(
        `Root JSON Schema object has no "title" property, skipping CSV and Excel generation for file: ${specSourceFilePath}`,
      );
    } else {
      const headers = ["Entity Name", "Property Name", "Mandatory", "Property Type"];
      const ordArray = generateSimplifiedDefinitionsTable(specJsonSchemaRoot);
      const csvContent = convertOrdArrayToString(headers, ordArray);

      await writeCsvFiles(outputPath, specJsonSchemaRoot.title, csvContent);
      await writeExcelFiles(outputPath, specJsonSchemaRoot.title, headers, ordArray);
    }
  }
}

export function generateSimplifiedDefinitionsTable(documentSchema: SpecJsonSchemaRoot): OrdSimplifiedTableFormat[] {
  const ordTable: OrdSimplifiedTableFormat[] = [];
  for (const jsonSchemaObjectId in documentSchema.definitions) {
    const jsonSchemaObject = documentSchema.definitions[jsonSchemaObjectId] as JSONSchema7;
    const entityName = getEntityName(jsonSchemaObject, jsonSchemaObjectId);
    const requiredList = jsonSchemaObject.required;
    if (jsonSchemaObject.properties) {
      for (const propertyName in jsonSchemaObject.properties) {
        const property = jsonSchemaObject.properties[propertyName] as JSONSchema7Object;
        const propertyType: string = getPropertyType(property, propertyName);
        const isMandatory = checkIfPropertyIsMandatory(requiredList, propertyName);
        ordTable.push({
          entityName: entityName,
          propertyName: propertyName,
          isPropertyMandatory: isMandatory,
          propertyType: propertyType,
        });
      }
    }
  }
  return ordTable;
}

function getEntityName(jsonSchemaObject: JSONSchema7, fallbackId: string): string {
  if (jsonSchemaObject.title && typeof jsonSchemaObject.title === "string") {
    return jsonSchemaObject.title;
  }
  return fallbackId;
}

function getPropertyType(property: JSONSchema7Object, propertyName: string): string {
  if (!property) {
    return "unknown";
  }
  if (typeof property.type === "string" && property.type === "array") {
    const items = property.items as JSONSchema7;
    return `array<${detectJsonSchemaObjType(items, propertyName)}>`;
  }
  return detectJsonSchemaObjType(property, propertyName);
}

function detectJsonSchemaObjType(jsonSchemaObj: JSONSchema7Object | JSONSchema7, _propertyName: string): string {
  if (!jsonSchemaObj) {
    return "unknown";
  }
  if (jsonSchemaObj.$ref && typeof jsonSchemaObj.$ref === "string") {
    return getJsonSchemaObjTypeFromRef(jsonSchemaObj.$ref);
  } else if (typeof jsonSchemaObj.type === "string") {
    return jsonSchemaObj.type;
  } else if (Array.isArray(jsonSchemaObj.type)) {
    return jsonSchemaObj.type.join("|");
  } else if (jsonSchemaObj.anyOf && Array.isArray(jsonSchemaObj.anyOf)) {
    return jsonSchemaObj.anyOf
      .map((obj): string => {
        obj = obj as JSONSchema7Object;
        if (obj.$ref && typeof obj.$ref === "string") {
          return getJsonSchemaObjTypeFromRef(obj.$ref);
        }
        return "unknown";
      })
      .join("|");
  }
  return "unknown";
}

function getJsonSchemaObjTypeFromRef(ref: string): string {
  return ref.replace("#/definitions/", "");
}

function checkIfPropertyIsMandatory(requiredList: string[] | undefined, propertyName: string): boolean {
  if (requiredList && Array.isArray(requiredList)) {
    return requiredList.includes(propertyName);
  }
  return false;
}

function convertOrdArrayToString(headers: string[], ordTable: OrdSimplifiedTableFormat[]): string {
  const rows = ordTable.map((obj): string => Object.values(obj).join(","));
  const csvContent = [headers, ...rows].join("\n");
  return csvContent;
}

async function writeCsvFiles(outputPath: string, schemaTitle: string, csvContent: string): Promise<void> {
  const filePath = `${outputPath}/${schemaTitle}.csv`;
  await fs.outputFile(resolveConfiguredPath(filePath), csvContent);
  logWritten(filePath);
}

async function writeExcelFiles(
  outputPath: string,
  schemaTitle: string,
  headers: string[],
  data: OrdSimplifiedTableFormat[],
): Promise<void> {
  const rows = data.map(({ entityName, propertyName, isPropertyMandatory, propertyType }) => [
    entityName,
    propertyName,
    isPropertyMandatory,
    propertyType,
  ]);
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([headers, ...rows]), "Sheet 1");
  const filePath = `${outputPath}/${schemaTitle}.xlsx`;
  await fs.outputFile(
    resolveConfiguredPath(filePath),
    write(workbook, { bookType: "xlsx", type: "buffer", compression: true }),
  );
  logWritten(filePath);
}
