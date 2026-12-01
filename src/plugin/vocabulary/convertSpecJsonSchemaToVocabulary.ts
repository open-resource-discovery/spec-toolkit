import { log } from "../../util/log.js";
import type {
  OverlayClass,
  OverlayConcept,
  OverlayConceptScheme,
  OverlayProperty,
  VocabularyOverlay,
  VocabularyPluginConfig,
} from "./configModel.js";
import {
  capitalizeFirstLetter,
  getAssociationTargetName,
  getEnumEntries,
  getReferenceName,
  isArrayProperty,
  isAssociation,
  isExtensibleEnum,
  propertyIdentityKey,
  toCamelCase,
  toXsdDatatype,
} from "./specJsonSchemaHelper.js";
import type { SpecJsonSchemaRootWithUmsSupport, SpecJsonSchemaWithUmsSupport } from "./types.js";
import {
  createEmptyModel,
  type ExtraStatement,
  type Iri,
  type LifecycleAnnotations,
  type RdfClass,
  type RdfProperty,
  type ShaclNodeShape,
  type ShaclPropertyConstraint,
  type SkosConcept,
  type SkosConceptScheme,
  type VocabularyModel,
} from "./vocabularyModel.js";

interface PropertyCandidate {
  iri: Iri;
  property: RdfProperty;
  domainClass: Iri;
  identity: string;
}

interface BuiltProperty {
  property: RdfProperty;
  constraint: ShaclPropertyConstraint;
  scheme?: SkosConceptScheme;
  concepts: SkosConcept[];
}

/**
 * Converts one or more spec JSON Schema documents into a single, specification-agnostic vocabulary
 * model (RDFS + SKOS + SHACL). The editorial `overlays` (already parsed by the caller) are merged last.
 *
 * See DESIGN.md for the full mapping.
 */
export function convertSpecJsonSchemaToVocabulary(
  documents: SpecJsonSchemaRootWithUmsSupport[],
  config: VocabularyPluginConfig,
  overlays: VocabularyOverlay[] = [],
): VocabularyModel {
  const prefix = config.prefix;
  const model = createEmptyModel(prefix, config.namespace);
  model.metadata.iri = `${prefix}:`;

  const version = deriveVersion(documents, config);
  if (version) {
    model.metadata.version = version;
  }

  const propertyCandidates: PropertyCandidate[] = [];
  const schemeMap = new Map<Iri, SkosConceptScheme>();
  const conceptMap = new Map<Iri, SkosConcept>();

  for (const document of documents) {
    for (const definitionName in document.definitions) {
      const definition = document.definitions[definitionName];
      if (definition["x-ums-type"] === "ignore") {
        continue;
      }

      const classIri = `${prefix}:${definitionName}`;
      const rdfClass: RdfClass = {
        iri: classIri,
        label: definition.title || definitionName,
        comment: definition.description,
        subClassOf: [],
        abstract: definition["x-abstract"] === true,
        extra: [],
        ...lifecycle(definition),
      };
      const implementsRef = definition["x-ums-implements"];
      if (implementsRef) {
        rdfClass.subClassOf.push(`${prefix}:${refToName(implementsRef)}`);
      }
      model.classes.push(rdfClass);

      const shape: ShaclNodeShape = { iri: `${prefix}:${definitionName}Shape`, targetClass: classIri, properties: [] };
      const required = new Set(definition.required ?? []);

      for (const propertyName in definition.properties) {
        const property = definition.properties[propertyName];
        const built = buildProperty(prefix, propertyName, property, required.has(propertyName));
        propertyCandidates.push({
          iri: built.property.iri,
          property: built.property,
          domainClass: classIri,
          identity: propertyIdentityKey(property),
        });
        shape.properties.push(built.constraint);
        if (built.scheme) {
          registerScheme(schemeMap, built.scheme);
        }
        for (const concept of built.concepts) {
          registerConcept(conceptMap, concept);
        }

        const reverse = buildReverseProperty(prefix, classIri, propertyName, property);
        if (reverse) {
          propertyCandidates.push(reverse);
        }
      }

      model.nodeShapes.push(shape);
    }
  }

  model.properties = consolidateProperties(propertyCandidates);
  model.conceptSchemes = [...schemeMap.values()];
  model.concepts = [...conceptMap.values()];

  dedupInheritedShapeConstraints(model);

  for (const overlay of overlays) {
    mergeOverlay(model, overlay);
  }

  return model;
}

function refToName(ref: string): string {
  return ref.replace("#/definitions/", "").split("/")[0];
}

