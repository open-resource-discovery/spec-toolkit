import { log } from "../../util/log.js";
import type { VocabularyModel } from "./vocabularyModel.js";

export interface ValidationStatistics {
  info: number;
  warn: number;
  error: number;
}

/**
 * Validates the vocabulary model in process, before serialization. Turtle *syntax* is guaranteed by
 * the serializer and the golden snapshot test, so this focuses on the semantic mistakes that matter:
 * duplicate IRIs, dangling `rdfs:subClassOf` targets, concepts referencing an undeclared scheme, and
 * unresolved property ranges to other vocabulary classes.
 *
 * Returns the error/warn counts; the caller throws when `error > 0`.
 */
export function validateVocabulary(model: VocabularyModel): ValidationStatistics {
  const stats: ValidationStatistics = { info: 0, warn: 0, error: 0 };

  const classIris = new Set(model.classes.map((rdfClass) => rdfClass.iri));
  const schemeIris = new Set(model.conceptSchemes.map((scheme) => scheme.iri));

  detectDuplicates(
    model.classes.map((rdfClass) => rdfClass.iri),
    "class",
    stats,
  );
  detectDuplicates(
    model.properties.map((property) => property.iri),
    "property",
    stats,
  );
  detectDuplicates(
    model.concepts.map((concept) => concept.iri),
    "concept",
    stats,
  );

  for (const rdfClass of model.classes) {
    for (const parent of rdfClass.subClassOf) {
      if (isLocal(parent, model) && !classIris.has(parent)) {
        log.error(`[vocabulary] Class "${rdfClass.iri}" has rdfs:subClassOf "${parent}", which is not defined.`);
        stats.error++;
      }
    }
  }

  for (const property of model.properties) {
    if (property.range && isLocal(property.range, model) && !classIris.has(property.range)) {
      log.warn(
        `[vocabulary] Property "${property.iri}" has rdfs:range "${property.range}", which is not a defined class.`,
      );
      stats.warn++;
    }
  }

  for (const concept of model.concepts) {
    if (concept.inScheme && !schemeIris.has(concept.inScheme)) {
      log.error(`[vocabulary] Concept "${concept.iri}" references undefined scheme "${concept.inScheme}".`);
      stats.error++;
    }
  }

  return stats;
}

/** Whether an IRI belongs to the vocabulary's own (base-prefix) namespace. */
function isLocal(iri: string, model: VocabularyModel): boolean {
  const basePrefix = Object.keys(model.prefixes)[0];
  return iri.startsWith(`${basePrefix}:`);
}

function detectDuplicates(iris: string[], kind: string, stats: ValidationStatistics): void {
  const seen = new Set<string>();
  for (const iri of iris) {
    if (seen.has(iri)) {
      log.error(`[vocabulary] Duplicate ${kind} IRI: ${iri}`);
      stats.error++;
    } else {
      seen.add(iri);
    }
  }
}
