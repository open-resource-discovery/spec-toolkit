# Vocabulary Plugin — Design

This plugin generates a **Knowledge Graph (KG) vocabulary** in [Turtle](https://www.w3.org/TR/turtle/)
(`.ttl`) from a spec-toolkit JSON Schema. The vocabulary expresses the **schema level** of a
specification — classes, properties, controlled values, and constraints — **not** instance data.

The plugin is **specification-agnostic**. It derives everything mechanical from the JSON Schema and
the generic `x-ums-*` toolkit annotations, and takes everything editorial from a per-spec *overlay*
file. The [ORD specification](https://github.com/open-resource-discovery/specification) is the first
consumer and the frontrunner for the feature, but nothing about ORD is hard-coded: namespace, prefix,
output file name, version source, and all editorial content come from configuration and the overlay.

It is the third stage of a pipeline the toolkit already supports:

```
Spec JSON Schema  ──►  UMS metadata  ──►  KG vocabulary (this plugin)
     (x-ums-*)            (ums plugin)        (vocabulary plugin)
```

Because of that lineage the plugin **reuses the existing `x-ums-*` annotations** and introduces no new
`x-` keys of its own.

## Output layers

The plugin produces **one `.ttl` file** that is modeled internally as separable layers so the SHACL
(and, later, OWL) sections can be split into their own files without reworking the pipeline:

| Layer | Standard | Status |
| ----- | -------- | ------ |
| Vocabulary | RDF / RDFS | v1 |
| Controlled values | SKOS | v1 |
| Validation shapes | SHACL | v1 |
| Formal axioms | OWL | deferred |

OWL is deliberately deferred. Auto-translating a closed-world JSON Schema into open-world OWL produces
wrong axioms (e.g. `required` does not mean `owl:minCardinality`, `rdfs:domain` *infers* type rather
than *checking* it, enum `oneOf` is not `owl:oneOf`). OWL needs authored axioms and belongs in a later
pass layered over the stable vocabulary via the same overlay mechanism. SHACL already provides the
instance-data validation that users usually want from OWL, and it maps mechanically from JSON Schema.

## Derived vs. curated (the hybrid split)

A flat JSON Schema cannot by itself produce a rich vocabulary (class hierarchies, mappings to external
vocabularies such as `dcterms`/`foaf`, consolidated global properties). The plugin splits the work:

- **Derived (mechanical, ~80%)** — classes, properties, datatypes, SKOS schemes, SHACL constraints,
  and lifecycle annotations, computed from the schema and the `x-ums-*` / `x-*` keys it already carries.
- **Curated (editorial, ~20%)** — the vocabulary metadata block, editorial superclass groupings that
  have no schema counterpart, external-vocabulary mappings, and SKOS prose for bare enum values. These
  live in a per-spec **overlay** file and are merged into the derived model.

The overlay follows the same merge-by-identifier, append-unknown pattern as the UMS plugin's
`overrides`. It is the only place that needs spec-specific editorial knowledge.

## Spec → vocabulary mapping

### Documents

| Spec JSON Schema | Vocabulary |
| ---------------- | ---------- |
| All configured `spec` / `specExtension` source documents | Merged into **one** vocabulary graph; ranges are resolved across documents |
| Root `openResourceDiscovery`-style version property (configurable via `versionSourceProperty`) | `dcterms:hasVersion` = highest `enum` value; omitted with a warning when absent |

### Definitions → classes

| Annotation (already in the spec) | UMS meaning | Vocabulary mapping |
| -------------------------------- | ----------- | ------------------ |
| `x-ums-type: root` | top-level metadata type | `rdfs:Class` (top-level entity) |
| `x-ums-type: embedded` | embedded type | `rdfs:Class` (supporting class) |
| `x-ums-type: custom` | custom type | `rdfs:Class` (supporting class) |
| `x-ums-type: ignore` | skipped | excluded from the vocabulary |
| `x-abstract: true` | abstract type | `rdfs:Class` used as a superclass |
| `x-ums-implements: #/definitions/Foo` | implements a contract | `rdfs:subClassOf <prefix>:Foo` |
| `title` / `description` | — | `rdfs:label` / `rdfs:comment` |
| `x-introduced-in-version` | — | `<prefix>:introducedInVersion` |
| `x-feature-status` | — | `<prefix>:featureStatus` |
| `x-deprecated-in-version` | — | `<prefix>:deprecated` + `<prefix>:deprecatedSinceVersion` |

### Properties → RDF properties

Properties are **first-class, globally consolidated** terms, because a KG is a graph (shared join
keys) rather than nested records. This differs from the TypeScript and UMS generators, which nest a
private copy of every property inside each type. The per-class view that those generators give is
provided here by the **SHACL node shapes** (below), while the shared meaning lives once on the property.

| JSON Schema property | Vocabulary mapping |
| -------------------- | ------------------ |
| scalar (`string` / `integer` / `number` / `boolean`) | `rdf:Property`, `rdfs:range` = matching `xsd:` datatype |
| `format: uuid` / `date-time` / `date` | `xsd:string`\* / `xsd:dateTime` / `xsd:date` |
| `x-association-target` | object `rdf:Property`, `rdfs:range` = target class |
| `$ref` to another definition | object `rdf:Property`, `rdfs:range` = referenced class |
| `x-ums-reverse-relationship` | reverse object `rdf:Property` (domain/range swapped) |
| `enum` / `oneOf`+`const` / `anyOf`+`const` | datatype `rdf:Property`, `rdfs:range` = `skos:Concept` (see SKOS) |
| `description` | `rdfs:comment` |

\* UUIDs are modeled as strings; a stricter `xsd` type can be pinned in the overlay.

**Consolidation rule.** Properties with the same name are merged into one term **iff their schema
definitions are structurally equal** (ignoring presentation-only keys such as `examples`). This is the
dependency-free, faithful proxy for "defined via the same YAML anchor": `js-yaml` expands and discards
anchors on merge-keys (`<<: *anchor`), so anchor identity is not observable after parsing, but an
anchor guarantees structural equality by construction. When same-named properties **conflict**
(different range, pattern, …) the plugin warns and keeps the first; the overlay pins the canonical
definition.

**Domain rule.** A property used on exactly one class gets that class as `rdfs:domain`. A property used
on several classes gets **no** derived `rdfs:domain` (the overlay assigns the editorial common
ancestor, e.g. a shared base class). The plugin never emits `owl:unionOf` automatically — that strays
into the deferred OWL semantics.

### Enums → SKOS

The toolkit expresses controlled values in three shapes, all handled:

1. `oneOf` of `const` + `description` — rich; `description` becomes `skos:definition`.
2. `anyOf` of a free pattern + `const` + `description` — an **extensible** enum.
3. `oneOf` / `enum` of bare `const` — value only; no definition available from the schema.

| Produced | Value |
| -------- | ----- |
| Concept scheme IRI | `<prefix>:<Base>Scheme` where `<Base>` derives from the property name |
| Concept IRI | `<prefix>:<Base>-<camelCaseValue>` |
| `skos:notation` | the raw value, verbatim |
| `skos:prefLabel` | the raw value |
| `skos:definition` | the `const.description` when present; otherwise omitted (the overlay may enrich) |
| Extensible scheme | emitted with an `rdfs:comment` noting it is open; no closed value set is implied |

### SHACL shapes

| Choice | Behavior |
| ------ | -------- |
| Shape style | separate `<prefix>:<Class>Shape a sh:NodeShape ; sh:targetClass <prefix>:<Class>` (splittable; keeps the RDFS section clean) |
| Inheritance | relies on SHACL's subclass-aware `sh:targetClass`; constraints shared via `x-ums-implements` are declared once on the parent shape, child shapes carry only their own properties |

| JSON Schema constraint | SHACL |
| ---------------------- | ----- |
| `required: [p]` | `sh:minCount 1` |
| scalar (non-array) | `sh:maxCount 1` |
| datatype / format | `sh:datatype xsd:…` |
| `x-association-target` / `$ref` (object) | `sh:class <prefix>:Target` + `sh:nodeKind sh:IRI` |
| `minLength` / `maxLength` | `sh:minLength` / `sh:maxLength` |
| `pattern` | `sh:pattern` |
| `minimum` / `maximum` | `sh:minInclusive` / `sh:maxInclusive` |
| **closed** enum | `sh:in ( … )` |
| **extensible** enum | `sh:in` **omitted** (closing an open set would reject valid extensions) |

## Serialization

Turtle is emitted by a hand-rolled `serializeTurtle.ts` (no new runtime dependency, consistent with the
other plugins). It owns literal escaping, language tags, triple-quoted multi-line strings, and SHACL
blank-node nesting, and it emits a stable term order so snapshot tests do not flap. Prefix declarations
are **auto-collected** from the IRIs actually used, resolved against a built-in registry of well-known
vocabularies (`rdf`, `rdfs`, `skos`, `xsd`, `sh`, `owl`, `dcterms`, `foaf`, `dcat`); exotic prefixes
introduced by the overlay are declared in the overlay.

## Validation

`validateVocabulary.ts` runs **in process** on the model before serialization: duplicate IRIs,
`rdfs:subClassOf` targets that exist, `skos:Concept`s that reference a declared scheme, and unresolved
property ranges. It throws when errors are found (like the UMS validator). Turtle **syntax** is
guaranteed structurally by the serializer plus the golden snapshot test, so no RDF parser dependency is
needed. Full RDF/SHACL conformance can be checked by an **optional, external** CI step (for example
Apache Jena `riot --validate` or `pyshacl`).

## Configuration

```jsonc
"options": {
  "namespace": "https://example.org/vocab#",   // base IRI for minted terms (required)
  "prefix": "ex",                                // Turtle prefix for the namespace (required)
  "fileName": "vocabulary.ttl",                  // output file name (optional)
  "versionSourceProperty": "openResourceDiscovery", // root property whose max enum = version (optional)
  "overrides": ["./my-spec.vocab.yaml"],         // editorial overlay files (optional)
  "preservedPluginSpecificXProperties": ["x-ums-type"]
}
```

Only `namespace` and `prefix` are required; they are the two values that cannot be derived. Everything
editorial — vocabulary metadata, the version string's source, external-vocabulary prefixes and
mappings, the superclass hierarchy, and SKOS prose — is supplied by the overlay or derived.

## File layout

```
index.ts                               VocabularyPlugin (name, reused x-ums-* xProperties)
configModel.ts                         VocabularyPluginConfig + overlay types
generateVocabularyModels.ts            read docs → convert → serialize → write one .ttl
convertSpecJsonSchemaToVocabulary.ts   core: JSON Schema → internal RDF model (+ overlay merge)
vocabularyModel.ts                     internal RDF model types
specJsonSchemaHelper.ts                detectors/helpers (self-contained)
serializeTurtle.ts                     internal model → Turtle text
validateVocabulary.ts                  in-process model validation
types.ts                               input schema types (reuses the UMS x-ums-* input types)
```