function lifecycle(schema: SpecJsonSchemaWithUmsSupport): LifecycleAnnotations {
  const annotations: LifecycleAnnotations = {};
  if (schema["x-introduced-in-version"]) {
    annotations.introducedInVersion = schema["x-introduced-in-version"];
  }
  if (schema["x-feature-status"]) {
    annotations.featureStatus = schema["x-feature-status"];
  }
  if (schema["x-deprecated-in-version"]) {
    annotations.deprecated = true;
    annotations.deprecatedSinceVersion = schema["x-deprecated-in-version"];
  }
  return annotations;
}

/** Reads the highest value of the configured version-source enum property across all documents. */
function deriveVersion(
  documents: SpecJsonSchemaRootWithUmsSupport[],
  config: VocabularyPluginConfig,
): string | undefined {
  if (!config.versionSourceProperty) {
    return undefined;
  }
  const values: string[] = [];
  for (const document of documents) {
    const property = document.properties?.[config.versionSourceProperty];
    for (const value of property?.enum ?? []) {
      values.push(String(value));
    }
  }
  if (values.length === 0) {
    log.warn(
      `[vocabulary] versionSourceProperty "${config.versionSourceProperty}" has no enum values; omitting dcterms:hasVersion.`,
    );
    return undefined;
  }
  return values.sort(compareSemverLike).at(-1);
}

