import type { ExtraStatement } from "./vocabularyModel.js";

export interface VocabularyPluginConfig {
  /**
   * Base IRI for all terms minted by the plugin, e.g. `https://example.org/vocab#`.
   * Required — it cannot be derived from anything.
   */
  namespace: string;

  /**
   * Turtle prefix bound to {@link VocabularyPluginConfig.namespace}, e.g. `ord`.
   * Required — it cannot be derived from anything.
   */
  prefix: string;

  /**
   * Name of the single Turtle file to write. Defaults to `vocabulary.ttl`.
   */
  fileName?: string;

  /**
   * Name of a root-level schema property whose `enum` lists the specification versions.
   * The highest value becomes `dcterms:hasVersion`. When omitted (or absent in the schema),
   * no version is emitted. This keeps the plugin specification-agnostic: ORD passes
   * `"openResourceDiscovery"`, other specs pass their own property name.
   */
  versionSourceProperty?: string;

  /** Paths to editorial overlay YAML files (see {@link VocabularyOverlay}). */
  overrides?: string[];

  /**
   * Plugin-specific `x-*` keys that must be preserved (not stripped) in the pipeline's output JSON
   * Schema. This is the generic plugin option recognized during plugin registration. The vocabulary
   * plugin reads its own annotations straight from the raw source, so this only matters when a
   * downstream consumer needs those keys kept in the emitted schema, e.g. `["x-ums-type"]`.
   */
  preservedPluginSpecificXProperties?: string[];
}

/**
 * Editorial overlay merged on top of the derived vocabulary model.
 *
 * Entries are matched by `iri` and merged (scalar overlay values win, arrays/`extra` are appended);
 * unknown entries are appended. This mirrors the UMS plugin's `overrides` mechanism, but carries
 * RDF-aware editorial content that cannot be derived from the schema: the vocabulary metadata block,
 * superclass groupings, mappings to external vocabularies, and SKOS prose for bare enum values.
 */
export interface VocabularyOverlay {
  vocabularyOverlay: "0.1";

  /** Additional Turtle prefixes used by the overlay, e.g. `{ dcterms: "http://purl.org/dc/terms/" }`. */
  prefixes?: Record<string, string>;

  /** The vocabulary resource block (label, comment, title, description, extra statements). */
  metadata?: OverlayMetadata;

  classes?: OverlayClass[];
  properties?: OverlayProperty[];
  conceptSchemes?: OverlayConceptScheme[];
  concepts?: OverlayConcept[];
}

export interface OverlayMetadata {
  iri?: string;
  label?: string;
  comment?: string;
  title?: string;
  description?: string;
  extra?: ExtraStatement[];
}

export interface OverlayClass {
  iri: string;
  label?: string;
  comment?: string;
  subClassOf?: string[];
  extra?: ExtraStatement[];
}

export interface OverlayProperty {
  iri: string;
  label?: string;
  comment?: string;
  domain?: string;
  range?: string;
  subPropertyOf?: string[];
  extra?: ExtraStatement[];
}

export interface OverlayConceptScheme {
  iri: string;
  label?: string;
  prefLabel?: string;
  definition?: string;
  extra?: ExtraStatement[];
}

export interface OverlayConcept {
  iri: string;
  prefLabel?: string;
  notation?: string;
  definition?: string;
  inScheme?: string;
  extra?: ExtraStatement[];
}
