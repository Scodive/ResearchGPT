export const VERSION = '2.0.0';
export const STAGES = ['sources', 'outline', 'paper', 'review'];
const str = (minLength = 1) => ({ type: 'string', minLength, maxLength: 100000 });
const list = (items, minItems = 0) => ({ type: 'array', items, minItems, maxItems: 500 });
const obj = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const id = { type: 'string', pattern: '^[a-z][a-z0-9-]{0,63}$' };
const strings = () => list(str());
const ids = () => list(id);
const version = { type: 'integer', const: 1 };
export const evidenceSchema = obj({ schemaVersion: version, items: list(obj({ id, description: str(), source: str(), value: str() })) });
const source = obj({
  id, title: str(), authors: list(str(), 1), year: { type: 'integer', minimum: 1600, maximum: 2100 },
  url: str(), doi: { type: ['string', 'null'] }, accessedAt: str(),
  readLevel: { enum: ['full-text', 'abstract', 'metadata'] }, notes: str(),
});
const paragraph = obj({ id, text: str(), kind: { enum: ['background', 'proposal', 'result', 'limitation'] }, citationIds: ids(), evidenceIds: ids() });
const equation = obj({ id, latex: str(), description: str() });
const table = obj({ id, caption: str(), columns: list(str(), 1), rows: list(list(str(), 1), 1), kind: { enum: ['planned', 'result'] }, evidenceIds: ids() });
export const paperSchema = obj({
  schemaVersion: version, title: str(), language: { enum: ['english', 'chinese'] }, abstract: str(),
  status: { enum: ['proposal', 'empirical-draft'] },
  sections: list(obj({ id, title: str(), paragraphs: list(paragraph, 1), equations: list(equation), tables: list(table) }), 3),
  limitations: strings(),
});
const fraction = { type: 'number', minimum: 0, maximum: 1 };
const precisionPlan = {
  ...obj({
    metric: str(), denominatorUnit: str(), independentUnit: str(), assumptions: str(),
    poolPerArm: { type: 'integer', minimum: 1, maximum: 1000000000 },
    testFraction: fraction, eligibleFraction: fraction,
    marginPp: { type: ['number', 'null'], minimum: 0, maximum: 100 }
  }),
  type: ['object', 'null'],
  description: 'Use for a planned equally weighted binary rate with one outcome per denominator unit. State the source or rationale for proposed counts and fractions. Use null for unavailable denominators, weighted metrics or inapplicable designs.'
};
export const schemas = {
  sources: obj({ schemaVersion: version, sources: list(source), searchLog: list(obj({ query: str(), url: str(), outcome: str() })), limitations: strings() }),
  outline: obj({ schemaVersion: version, title: str(), researchQuestion: str(), contribution: str(), precisionPlan, sections: list(obj({ id, title: str(), purpose: str(), citationIds: ids() }), 3) }),
  paper: paperSchema,
  review: obj({ schemaVersion: version, paper: paperSchema, issues: list(obj({ severity: { enum: ['error', 'warning'] }, message: str(), sectionId: { type: ['string', 'null'] } })), limitations: strings() }),
};

// Model replies are retained in attempts/. Canonical artifacts omit duplicate front/back matter
// and manual numbering, which the document renderer owns.
function normalizeLinkedCitations(paper, ledger) {
  if (!ledger?.sources || !Array.isArray(paper?.sections)) return;
  const byId = new Map(ledger.sources.map(s => [s.id, s]));
  const markdownLink = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
  for (const section of paper.sections) for (const paragraph of section.paragraphs || []) {
    if (!Array.isArray(paragraph.citationIds) || typeof paragraph.text !== 'string' || !paragraph.text.includes('](')) continue;
    const urls = new Set();
    for (const id of paragraph.citationIds) {
      const source = byId.get(id);
      if (!source) continue;
      urls.add(source.url);
      if (source.doi) urls.add('https://doi.org/' + source.doi);
      if (source.url.startsWith('https://aclanthology.org/')) urls.add(source.url.replace(/\/$/, '') + '.pdf');
    }
    // Some agents append a second, Markdown bibliography after the sentence.
    // Remove it only when every link already has an explicit citation on this paragraph.
    const tail = paragraph.text.match(/([.!?。！？])\s*((?:\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)\s*)+)$/);
    if (tail && [...tail[2].matchAll(markdownLink)].every(match => urls.has(match[2]))) {
      paragraph.text = paragraph.text.slice(0, tail.index + 1);
    }
    paragraph.text = paragraph.text.replace(markdownLink, (match, label, url) => urls.has(url) ? label : match);
  }
}

