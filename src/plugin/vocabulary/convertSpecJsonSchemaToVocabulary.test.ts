import { describe, expect, test } from "../../testHelpers/nodeTest.js";
import type { VocabularyPluginConfig } from "./configModel.js";
import { convertSpecJsonSchemaToVocabulary } from "./convertSpecJsonSchemaToVocabulary.js";
import type { SpecJsonSchemaRootWithUmsSupport } from "./types.js";

const config: VocabularyPluginConfig = {
  namespace: "https://example.org/vocab#",
  prefix: "ex",
  versionSourceProperty: "specVersion",
};

/** A hermetic fixture reproducing the schema shapes found in real specs. */
function buildDocument(): SpecJsonSchemaRootWithUmsSupport {
  return {
    $id: "https://example.org/spec-v1/Document.schema.json#",
    title: "Example Document",
    type: "object",
    properties: {
      specVersion: { type: "string", enum: ["1.0", "1.9", "1.10"] },
    },
    definitions: {
      Document: {
        type: "object",
        "x-ums-type": "ignore",
        properties: {},
      },
      OrdResource: {
        type: "object",
        title: "Ord Resource (abstract)",
        "x-abstract": true,
        "x-ums-type": "root",
        properties: {
          ordId: { type: "string", maxLength: 255, description: "Stable ID.", examples: ["ex:x:y:v1"] },
          title: { type: "string", minLength: 1, maxLength: 255, description: "Human-readable title." },
        },
        required: ["ordId"],
      },
      ApiResource: {
        type: "object",
        title: "API Resource",
        "x-ums-type": "root",
        "x-ums-implements": "#/definitions/OrdResource",
        "x-introduced-in-version": "1.0",
        properties: {
          // Structurally identical to OrdResource.title (anchor-equivalent) -> consolidates.
          title: { type: "string", minLength: 1, maxLength: 255, description: "Human-readable title." },
          apiProtocol: {
            type: "string",
            oneOf: [
              { const: "rest", description: "Generic REST API." },
              { const: "odata-v2", description: "OData version 2." },
            ],
          },
          implementationStandard: {
            type: "string",
            anyOf: [
              { type: "string", pattern: "^custom:.*$" },
              { const: "custom", description: "Custom standard." },
            ],
          },
          partOfPackage: {
            type: "string",
            "x-association-target": ["#/definitions/Package/ordId"],
          },
          vendor: {
            type: "string",
            "x-association-target": ["#/definitions/Vendor/ordId"],
            "x-ums-reverse-relationship": {
              propertyName: "apiResources",
              description: "API resources of this vendor.",
            },
          },
        },
        required: ["title"],
      },
      Package: {
        type: "object",
        title: "Package",
        "x-ums-type": "root",
        properties: {
          ordId: { type: "string", maxLength: 255, description: "Stable ID.", examples: ["ex:x:y:v1"] },
        },
      },
      Vendor: {
        type: "object",
        title: "Vendor",
        "x-ums-type": "root",
        properties: {
          ordId: { type: "string", description: "Stable ID." },
        },
      },
      Link: {
        type: "object",
        title: "Link",
        "x-ums-type": "embedded",
        properties: {
          url: { type: "string", format: "uri" },
        },
      },
    },
  } as unknown as SpecJsonSchemaRootWithUmsSupport;
}

describe("convertSpecJsonSchemaToVocabulary", () => {
  test("creates classes for definitions and skips x-ums-type: ignore", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const classIris = model.classes.map((rdfClass) => rdfClass.iri);
    expect(classIris).toContain("ex:ApiResource");
    expect(classIris).toContain("ex:Package");
    expect(classIris).toContain("ex:Link");
    expect(classIris).not.toContain("ex:Document");
  });

  test("derives rdfs:subClassOf from x-ums-implements", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const apiResource = model.classes.find((rdfClass) => rdfClass.iri === "ex:ApiResource");
    expect(apiResource?.subClassOf).toContain("ex:OrdResource");
  });

  test("marks x-abstract definitions as abstract classes", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const ordResource = model.classes.find((rdfClass) => rdfClass.iri === "ex:OrdResource");
    expect(ordResource?.abstract).toBe(true);
  });

  test("maps associations to object properties with the target class as range", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const partOfPackage = model.properties.find((property) => property.iri === "ex:partOfPackage");
    expect(partOfPackage?.range).toBe("ex:Package");
  });

  test("consolidates structurally identical properties into one term with no derived domain", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const titles = model.properties.filter((property) => property.iri === "ex:title");
    expect(titles).toHaveLength(1);
    // title is used by OrdResource and ApiResource -> shared -> domain left to the overlay
    expect(titles[0].domain).toBeUndefined();
  });

  test("gives a single-class property its owning class as domain", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const apiProtocol = model.properties.find((property) => property.iri === "ex:apiProtocol");
    expect(apiProtocol?.domain).toBe("ex:ApiResource");
    expect(apiProtocol?.range).toBe("skos:Concept");
  });

  test("builds a closed SKOS scheme for oneOf/const enums", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const scheme = model.conceptSchemes.find((entry) => entry.iri === "ex:ApiProtocolScheme");
    expect(scheme?.extensible).toBeUndefined();
    const conceptIris = model.concepts.map((concept) => concept.iri);
    expect(conceptIris).toContain("ex:ApiProtocol-rest");
    expect(conceptIris).toContain("ex:ApiProtocol-odataV2");
    const concept = model.concepts.find((entry) => entry.iri === "ex:ApiProtocol-odataV2");
    expect(concept?.notation).toBe("odata-v2");
    expect(concept?.definition).toBe("OData version 2.");
  });

  test("marks anyOf enums as extensible and omits sh:in for them", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const scheme = model.conceptSchemes.find((entry) => entry.iri === "ex:ImplementationStandardScheme");
    expect(scheme?.extensible).toBe(true);
    const shape = model.nodeShapes.find((entry) => entry.targetClass === "ex:ApiResource");
    const constraint = shape?.properties.find((entry) => entry.path === "ex:implementationStandard");
    expect(constraint?.in).toBeUndefined();
  });

  test("creates reverse relationship properties on the target class", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const reverse = model.properties.find((property) => property.iri === "ex:apiResources");
    expect(reverse?.domain).toBe("ex:Vendor");
    expect(reverse?.range).toBe("ex:ApiResource");
  });

  test("does not repeat inherited constraints on a subclass shape", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const apiShape = model.nodeShapes.find((shape) => shape.targetClass === "ex:ApiResource");
    const paths = apiShape?.properties.map((constraint) => constraint.path) ?? [];
    // title is declared on the OrdResource (parent) shape, so it is not repeated here
    expect(paths).not.toContain("ex:title");
    expect(paths).toContain("ex:apiProtocol");
  });

  test("derives dcterms:hasVersion from the highest versionSourceProperty enum value", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    expect(model.metadata.version).toBe("1.10");
  });

  test("builds SHACL constraints from required and string facets", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const ordShape = model.nodeShapes.find((shape) => shape.targetClass === "ex:OrdResource");
    const ordId = ordShape?.properties.find((constraint) => constraint.path === "ex:ordId");
    expect(ordId?.minCount).toBe(1);
    expect(ordId?.maxCount).toBe(1);
    expect(ordId?.maxLength).toBe(255);
    expect(ordId?.datatype).toBe("xsd:string");
  });
});
