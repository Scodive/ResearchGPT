import { requestedLength } from './manuscript-length.mjs';

// Format instructions are optional. Ordinary topic words such as "short-term" do not imply a short draft.
const shortDraft = /短(?:篇)?(?:论文|提案|稿)|简短的?(?:中文|英文)?(?:论文|提案|研究计划)|\b(?:short|brief|compact) (?:research )?(?:paper|proposal|manuscript|draft)\b/i;
function requestsShortLength(idea) {
  const request = requestedLength(idea);
  if (!request || request.kind === 'minimum') return false;
  const target = request.kind === 'range' ? request.max : request.target;
  return target <= (request.unit === 'han-characters' ? 1000 : 800);
}
const broadReview = /全面(?:检索|调研|综述)|系统(?:性)?(?:检索|综述)|不限(?:篇数|来源)|\b(?:systematic|comprehensive|exhaustive) (?:literature )?(?:review|search|survey)\b/i;
// Count only requests about the bibliography; quantities in a research hypothesis
// or benchmark description describe data and should not restrict literature retrieval.
const citationCount = /(?:围绕|引用|查阅|检索|参考|收录|纳入|cite|consult|include|focus on|with|use)\s*(?:(至少|不少于|at least|no fewer than)\s*|(?:最多|至多|仅|约|up to|at most|only|about)\s*)?(\d{1,3})(?:\s*(?:[-–—~至到]|to)\s*(\d{1,3}))?\s*(?:篇(?:[^，。；、,.;\n]{0,10})?(?:论文|研究|文献|资料)|条(?:引用|参考文献)|(?:primary\s+)?(?:sources?|papers?|references?|studies)\b)/gi;
const numericMinimum = /(?:至少|不少于|at least|no fewer than)\s*(\d+)\s*(?:篇|条参考文献|(?:primary\s+)?(?:sources?|papers?|references?|studies)\b)/gi;
const lowerBound = /(?:至少|不少于)\s*(?:\d+|[一二两三四五六七八九十百数]+)篇|(?:at least|no fewer than)\s+(?:\d+|[a-z]+)\s+(?:primary\s+)?(?:sources?|papers?|references?|studies)\b/i;
const fewSources = /(?:围绕|引用|查阅|检索|参考)\s*(?:两三|二三|2\s*[-至到]\s*3)篇|\b(?:two or three|two to three) (?:primary )?(?:papers?|studies|sources?)\b/i;


export function parseSourceLimit(value) {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1 || Number(value) > 500) {
    throw new Error('--max-sources must be an integer from 1 to 500.');
  }
  return Number(value);
}

export function researchBudget(brief = {}) {
  const idea = brief.idea || '';
  let limit;
  if (brief.maxSources !== undefined) limit = parseSourceLimit(brief.maxSources);
  else {
    // Multiple numerical instructions may refer to different parts of the paper.
    // Keep enough capacity to satisfy the largest one; the host reads their full wording.
    const requested = [...idea.matchAll(citationCount)].map(m => {
      const n = Number(m[3] || m[2]);
      return m[1] ? Math.max(12, n + 2) : n;
    });
    for (const m of idea.matchAll(numericMinimum)) requested.push(Math.max(12, Number(m[1]) + 2));
    if (requested.length) limit = Math.max(1, Math.min(500, Math.max(...requested)));
    else if (broadReview.test(idea) || lowerBound.test(idea)) limit = 20;
    else limit = (shortDraft.test(idea) || requestsShortLength(idea) || fewSources.test(idea)) ? 3 : 10;
  }
  return { maxSources: limit, maxLookups: limit <= 3 ? 2 * limit : Math.ceil(limit * 1.6) };
}

export function retrievalInstructions(stage, brief, api) {
  if (api) return '';
  const { maxSources, maxLookups } = researchBudget(brief);
  if (stage === 'sources') return `\nRetrieval budget for this task: retain at most ${maxSources} primary sources and make at most ${maxLookups} literature search/open calls in total. Treat these as ceilings. Begin with the closest prior method and a relevant evaluation source. Stop once the central claims and comparator are supported, or either ceiling is reached. If coverage remains incomplete, record the missing comparison or evidence in limitations. Honour narrower instructions in the idea.`;
  if (stage === 'review') return '\nReview the sources and locators already in the ledger. Do not repeat a literature search. Only reopen a recorded primary source to resolve a specific, decision-changing discrepancy. Use at most two such lookups and record any remaining uncertainty.';
  return '\nUse the saved source ledger for this stage. Keep outstanding literature questions in limitations.';
}