export function normalizeStage(stage, value, context = {}) {
  const data = structuredClone(value);
  const tidy = sections => {
    if (!Array.isArray(sections)) return sections;
    return sections.filter(s => !/^(abstract|references|bibliography|摘要|参考文献)$/i.test(String(s.title || '').replace(/^\s*\d+(?:\.\d+)*[.)]\s+/, '').trim()) && !['abstract', 'references', 'bibliography'].includes(s.id)).map(s => ({ ...s, id: ['top', 'verification'].includes(s.id) ? `section-${s.id}` : s.id, title: typeof s.title === 'string' ? s.title.replace(/^\s*\d+(?:\.\d+)*[.)]\s+/, '') : s.title }));
  };
  if (stage === 'outline' || stage === 'paper') data.sections = tidy(data.sections);
  if (stage === 'review' && data.paper) {
    data.paper.sections = tidy(data.paper.sections);
    if (Array.isArray(data.issues)) for (const issue of data.issues) {
      if (['abstract', 'references', 'bibliography'].includes(issue.sectionId)) issue.sectionId = null;
      if (['top', 'verification'].includes(issue.sectionId)) issue.sectionId = `section-${issue.sectionId}`;
    }
  }
  if (stage === 'paper' || stage === 'review') normalizeLinkedCitations(stage === 'paper' ? data : data.paper, context.sources);
  return data;
}

export function validateShape(value, schema, path = '$') {
  const fail = message => { throw new Error(`${path}: ${message}`); };
  if (schema.const !== undefined && value !== schema.const) fail(`expected ${schema.const}`);
  if (schema.enum && !schema.enum.includes(value)) fail(`expected one of ${schema.enum.join(', ')}`);
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (schema.type && !types.some(t => t === 'null' ? value === null : t === 'array' ? Array.isArray(value) : t === 'object' ? value && typeof value === 'object' && !Array.isArray(value) : t === 'integer' ? Number.isInteger(value) : typeof value === t)) fail(`expected ${types.join(' or ')}`);
  if (typeof value === 'string') {
    if (schema.minLength && value.trim().length < schema.minLength) fail('must not be blank');
    if (schema.maxLength && value.length > schema.maxLength) fail('too long');
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail('invalid stable ID');
  }
  if (typeof value === 'number' && ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum))) fail('out of range');
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems || 0) || value.length > (schema.maxItems || Infinity)) fail('invalid number of entries');
    value.forEach((v, i) => validateShape(v, schema.items, `${path}[${i}]`));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) if (!(key in value)) fail(`missing ${key}`);
    for (const key of Object.keys(value)) {
      if (!schema.properties?.[key] && schema.additionalProperties === false) fail(`unknown field ${key}`);
      if (schema.properties?.[key]) validateShape(value[key], schema.properties[key], `${path}.${key}`);
    }
  }
  return value;
}

export function publicUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('Source URL must be an absolute public http(s) URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /^(localhost|127\.|0\.|\[?::1\]?|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) || /(^|\.)example\.(com|org|net)$/.test(url.hostname)) throw new Error('Source URL must be public and must not be a placeholder or credential-bearing URL');
  if ([...url.searchParams.keys()].some(k => /^(key|api[_-]?key|token|access[_-]?token|auth|password|signature)$/i.test(k))) throw new Error('Access-bearing source URLs must not be exported');
  return raw;
}

