import { paperSchema, schemas, validateShape } from './schema.mjs';

const section = paperSchema.properties.sections.items.properties;
const properties = {
  schemaVersion: schemas.review.properties.schemaVersion,
  abstract: { ...paperSchema.properties.abstract, type: ['string', 'null'] },
  paragraphs: { ...section.paragraphs, minItems: 0 },
  equations: section.equations,
  tables: section.tables,
  removeBlockIds: { type: 'array', items: section.paragraphs.items.properties.id, maxItems: 500 },
  paperLimitations: { ...paperSchema.properties.limitations, type: ['array', 'null'] },
  issues: schemas.review.properties.issues,
  limitations: schemas.review.properties.limitations,
};
export const reviewPatchSchema = { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };

export const reviewPatchTask = 'Review the supplied manuscript for scientific logic, attribution, sources, unsupported empirical claims, and clarity. Return a compact JSON edit list. Review every section, but return only blocks that require changes. Each changed block must be a complete replacement with its exact existing ID, including its citations and evidence IDs. Use empty arrays for unchanged paragraphs, equations and tables. List redundant blocks in removeBlockIds; retain at least one paragraph per section. Set abstract and paperLimitations to null to preserve them, or supply replacement values. Preserve section IDs and order. Explain unresolved issues; use severity error for any uncorrected substantive error. Use limitations for limits of the review. Do not repeat the full manuscript or return a paper field.';

export function applyReviewPatch(manuscript, patch) {
  validateShape(patch, reviewPatchSchema);
  const paper = structuredClone(manuscript);
  const remove = new Set(patch.removeBlockIds);
  if (remove.size !== patch.removeBlockIds.length) throw new Error('Duplicate review deletion');
  if (patch.abstract !== null) paper.abstract = patch.abstract;
  if (patch.paperLimitations !== null) paper.limitations = patch.paperLimitations;
  for (const kind of ['paragraphs', 'equations', 'tables']) {
    const edits = new Map();
    for (const block of patch[kind]) {
      if (edits.has(block.id) || patch.removeBlockIds.includes(block.id)) throw new Error(`Duplicate review edit for ${block.id}`);
      edits.set(block.id, block);
    }
    for (const section of paper.sections) {
      section[kind] = section[kind].filter(block => !remove.delete(block.id)).map(block => {
        const replacement = edits.get(block.id);
        if (!replacement) return block;
        edits.delete(block.id);
        return replacement;
      });
    }
    if (edits.size) throw new Error(`Review edited an unknown block in ${kind}: ${edits.keys().next().value}`);
  }
  if (remove.size) throw new Error(`Review removed an unknown block: ${remove.keys().next().value}`);
  return { schemaVersion: 1, paper, issues: patch.issues, limitations: patch.limitations };
}
