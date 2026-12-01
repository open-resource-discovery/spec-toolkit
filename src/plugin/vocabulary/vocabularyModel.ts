/**
 * Internal RDF model for the vocabulary plugin.
 *
 * The model is a plain, serialization-focused representation of the triples the plugin emits. It is
 * built in memory from the spec JSON Schema (plus the editorial overlay) and then handed to the Turtle
 * serializer. Keeping it as plain data — rather than a live RDF graph — avoids a runtime dependency and
 * lets the serializer reproduce a curated, human-readable layout.
 *
 * IRIs are stored as prefixed names (CURIEs), e.g. `ord:ApiResource`, `rdfs:Class`, `xsd:string`.
 */

/** A prefixed-name IRI (CURIE), e.g. `ord:ApiResource`. */
export type Iri = string;

/** An extra, editorial predicate/object pair contributed by the overlay. */
export interface ExtraStatement {
  predicate: Iri;
  /** Objects are emitted verbatim; use `"..."` for literals and CURIEs for IRIs. */
  objects: string[];
}

export interface LifecycleAnnotations {
  introducedInVersion?: string | undefined;
  featureStatus?: string | undefined;
  deprecated?: boolean | undefined;
  deprecatedSinceVersion?: string | undefined;
}

export interface RdfClass extends LifecycleAnnotations {
  iri: Iri;
  label?: string | undefined;
  comment?: string | undefined;
  subClassOf: Iri[];
  /** Marks a class derived from an `x-abstract` definition (used as a superclass). */
  abstract?: boolean | undefined;
  extra: ExtraStatement[];
}

export interface RdfProperty extends LifecycleAnnotations {
  iri: Iri;
  label?: string | undefined;
  comment?: string | undefined;
  /** `rdfs:domain`. Omitted when the property is shared across unrelated classes (overlay decides). */
  domain?: Iri | undefined;
  /** `rdfs:range`. May be an `xsd:` datatype, `skos:Concept`, or a class IRI. */
  range?: Iri | undefined;
  subPropertyOf: Iri[];
  extra: ExtraStatement[];
}

export interface SkosConceptScheme {
  iri: Iri;
  label?: string | undefined;
  prefLabel?: string | undefined;
  definition?: string | undefined;
  topConcepts: Iri[];
  /** Extensible schemes are emitted with an "open set" note and never closed in SHACL. */
  extensible?: boolean | undefined;
  extra: ExtraStatement[];
}

export interface SkosConcept extends LifecycleAnnotations {
  iri: Iri;
  prefLabel: string;
  notation: string;
  definition?: string | undefined;
  inScheme: Iri;
  extra: ExtraStatement[];
}

export interface ShaclPropertyConstraint {
  path: Iri;
  datatype?: Iri;
  nodeKind?: Iri;
  class?: Iri;
  minCount?: number;
  maxCount?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minInclusive?: number;
  maxInclusive?: number;
  /** Closed enum membership. Objects are emitted verbatim (CURIEs or literals). */
  in?: string[];
}

export interface ShaclNodeShape {
  iri: Iri;
  targetClass: Iri;
  properties: ShaclPropertyConstraint[];
}

export interface VocabularyMetadata {
  /** IRI of the vocabulary resource itself, e.g. `ord:`. Defaults to the bare namespace. */
  iri?: Iri | undefined;
  label?: string | undefined;
  comment?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  version?: string | undefined;
  extra: ExtraStatement[];
}

export interface VocabularyModel {
  /** prefix -> namespace IRI, auto-collected plus any overlay-declared prefixes. */
  prefixes: Record<string, string>;
  metadata: VocabularyMetadata;
  classes: RdfClass[];
  properties: RdfProperty[];
  conceptSchemes: SkosConceptScheme[];
  concepts: SkosConcept[];
  nodeShapes: ShaclNodeShape[];
}

export function createEmptyModel(prefix: string, namespace: string): VocabularyModel {
  return {
    prefixes: { [prefix]: namespace },
    metadata: { extra: [] },
    classes: [],
    properties: [],
    conceptSchemes: [],
    concepts: [],
    nodeShapes: [],
  };
}