function unique(items, label) {
  const ids = items.map(i => i.id);
  if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${label} IDs`);
  return new Set(ids);
}

export function validateStage(stage, data, context = {}) {
  if (!schemas[stage]) throw new Error(`Unknown stage: ${stage}`);
  // Older saved outlines predate the optional design calculation. Validate them
  // without rewriting their contents or invalidating downstream checkpoints.
  const shapeInput = stage === 'outline' && data && !Object.hasOwn(data, 'precisionPlan') ? { ...data, precisionPlan: null } : data;
  validateShape(shapeInput, schemas[stage]);
  const sources = stage === 'sources' ? data : context.sources;
  const sourceIds = unique(sources?.sources || [], 'source');
  if (stage === 'sources') {
    if (context.brief?.maxSources && data.sources.length > context.brief.maxSources) throw new Error(`Keep at most ${context.brief.maxSources} sources for this workspace; select the closest supporting works.`);
    if (!data.sources.length && !data.limitations.length) throw new Error('Empty research requires an explicit retrieval limitation');
    for (const s of data.sources) {
      publicUrl(s.url);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s.accessedAt) || !Number.isFinite(Date.parse(s.accessedAt))) throw new Error('Source accessedAt must be YYYY-MM-DD');
      if (s.doi !== null && !/^10\.\d{4,9}\/\S+$/.test(s.doi)) throw new Error('Invalid DOI identifier');
    }
    for (const s of data.searchLog) publicUrl(s.url);
  }
  const checkCites = citations => { for (const citation of citations) if (!sourceIds.has(citation)) throw new Error(`Unknown citation: ${citation}`); };
  if (stage === 'outline') {
    unique(data.sections, 'section');
    data.sections.forEach(s => checkCites(s.citationIds));
  }
  if (stage === 'paper' || stage === 'review') {
    const p = stage === 'review' ? data.paper : data;
    if (context.brief && p.language !== context.brief.language) throw new Error('Manuscript language differs from project language');
    const evidence = context.evidence || { schemaVersion: 1, items: [] };
    validateShape(evidence, evidenceSchema);
    const evidenceIds = unique(evidence.items, 'evidence');
    unique(p.sections, 'section');
    unique(p.sections.flatMap(s => [...s.paragraphs, ...s.equations, ...s.tables]), 'block');
    const checkEvidence = block => {
      for (const eid of block.evidenceIds) if (!evidenceIds.has(eid)) throw new Error(`Unknown result evidence: ${eid}`);
      if (block.kind === 'result' && !block.evidenceIds.length) throw new Error('Result blocks require supplied evidence IDs');
      if (block.kind === 'result' && p.status !== 'empirical-draft') throw new Error('A proposal cannot contain measured result blocks');
    };
    if (p.status === 'empirical-draft' && !evidence.items.length) throw new Error('An empirical draft requires supplied evidence');
    for (const s of p.sections) {
      for (const b of s.paragraphs) { checkCites(b.citationIds); checkEvidence(b); }
      for (const t of s.tables) {
        checkEvidence(t);
        if (t.rows.some(r => r.length !== t.columns.length)) throw new Error(`Table ${t.id} has inconsistent row widths`);
      }
      for (const q of s.equations) {
        // Array column declarations can contain executable TeX. Accept plain alignment only.
        const mathOnly = q.latex.replace(/\\begin\{array\}\{[lcr|]{1,24}\}|\\end\{array\}/g, '')
          .replace(/\\[\\%#]/g, ' ')
          .replace(/\\(?:begin|end)\{(?:aligned|gathered|split|cases|matrix|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|smallmatrix)\}/g, '');
        if (/\\(?:input|include|openin|openout|read|write|immediate|catcode|csname|def|edef|gdef|newcommand|renewcommand|usepackage|documentclass|special|directlua|pdf[a-z]*|href|url|begin|end)\b|\^\^|[%#]/i.test(mathOnly)) throw new Error(`Unsafe TeX in equation ${q.id}`);
        let depth = 0;
        for (const c of q.latex.replace(/\\[{}]/g, '')) { if (c === '{') depth++; if (c === '}' && --depth < 0) throw new Error(`Unbalanced equation ${q.id}`); }
        if (depth !== 0) throw new Error(`Unbalanced equation ${q.id}`);
      }
    }
    if (context.outline && JSON.stringify(p.sections.map(s => s.id)) !== JSON.stringify(context.outline.sections.map(s => s.id))) throw new Error('Manuscript sections must preserve outline IDs and order');
    const revision = context.revision;
    if (revision?.sectionId && revision.baseline) {
      for (const s of revision.baseline.sections) if (s.id !== revision.sectionId && JSON.stringify(s) !== JSON.stringify(p.sections.find(n => n.id === s.id))) throw new Error(`Revision changed an unrelated section: ${s.id}`);
    }
    if (stage === 'review') {
      for (const issue of data.issues) if (issue.sectionId !== null && !p.sections.some(s => s.id === issue.sectionId)) throw new Error(`Review refers to unknown section: ${issue.sectionId}`);
      if (data.issues.some(i => i.severity === 'error')) throw new Error('Review contains unresolved errors; fix the manuscript and review before completion');
    }
  }
  return data;
}
