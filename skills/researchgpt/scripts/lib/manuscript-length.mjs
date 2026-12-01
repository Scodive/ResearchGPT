// Only whole-manuscript writing instructions establish a target. Lengths of input
// records, experiments, abstracts and other individual sections do not.
const chineseRequest = /(?:撰写|写|篇幅|全文|字数(?:要求)?|长度要求)(?:一篇|一份|成|为|控制在|约|大约|不超过|不少于|至少|至多|在|\s)*([1-9]\d{0,5})(?:\s*[-–—至到]\s*([1-9]\d{0,5}))?\s*(?:个)?(?:汉字|中文字|字)(?!节|符)(?:左右|以内|以上)?/iu;
const englishRequest = /\b(?:write|draft|compose|word limit|word count|length)(?:[:=]|\s+(?:an?|the|english|chinese|research|short|proposal|manuscript|draft|paper|in|up|to|under|about|approximately|of|at|least|most|no|more|fewer|than|exactly))*[ \s-]+([1-9]\d{0,5})(?:\s*(?:[-–—]|to)\s*([1-9]\d{0,5}))?[\s-]+words?\b/iu;
const sectionSuffix = /^\s*(?:的|of\s+)?(?:中文|英文|简短的|an?\s+)?(?:摘要|引言|导言|结论段|段落|样本|训练文本|abstract\b|introduction\b|paragraph\b|sample\b)/iu;

export function requestedLength(idea = '') {
  for (const [pattern, unit] of [[chineseRequest, 'han-characters'], [englishRequest, 'words']]) {
    const match = pattern.exec(idea);
    if (!match || sectionSuffix.test(idea.slice(match.index + match[0].length))) continue;
    const target = Number(match[1]);
    if (match[2]) {
      const max = Number(match[2]);
      if (max < target) continue;
      return { unit, kind: 'range', min: target, max };
    }
    const phrase = match[0];
    let kind = 'target';
    if (/不超过|至多|以内|\b(?:up to|at most|no more than|word limit)\b/i.test(phrase)) kind = 'maximum';
    else if (/不少于|至少|以上|\b(?:at least|no fewer than)\b/i.test(phrase)) kind = 'minimum';
    else if (/约|左右|\b(?:about|approximately)\b/i.test(phrase)) kind = 'approximate';
    else if (/\bunder\b/i.test(phrase)) kind = 'under';
    return { unit, kind, target };
  }
  return null;
}

export function manuscriptLength(idea, paper) {
  const request = requestedLength(idea);
  if (!request) return null;
  const text = [paper.abstract, ...paper.sections.flatMap(s => s.paragraphs.map(p => p.text))].join('\n');
  const token = request.unit === 'han-characters' ? /\p{Script=Han}/gu : /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
  const actual = text.match(token)?.length || 0;
  return { ...request, scope: 'abstract-and-body-paragraphs', actual };
}

export function lengthInstruction(stage, context) {
  if (stage !== 'paper' && stage !== 'review') return '';
  const request = requestedLength(context.brief?.idea);
  if (!request) return '';
  const unit = request.unit === 'words' ? 'words' : 'Han characters (Chinese ideographs)';
  const target = request.kind === 'range' ? `${request.min}–${request.max}` : `${request.kind} ${request.target}`;
  const measured = stage === 'review' && context.paper ? manuscriptLength(context.brief.idea, context.paper) : null;
  const feedback = measured ? ` The current draft measures ${measured.actual} ${unit}.` : '';
  return `\nRequested manuscript length: ${target} ${unit}, counting the abstract and section paragraphs.${feedback} Follow the requested length when writing or revising. To shorten, remove repeated motivation and combine redundant sentences. Preserve the operative method, strongest comparator, test criterion, citations and key limitation.`;
}
