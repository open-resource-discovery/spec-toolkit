import SpecToolkitPlugin from "../specToolkitPlugin.js";
import type { VocabularyPluginConfig } from "./configModel.js";
import { generateVocabularyModels } from "./generateVocabularyModels.js";

class VocabularyPlugin extends SpecToolkitPlugin {
  public constructor() {
    super("vocabulary");
  }

  public override generate(mainSpecSourceFilePaths: string[], outputPath: string, pluginOptions?: unknown): void {
    if (!pluginOptions) {
      throw new Error('Vocabulary plugin requires configuration with "options".');
    }
    generateVocabularyModels(mainSpecSourceFilePaths, outputPath, pluginOptions as VocabularyPluginConfig);
  }

  public override get xProperties(): string[] | undefined {
    // The x- annotations this plugin actually reads from the spec. It reuses the UMS stage's
    // typing annotations and the toolkit-generic lifecycle / association keys; it introduces none
    // of its own. (x-ums-visibility is intentionally omitted — the vocabulary derives visibility
    // from the property enum, not from that annotation.)
    return [
      "x-ums-type",
      "x-ums-implements",
      "x-ums-reverse-relationship",
      "x-abstract",
      "x-association-target",
      "x-introduced-in-version",
      "x-feature-status",
      "x-deprecated-in-version",
    ];
  }
}

export default VocabularyPlugin;
