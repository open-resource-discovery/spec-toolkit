import path from "node:path";
import spawnAsync from "@expo/spawn-async";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import fs from "fs-extra";
import * as yaml from "js-yaml";
import type { SpecToolkitConfigurationDocument } from "../generated/spec-toolkit-config/spec-v1/types/spec-toolkit-config.js";
import { expectTypeScriptToCompile } from "../testHelpers/expectTypeScriptToCompile.js";
import { afterAll, beforeAll, describe, expect, test } from "../testHelpers/nodeTest.js";

describe("CLI e2e: tsType stripped from emitted JSON Schema", () => {
  const cliBin = "node";
  const cliScriptPath = "./dist/cli.js";
  const tmpTestDataName = "tmpTestData-cli-e2e-tstype-stripping";
  const tmpTestOutputName = "tmpTestOutput-cli-e2e-tstype-stripping";
  const tmpTestData = path.join(process.cwd(), "src", "__tests__", tmpTestDataName);
  const tmpTestOutput = path.join(process.cwd(), "src", "__tests__", tmpTestOutputName);

  beforeAll(() => {
    fs.ensureDirSync(tmpTestOutput);
    fs.ensureDirSync(tmpTestData);

    const schema = {
      $schema: "http://json-schema.org/draft-07/schema#",
      title: "Tombstone Spec",
      type: "object",
      properties: {
        tombstones: {
          type: "array",
          items: { $ref: "#/definitions/Tombstone" },
        },
        metadata: { $ref: "#/definitions/LiteralTsTypeProperty" },
      },
      definitions: {
        Tombstone: {
          title: "Tombstone",
          type: "object",
          description: "Exactly one identity MUST be present.",
          tsType:
            "{ removalDate: string; [key: string]: unknown } & ({ ordId: string; groupId?: never } | { ordId?: never; groupId: string })",
          properties: {
            ordId: { type: "string", description: "Resource ORD ID." },
            groupId: { type: "string", description: "Group ID." },
            removalDate: { type: "string", format: "date-time", description: "Removal date." },
          },
          required: ["removalDate"],
          oneOf: [{ required: ["ordId"] }, { required: ["groupId"] }],
        },
        LiteralTsTypeProperty: {
          title: "Literal TsType Property",
          type: "object",
          description: "Schema that defines a data property literally named tsType.",
          properties: {
            tsType: {
              type: "string",
              description: "A user-defined property named tsType.",
              examples: ["custom-value"],
            },
          },
          examples: [{ tsType: "example-data" }],
        },
      },
    };

    const schemaPath = path.join(tmpTestData, "tombstone.schema.yaml");
    fs.writeFileSync(schemaPath, yaml.dump(schema), "utf8");
  });

  afterAll(() => {
    fs.removeSync(tmpTestOutput);
    fs.removeSync(tmpTestData);
  });

  test("strips tsType from emitted JSON Schema while applying it to TypeScript generation", async () => {
    const config: SpecToolkitConfigurationDocument = {
      $schema: "https://open-resource-discovery.github.io/spec-toolkit/spec-v1/spec-toolkit-config.schema.json#",
      outputPath: `src/__tests__/${tmpTestOutputName}`,
      docsConfig: [
        {
          type: "spec",
          id: "tombstone-spec",
          sourceFilePath: `./src/__tests__/${tmpTestDataName}/tombstone.schema.yaml`,
        },
      ],
    };

    const configFilePath = path.join(tmpTestData, "config.json");
    fs.writeFileSync(configFilePath, JSON.stringify(config), "utf8");

    const { stdout, stderr } = await spawnAsync(cliBin, [cliScriptPath, "-c", configFilePath]);
    expect(stdout).toContain(`SUCCESS: Documentation successfully generated to src/__tests__/${tmpTestOutputName}`);
    expect(stderr).toEqual("");

    const schemaFilePath = path.join(tmpTestOutput, "schemas", "tombstone-spec.schema.json");
    const typesFilePath = path.join(tmpTestOutput, "types", "tombstone-spec.ts");

    const emittedSchema = JSON.parse(fs.readFileSync(schemaFilePath, "utf8")) as {
      definitions: {
        Tombstone: Record<string, unknown>;
        LiteralTsTypeProperty: {
          properties: Record<string, unknown>;
          examples: Record<string, unknown>[];
        };
      };
    };

    // 1. tsType keyword is stripped from Tombstone in emitted JSON Schema
    expect(Object.hasOwn(emittedSchema.definitions.Tombstone, "tsType")).toBe(false);

    // 2. Literal property named tsType and example data remain untouched
    expect(Object.hasOwn(emittedSchema.definitions.LiteralTsTypeProperty.properties, "tsType")).toBe(true);
    expect(emittedSchema.definitions.LiteralTsTypeProperty.examples[0]?.tsType).toBe("example-data");

    // 3. Emitted JSON Schema compiles cleanly under default AJV strict keyword mode without registering tsType
    const ajv = new Ajv({ allErrors: true });
    addFormats.default(ajv);
    const validate = ajv.compile(emittedSchema);
    expect(validate({ tombstones: [{ ordId: "foo", removalDate: "2026-01-01T00:00:00Z" }] })).toBe(true);
    expect(validate({ tombstones: [{ removalDate: "2026-01-01T00:00:00Z" }] })).toBe(false);
    expect(validate({ tombstones: [{ ordId: "foo", groupId: "bar", removalDate: "2026-01-01T00:00:00Z" }] })).toBe(
      false,
    );

    // 4. Generated TypeScript still applies the tsType override and compiles cleanly
    const typesContent = fs.readFileSync(typesFilePath, "utf8");
    expect(typesContent).toContain("export type Tombstone =");
    expect(typesContent).toContain("groupId?: never");
    expect(typesContent).toContain("ordId?: never");
    await expectTypeScriptToCompile(typesFilePath);
  });
});
