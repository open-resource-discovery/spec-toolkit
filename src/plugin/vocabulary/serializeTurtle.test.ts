import { describe, expect, test } from "../../testHelpers/nodeTest.js";
import type { VocabularyOverlay, VocabularyPluginConfig } from "./configModel.js";
import { convertSpecJsonSchemaToVocabulary } from "./convertSpecJsonSchemaToVocabulary.js";
import { serializeTurtle } from "./serializeTurtle.js";
import type { SpecJsonSchemaRootWithUmsSupport } from "./types.js";
import { createEmptyModel } from "./vocabularyModel.js";

function buildDocument(): SpecJsonSchemaRootWithUmsSupport {
  return {
    $id: "https://example.org/spec-v1/Document.schema.json#",
    title: "Example Document",
    type: "object",
    properties: { specVersion: { type: "string", enum: ["1.0", "1.1"] } },
    definitions: {
      ApiResource: {
        type: "object",
        title: "API Resource",
        "x-ums-type": "root",
        "x-introduced-in-version": "1.0",
        properties: {
          title: { type: "string", minLength: 1, description: "Human-readable title." },
          apiProtocol: {
            type: "string",
            oneOf: [
              { const: "rest", description: "Generic REST API." },
              { const: "odata-v2", description: "OData version 2." },
            ],
          },
          partOfPackage: { type: "string", "x-association-target": ["#/definitions/Package/ordId"] },
        },
        required: ["title"],
      },
      Package: {
        type: "object",
        title: "Package",
        "x-ums-type": "root",
        properties: { ordId: { type: "string", maxLength: 255, description: "Stable ID." } },
      },
    },
  } as unknown as SpecJsonSchemaRootWithUmsSupport;
}

const config: VocabularyPluginConfig = {
  namespace: "https://example.org/vocab#",
  prefix: "ex",
  versionSourceProperty: "specVersion",
};

describe("serializeTurtle", () => {
  test("serializes a representative model to Turtle (golden file)", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    expect(serializeTurtle(model)).toMatchSnapshot();
  });

  test("only emits prefixes that are actually used", () => {
    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config);
    const turtle = serializeTurtle(model);
    expect(turtle).toContain("@prefix ex: <https://example.org/vocab#> .");
    expect(turtle).toContain("@prefix skos:");
    expect(turtle).toContain("@prefix sh:");
    // foaf is never referenced by the derived model
    expect(turtle).not.toContain("@prefix foaf:");
  });

  test("merges an editorial overlay (hierarchy, external mapping, metadata)", () => {
    const overlay: VocabularyOverlay = {
      vocabularyOverlay: "0.1",
      prefixes: { dcterms: "http://purl.org/dc/terms/" },
      metadata: { title: "Example Vocabulary" },
      classes: [
        { iri: "ex:Concept", label: "Example Concept" },
        { iri: "ex:ApiResource", subClassOf: ["ex:Concept"] },
      ],
      properties: [{ iri: "ex:title", domain: "ex:Concept", subPropertyOf: ["dcterms:title"] }],
    };

    const model = convertSpecJsonSchemaToVocabulary([buildDocument()], config, [overlay]);

    expect(model.metadata.title).toBe("Example Vocabulary");
    expect(model.classes.find((rdfClass) => rdfClass.iri === "ex:Concept")?.label).toBe("Example Concept");
    expect(model.classes.find((rdfClass) => rdfClass.iri === "ex:ApiResource")?.subClassOf).toContain("ex:Concept");
    const title = model.properties.find((property) => property.iri === "ex:title");
    expect(title?.domain).toBe("ex:Concept");
    expect(title?.subPropertyOf).toContain("dcterms:title");

    const turtle = serializeTurtle(model);
    expect(turtle).toContain("@prefix dcterms:");
    expect(turtle).toContain("dcterms:title");
  });

  test("escapes a trailing double quote in a multi-line literal so it cannot merge with the delimiter", () => {
    const model = createEmptyModel("ex", "https://example.org/vocab#");
    model.classes.push({
      iri: "ex:Thing",
      label: "Thing",
      comment: 'First line.\nA quote at the end: "',
      subClassOf: [],
      extra: [],
    });

    const turtle = serializeTurtle(model);

    // The trailing quote must be escaped so `..."` + `"""` does not produce an ambiguous `""""`.
    expect(turtle).toContain('end: \\"""');
    expect(turtle).not.toContain('end: """"');
  });

  test("escapes a run of quotes inside a multi-line literal", () => {
    const model = createEmptyModel("ex", "https://example.org/vocab#");
    model.classes.push({
      iri: "ex:Thing",
      label: "Thing",
      comment: 'Line one.\nContains """ a delimiter run.',
      subClassOf: [],
      extra: [],
    });

    const turtle = serializeTurtle(model);

    // Quotes that would form part of a closing """ run are escaped; the result has no bare triple-quote.
    expect(turtle).toContain('Contains \\"\\"" a delimiter run.');
    expect(turtle).not.toContain('Contains """ a delimiter run.');
  });
});