/** Orders version-like strings (`1.9` < `1.10` < `1.17`) numerically segment by segment. */
function compareSemverLike(a: string, b: string): number {
  const segmentsA = a.split(".").map((segment) => Number.parseInt(segment, 10));
  const segmentsB = b.split(".").map((segment) => Number.parseInt(segment, 10));
  const length = Math.max(segmentsA.length, segmentsB.length);
  for (let index = 0; index < length; index++) {
    const diff = (segmentsA[index] ?? 0) - (segmentsB[index] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function buildProperty(
  prefix: string,
  propertyName: string,
  property: SpecJsonSchemaWithUmsSupport,
  isRequired: boolean,
): BuiltProperty {
  const iri = `${prefix}:${propertyName}`;
  const rdfProperty: RdfProperty = {
    iri,
    label: property.title || humanize(propertyName),
    comment: property.description,
    subPropertyOf: [],
    extra: [],
    ...lifecycle(property),
  };
  const constraint: ShaclPropertyConstraint = { path: iri };
  if (isRequired) {
    constraint.minCount = 1;
  }
  if (!isArrayProperty(property)) {
    constraint.maxCount = 1;
  }

  // 1. Association or $ref to another definition -> object property
  const targetName = isAssociation(property) ? getAssociationTargetName(property) : getReferenceName(property);
  if (targetName) {
    const range = `${prefix}:${targetName}`;
    rdfProperty.range = range;
    constraint.class = range;
    constraint.nodeKind = "sh:IRI";
    return { property: rdfProperty, constraint, concepts: [] };
  }

  // 2. Enum -> SKOS concept scheme + concepts
  const enumEntries = getEnumEntries(property);
  if (enumEntries && enumEntries.length > 0) {
    const base = capitalizeFirstLetter(propertyName);
    const schemeIri = `${prefix}:${base}Scheme`;
    const extensible = isExtensibleEnum(property);
    const concepts: SkosConcept[] = [];
    const conceptIris: string[] = [];
    for (const entry of enumEntries) {
      const conceptIri = `${prefix}:${base}-${toCamelCase(entry.value)}`;
      conceptIris.push(conceptIri);
      concepts.push({
        iri: conceptIri,
        prefLabel: entry.value,
        notation: entry.value,
        definition: entry.description,
        inScheme: schemeIri,
        extra: [],
      });
    }
    const scheme: SkosConceptScheme = {
      iri: schemeIri,
      label: `${humanize(propertyName)} Scheme`,
      prefLabel: `${humanize(propertyName)} Scheme`,
      topConcepts: conceptIris,
      extensible: extensible ? true : undefined,
      extra: [],
    };
    rdfProperty.range = "skos:Concept";
    constraint.class = "skos:Concept";
    constraint.nodeKind = "sh:IRI";
    if (!extensible) {
      constraint.in = conceptIris;
    }
    return { property: rdfProperty, constraint, scheme, concepts };
  }

  // 3. Scalar -> xsd datatype
  const datatype = toXsdDatatype(property);
  rdfProperty.range = datatype;
  constraint.datatype = datatype;
  const inner = property.items || property;
  if (inner.minLength !== undefined) {
    constraint.minLength = inner.minLength;
  }
  if (inner.maxLength !== undefined) {
    constraint.maxLength = inner.maxLength;
  }
  if (inner.pattern !== undefined) {
    constraint.pattern = inner.pattern;
  }
  if (inner.minimum !== undefined) {
    constraint.minInclusive = inner.minimum;
  }
  if (inner.maximum !== undefined) {
    constraint.maxInclusive = inner.maximum;
  }
  return { property: rdfProperty, constraint, concepts: [] };
}

function buildReverseProperty(
  prefix: string,
  ownerClassIri: Iri,
  propertyName: string,
  property: SpecJsonSchemaWithUmsSupport,
): PropertyCandidate | undefined {
  const reverse = property["x-ums-reverse-relationship"];
  if (!reverse) {
    return undefined;
  }
  const targetName = getAssociationTargetName(property) ?? getReferenceName(property);
  if (!targetName) {
    log.warn(
      `[vocabulary] Property "${prefix}:${propertyName}" declares x-ums-reverse-relationship but has no ` +
        `resolvable target (x-association-target or $ref); skipping reverse property "${reverse.propertyName}".`,
    );
    return undefined;
  }
  const iri = `${prefix}:${reverse.propertyName}`;
  const rdfProperty: RdfProperty = {
    iri,
    label: humanize(reverse.propertyName),
    comment: reverse.description,
    range: ownerClassIri,
    subPropertyOf: [],
    extra: [],
  };
  // Encode the owner (which becomes the range) into the identity, so the same reverse property
  // reached from several owner classes surfaces as a conflict instead of silently keeping the
  // first owner's range. The overlay then pins the canonical range (e.g. a shared base class).
  return {
    iri,
    property: rdfProperty,
    domainClass: `${prefix}:${targetName}`,
    identity: `reverse:${iri}:${ownerClassIri}`,
  };
}

/**
 * Consolidates property candidates into globally unique terms. Candidates with the same IRI are merged
 * when structurally equal; conflicting ones warn and keep the first. The domain is the single owning
 * class, or omitted when a property is shared across several classes (the overlay assigns a base class).
 */
function consolidateProperties(candidates: PropertyCandidate[]): RdfProperty[] {
  const byIri = new Map<Iri, PropertyCandidate[]>();
  const order: Iri[] = [];
  for (const candidate of candidates) {
    if (!byIri.has(candidate.iri)) {
      byIri.set(candidate.iri, []);
      order.push(candidate.iri);
    }
    byIri.get(candidate.iri)!.push(candidate);
  }

  const result: RdfProperty[] = [];
  for (const iri of order) {
    const group = byIri.get(iri)!;
    const identities = new Set(group.map((candidate) => candidate.identity));
    if (identities.size > 1) {
      log.warn(
        `[vocabulary] Property "${iri}" is defined with conflicting shapes across classes; keeping the first and leaving the rest to the overlay.`,
      );
    }
    const property = group[0].property;
    const domains = new Set(group.map((candidate) => candidate.domainClass));
    property.domain = domains.size === 1 ? [...domains][0] : undefined;
    result.push(property);
  }
  return result;
}

/** Removes constraints that a class already inherits from a (derived) `x-ums-implements` ancestor. */
function dedupInheritedShapeConstraints(model: VocabularyModel): void {
  const classByIri = new Map(model.classes.map((rdfClass) => [rdfClass.iri, rdfClass]));
  const shapeByTarget = new Map(model.nodeShapes.map((shape) => [shape.targetClass, shape]));

  for (const shape of model.nodeShapes) {
    const ancestorPaths = new Set<Iri>();
    const visited = new Set<Iri>();
    const queue = [...(classByIri.get(shape.targetClass)?.subClassOf ?? [])];
    while (queue.length > 0) {
      const ancestorIri = queue.shift()!;
      if (visited.has(ancestorIri)) {
        continue;
      }
      visited.add(ancestorIri);
      const ancestorShape = shapeByTarget.get(ancestorIri);
      for (const constraint of ancestorShape?.properties ?? []) {
        ancestorPaths.add(constraint.path);
      }
      queue.push(...(classByIri.get(ancestorIri)?.subClassOf ?? []));
    }
    shape.properties = shape.properties.filter((constraint) => !ancestorPaths.has(constraint.path));
  }
}

function registerScheme(schemeMap: Map<Iri, SkosConceptScheme>, scheme: SkosConceptScheme): void {
  const existing = schemeMap.get(scheme.iri);
  if (!existing) {
    schemeMap.set(scheme.iri, scheme);
    return;
  }
  for (const concept of scheme.topConcepts) {
    if (!existing.topConcepts.includes(concept)) {
      existing.topConcepts.push(concept);
    }
  }
}

function registerConcept(conceptMap: Map<Iri, SkosConcept>, concept: SkosConcept): void {
  if (!conceptMap.has(concept.iri)) {
    conceptMap.set(concept.iri, concept);
  }
}

function humanize(name: string): string {
  const spaced = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return capitalizeFirstLetter(spaced);
}

//////////////////////////////////////////
// OVERLAY MERGE                         //
//////////////////////////////////////////

function mergeOverlay(model: VocabularyModel, overlay: VocabularyOverlay): void {
  for (const [prefix, namespace] of Object.entries(overlay.prefixes ?? {})) {
    model.prefixes[prefix] = namespace;
  }

  if (overlay.metadata) {
    const metadata = overlay.metadata;
    model.metadata.iri = metadata.iri ?? model.metadata.iri;
    model.metadata.label = metadata.label ?? model.metadata.label;
    model.metadata.comment = metadata.comment ?? model.metadata.comment;
    model.metadata.title = metadata.title ?? model.metadata.title;
    model.metadata.description = metadata.description ?? model.metadata.description;
    appendExtra(model.metadata.extra, metadata.extra);
  }

  for (const overlayClass of overlay.classes ?? []) {
    mergeClass(model, overlayClass);
  }
  for (const overlayProperty of overlay.properties ?? []) {
    mergeProperty(model, overlayProperty);
  }
  for (const overlayScheme of overlay.conceptSchemes ?? []) {
    mergeScheme(model, overlayScheme);
  }
  for (const overlayConcept of overlay.concepts ?? []) {
    mergeConcept(model, overlayConcept);
  }
}

function mergeClass(model: VocabularyModel, overlayClass: OverlayClass): void {
  let target = model.classes.find((rdfClass) => rdfClass.iri === overlayClass.iri);
  if (!target) {
    target = { iri: overlayClass.iri, subClassOf: [], extra: [] };
    model.classes.push(target);
  }
  target.label = overlayClass.label ?? target.label;
  target.comment = overlayClass.comment ?? target.comment;
  for (const parent of overlayClass.subClassOf ?? []) {
    if (!target.subClassOf.includes(parent)) {
      target.subClassOf.push(parent);
    }
  }
  appendExtra(target.extra, overlayClass.extra);
}

function mergeProperty(model: VocabularyModel, overlayProperty: OverlayProperty): void {
  let target = model.properties.find((property) => property.iri === overlayProperty.iri);
  if (!target) {
    target = { iri: overlayProperty.iri, subPropertyOf: [], extra: [] };
    model.properties.push(target);
  }
  target.label = overlayProperty.label ?? target.label;
  target.comment = overlayProperty.comment ?? target.comment;
  target.domain = overlayProperty.domain ?? target.domain;
  target.range = overlayProperty.range ?? target.range;
  for (const parent of overlayProperty.subPropertyOf ?? []) {
    if (!target.subPropertyOf.includes(parent)) {
      target.subPropertyOf.push(parent);
    }
  }
  appendExtra(target.extra, overlayProperty.extra);
}

function mergeScheme(model: VocabularyModel, overlayScheme: OverlayConceptScheme): void {
  let target = model.conceptSchemes.find((scheme) => scheme.iri === overlayScheme.iri);
  if (!target) {
    target = { iri: overlayScheme.iri, topConcepts: [], extra: [] };
    model.conceptSchemes.push(target);
  }
  target.label = overlayScheme.label ?? target.label;
  target.prefLabel = overlayScheme.prefLabel ?? target.prefLabel;
  target.definition = overlayScheme.definition ?? target.definition;
  appendExtra(target.extra, overlayScheme.extra);
}

function mergeConcept(model: VocabularyModel, overlayConcept: OverlayConcept): void {
  let target = model.concepts.find((concept) => concept.iri === overlayConcept.iri);
  if (!target) {
    target = {
      iri: overlayConcept.iri,
      prefLabel: overlayConcept.prefLabel ?? overlayConcept.iri,
      notation: overlayConcept.notation ?? "",
      inScheme: overlayConcept.inScheme ?? "",
      extra: [],
    };
    model.concepts.push(target);
  }
  target.prefLabel = overlayConcept.prefLabel ?? target.prefLabel;
  target.notation = overlayConcept.notation ?? target.notation;
  target.definition = overlayConcept.definition ?? target.definition;
  target.inScheme = overlayConcept.inScheme ?? target.inScheme;
  appendExtra(target.extra, overlayConcept.extra);
}

function appendExtra(target: ExtraStatement[], source: ExtraStatement[] | undefined): void {
  for (const statement of source ?? []) {
    target.push(statement);
  }
}
