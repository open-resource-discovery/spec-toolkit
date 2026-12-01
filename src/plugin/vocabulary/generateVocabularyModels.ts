import fs from "fs-extra";
import { log } from "../../util/log.js";
import { loadYaml } from "../../util/yaml.js";
import type { VocabularyOverlay, VocabularyPluginConfig } from "./configModel.js";
import { convertSpecJsonSchemaToVocabulary } from "./convertSpecJsonSchemaToVocabulary.js";
import { serializeTurtle } from "./serializeTurtle.js";
import type { SpecJsonSchemaRootWithUmsSupport } from "./types.js";
import { validateVocabulary } from "./validateVocabulary.js";

export const defaultFileName = "vocabulary.ttl";

/**
 * Reads the configured spec documents, converts them to a single vocabulary model, validates it, and
 * writes one Turtle file to `${outputPath}/${fileName}`.
 */
export function generateVocabularyModels(
  mainSpecSourceFilePaths: string[],
  outputPath: string,
  options: VocabularyPluginConfig,
): void {
  if (!options.namespace || !options.prefix) {
    throw new Error('Vocabulary plugin requires "namespace" and "prefix" options.');
  }

  const documents: SpecJsonSchemaRootWithUmsSupport[] = [];
  for (const sourceFilePath of mainSpecSourceFilePaths) {
    const document = loadYaml(fs.readFileSync(sourceFilePath).toString()) as SpecJsonSchemaRootWithUmsSupport;
    documents.push(document);
  }

  const overlays: VocabularyOverlay[] = [];
  for (const overlayPath of options.overrides ?? []) {
    log.info(`[vocabulary] Applying overlay: ${overlayPath}`);
    overlays.push(loadYaml(fs.readFileSync(overlayPath).toString()) as VocabularyOverlay);
  }

  const model = convertSpecJsonSchemaToVocabulary(documents, options, overlays);

  const stats = validateVocabulary(model);
  if (stats.error > 0) {
    throw new Error(`Validation of vocabulary failed with ${stats.error} errors.`);
  }

  const turtle = serializeTurtle(model);
  const fileName = `${outputPath}/${options.fileName ?? defaultFileName}`;

  log.info("==========================================================================");
  fs.outputFileSync(fileName, turtle);
  log.info(`Written ${fileName}`);
  log.info("--------------------------------------------------------------------------");
}
