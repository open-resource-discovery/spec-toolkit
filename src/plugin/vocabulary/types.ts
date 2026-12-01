import type { SpecJsonSchemaRootWithUmsSupport, SpecJsonSchemaWithUmsSupport } from "../ums/types.js";

/**
 * The vocabulary plugin is the third stage of the `spec -> UMS -> KG` pipeline and therefore consumes
 * the same `x-ums-*` annotated input as the UMS plugin. The input types are reused from there so the
 * two stages cannot drift apart.
 */
export type { SpecJsonSchemaRootWithUmsSupport, SpecJsonSchemaWithUmsSupport };
