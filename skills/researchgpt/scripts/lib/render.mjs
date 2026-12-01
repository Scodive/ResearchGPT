import path from 'node:path';
import temml from '../../vendor/temml/temml.mjs';
import { promises as fs } from 'node:fs';
import { atomic, contextFor, hash, inputHash, loadProject, readJson, saveState, stamp, writeJson } from './storage.mjs';
import { publicUrl, validateStage, STAGES } from './schema.mjs';
import { writeZip } from './zip.mjs';
import { precisionCheck } from './precision.mjs';
import { manuscriptLength } from './manuscript-length.mjs';
import { pdfStatus } from './pdf-receipt.mjs';
import { readerStyle } from './reader-style.mjs';
import { readerScript } from './reader-script.mjs';

export const htmlEscape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const texEscape = value => String(value).replace(/[\\{}$&#%_~^]/g, c => ({ '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$', '&': '\\&', '#': '\\#', '%': '\\%', '_': '\\_', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' })[c]).replace(/\r?\n/g, ' ');
const style = readerStyle;

export async function validatedArtifacts(dir) {
  const project = await loadProject(dir);
  const context = { brief: project.brief, evidence: project.evidence };
  for (const stage of STAGES) {
    const value = await readJson(path.join(project.dir, `${stage}.json`));
    validateStage(stage, value, context); context[stage] = value;
  }
  if (hash(context.review.paper) !== hash(context.paper)) throw new Error('Review is stale: its paper differs from paper.json. Review the current manuscript before finalizing.');
  return { ...project, ...context };
}

function bibliography(paper, sources) {
  const byId = new Map(sources.sources.map(source => [source.id, source]));
  const cited = new Set(paper.sections.flatMap(section => section.paragraphs.flatMap(p => p.citationIds)));
  return Array.from(cited, id => byId.get(id));
}

// Keep source collection diagnostics in the evidence ledger. If retrieval failed,
// the manuscript itself still needs to disclose the missing literature.
function manuscriptNotes(paper, review, sources) {
  const groups = [];
  const seen = new Set();
  const zh = paper.language === 'chinese';
  for (const [heading, notes] of [
    [zh ? '研究局限' : 'Study limitations', paper.limitations],
    [zh ? '审阅意见与核查范围' : 'Review findings and scope', [
      ...(review?.issues || []).map(issue => issue.message), ...(review?.limitations || [])
    ]],
    [zh ? '检索缺口' : 'Retrieval gaps', sources?.sources.length === 0 ? sources.limitations : []]
  ]) {
    const items = [];
    for (const note of notes) {
      const wording = note.trim().replace(/\b(?:context\.)?precisionCheck\b/g,
        zh ? '样本量核算' : 'the sample-size calculation');
      const key = wording.normalize('NFC').replace(/\s+/gu, ' ');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      items.push(wording);
    }
    if (items.length) groups.push({ heading, items });
  }
  return groups;
}

// Keep links to source passages alongside the numbered bibliography.
function formatLinks(note, escape, link) {
  let text = '', offset = 0;
  for (const match of note.matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)/g)) {
    let url;
    try { url = new URL(publicUrl(match[2])).href; } catch { continue; }
    text += escape(note.slice(offset, match.index)) + link(escape(match[1]), escape(url));
    offset = match.index + match[0].length;
  }
  return text + escape(note.slice(offset));
}

function renderEquation(equation) {
  const tex = htmlEscape(equation.latex);
  let formula;
  try {
    formula = temml.renderToString(equation.latex, {
      displayMode: true, throwOnError: true, trust: false, maxExpand: 200, maxSize: [20, 20]
    });
  } catch {
    formula = '<pre>' + tex + '</pre>';
  }
  return `<div id="${htmlEscape(equation.id)}" class="equation">${formula}</div><p class="meta">${htmlEscape(equation.description)}</p>`;
}

export function renderHtml({ brief, paper, sources, review, evidence, pdf }) {
  const e = htmlEscape, zh = paper.language === 'chinese';
  const t = (en, cn) => zh ? cn : en;
  const references = bibliography(paper, sources);
  const sourceIndex = new Map(references.map((s, i) => [s.id, i + 1]));
  const linkedHtml = note => formatLinks(note, e, (label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  function renderParagraph(paragraph) {
    const p = paragraph;
    const citations = p.citationIds.map(id => {
      const index = sourceIndex.get(id);
      return `<a href="#ref-${id}" title="${e(references[index - 1].title)}">[${index}]</a>`;
    });
    const evidenceLinks = p.evidenceIds.map(id => `<a href="#evidence-${id}">${id}</a>`);
    return `<div class="paragraph">
      <p class="paragraph-text" id="${p.id}"><span data-prose="${p.id}">${linkedHtml(p.text)}</span>
      ${citations.length ? '<span class="cites">' + citations.join(' ') + '</span>' : ''}
      ${evidenceLinks.length ? '<span class="evidence">' + t('Supplied evidence', '用户提供的证据') + ' · ' + evidenceLinks.join(', ') + '</span>' : ''}</p>
      <textarea hidden class="paragraph-editor" aria-label="${t('Edit paragraph', '编辑段落')} ${p.id}" data-edit-paragraph="${p.id}">${e(p.text)}</textarea>
    </div>`;
  }
  function renderTable(table) {
    const kind = table.kind === 'planned' ? t('Planned', '计划') : t('Supplied results', '用户提供的结果');
    return `<div class="table-scroll"><table id="${table.id}"><caption>${e(table.caption)} · ${kind}</caption>
      <thead><tr>${table.columns.map(c => `<th scope="col">${e(c)}</th>`).join('')}</tr></thead>
      <tbody>${table.rows.map(row => '<tr>' + row.map(c => `<td>${e(c)}</td>`).join('') + '</tr>').join('')}</tbody></table></div>`;
  }
  const sections = paper.sections.map(s => `<section id="${s.id}"><h2>${e(s.title)}</h2>
    ${s.paragraphs.map(renderParagraph).join('')}
    ${s.equations.map(renderEquation).join('')}
    ${s.tables.map(renderTable).join('')}
    <div class="revision-tools" hidden><label for="note-${s.id}">${t('Section note', '章节批注')}</label>
    <textarea id="note-${s.id}" rows="2" data-section="${s.id}"></textarea>
    <button type="button" data-copy="${s.id}">${t('Copy note', '复制批注')}</button></div></section>`).join('');
  const notes = manuscriptNotes(paper, review, sources);
  const sourceList = references.map(s => `<li id="ref-${s.id}"><a href="${e(s.url)}" target="_blank" rel="noopener noreferrer">${e(s.title)}</a><br>${e(s.authors.join(', '))} · ${s.year}<small>${e(s.readLevel)} · ${e(s.accessedAt)}</small></li>`).join('');
  const evidenceList = evidence.items.map(item => `<div id="evidence-${item.id}"><h3>${e(item.id)}</h3><p>${e(item.description)}<br>${e(item.value)}<br><span class="meta">${t('User-provided source', '用户提供的来源')} · ${e(item.source)}</span></p></div>`).join('');
  const label = brief.demo ? t('Illustrative example', '演示样例') : paper.status === 'proposal' ? t('Research proposal · experiments not run', '研究提案 · 实验尚未运行') : t('Empirical draft · supplied evidence', '实证初稿 · 使用所提供证据');
  const date = brief.exampleOrigin ? t('Archived Codex run', 'Codex 运行存档') + ' · ' + e(brief.exampleOrigin.completedOn) : e(brief.createdAt.slice(0, 10));
  return `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; img-src data:; base-uri 'none'; form-action 'none'">
<title>${e(paper.title)} · ResearchGPT</title><style>${style}</style></head><body>
<header><a class="brand" href="#top">ResearchGPT</a></header>
<div class="layout"><nav aria-label="${t('Sections', '章节')}"><strong>${t('Contents', '目录')}</strong>
<a href="#abstract">${t('Abstract', '摘要')}</a>${paper.sections.map(s => `<a href="#${s.id}">${e(s.title)}</a>`).join('')}
${sourceList ? `<a href="#references">${t('References', '参考文献')}</a>` : ''}<a href="#verification">${t('Evidence & limitations', '证据与局限')}</a></nav>
<main><article id="top"><h1>${e(paper.title)}</h1><p class="meta">${label} · ${date}</p>
<div class="actions"><button type="button" id="read-mode" aria-pressed="true">${t('Read', '阅读')}</button><button type="button" id="edit-mode" aria-pressed="false">${t('Edit', '编辑')}</button>
<button type="button" id="download-paper" hidden disabled>${t('Download edited JSON', '下载修改稿')}</button><button type="button" id="save-notes" hidden>${t('Download notes', '下载批注')}</button>
${pdf ? `<a class="button" href="paper.pdf" download>${t('Download PDF', '下载 PDF')}</a>` : ''}
<button type="button" id="print">${t('Print', '打印')}</button><a class="button" href="paper.zip" download>${t('Download project', '下载工程')}</a></div>
<div id="notification" role="status" aria-live="polite"></div><section id="abstract"><h2>${t('Abstract', '摘要')}</h2><p>${e(paper.abstract)}</p></section>
${sections}${sourceList ? `<section id="references"><h2>${t('References', '参考文献')}</h2><ol class="references">${sourceList}</ol></section>` : ''}
<section id="verification"><h2>${t('Evidence & limitations', '证据与局限')}</h2>${notes.map(group => '<h3>' + group.heading + '</h3><ul>' + group.items.map(l => '<li>' + linkedHtml(l) + '</li>').join('') + '</ul>').join('')}${evidenceList}</section>
</article></main></div><script>${readerScript({ id: brief.id, title: paper.title, paper })}</script></body></html>`;
}

function renderTexTable(table, zh) {
  const e = texEscape;
  const caption = e(table.caption) + (table.kind === 'planned'
    ? (zh ? '（计划，尚未测量）' : ' (planned; not measured)')
    : (zh ? '（用户提供的结果）' : ' (supplied results)'));
  const stacked = table.columns.length > 4;
  const columns = stacked ? 2 : table.columns.length;
  const spec = Array(columns).fill(`>{\\raggedright\\arraybackslash}p{\\dimexpr\\linewidth/${columns}-2\\tabcolsep\\relax}`).join('');
  const row = cells => cells.join(' & ') + ' \\\\\n';
  const heading = stacked ? '' : row(table.columns.map(e)) + '\\midrule\n';
  const body = stacked ? table.rows.map(cells => {
    const title = `\\multicolumn{2}{p{\\dimexpr\\linewidth-2\\tabcolsep\\relax}}{\\textbf{${e(table.columns[0])}: ${e(cells[0])}}} \\\\*\n`;
    return title + cells.slice(1).map((value, i) => row([e(table.columns[i + 1]), e(value)])).join('');
  }).join('\\midrule\n') : table.rows.map(cells => row(cells.map(e))).join('');
  return `{\\small\n\\begin{longtable}{${spec}}\n\\caption{${caption}}\\\\\n\\toprule\n${heading}\\endfirsthead\n\\toprule\n${heading}\\endhead\n${body}\\bottomrule\n\\end{longtable}\n}`;
}

export function renderTex(paper, sourceCount, { review, sources, evidence } = {}) {
  const e = texEscape;
  const zh = paper.language === 'chinese';
  const notes = manuscriptNotes(paper, review, sources);
  const evidenceItems = evidence?.items || [];
  const linkedTex = note => formatLinks(note, e, (label, url) => `\\href{${url}}{${label}}`);
  const appendix = notes.map(group =>
    `\\subsection*{${group.heading}}\n${group.items.map(linkedTex).join('\n\n')}`);
  if (evidenceItems.length) {
    appendix.push(`\\subsection*{${zh ? '用户提供的证据' : 'Supplied evidence'}}\n` +
      evidenceItems.map(item => `\\textbf{${e(item.id)}} ${e(item.description)} · ${e(item.value)} · ${e(item.source)}`).join('\n\n'));
  }
  return `${paper.language === 'chinese' ? '\\documentclass[UTF8,fontset=fandol,11pt]{ctexart}' : '\\documentclass[11pt]{article}\n\\usepackage{fontspec}'}
\\usepackage[a4paper,margin=25mm]{geometry}
\\usepackage{amsmath,amssymb,booktabs,array,longtable,adjustbox,xurl,hyperref}
\\setlength{\\emergencystretch}{1.5em}
\\hypersetup{hidelinks}
\\title{${zh ? '\\Large\\bfseries ' : ''}${e(paper.title)}}
\\author{${zh ? 'ResearchGPT 辅助撰写' : 'ResearchGPT-assisted draft'}}
\\date{}
\\begin{document}
\\maketitle
\\noindent\\textit{${paper.status === 'proposal' ? (zh ? '研究提案，实验尚未开展。' : 'Research proposal. Experiments have not been run.') : (zh ? '实证初稿，测量结果来自所提供的证据，仍需独立核查。' : 'Empirical draft based on supplied evidence; requires independent verification.')}}
\\begin{abstract}
${e(paper.abstract)}
\\end{abstract}
${paper.sections.map(s => `\\section{${e(s.title)}}\\label{sec:${s.id}}\n${s.paragraphs.map(p => `${linkedTex(p.text)}${p.citationIds.length ? ` \\cite{${p.citationIds.join(',')}}` : ''}${p.evidenceIds.length ? ` \\textit{[${zh ? '用户提供的证据' : 'Supplied evidence'}: ${e(p.evidenceIds.join(', '))}]}` : ''}`).join('\n\n')}\n${s.equations.map(q => `\\begin{equation}\n\\adjustbox{max width=.90\\linewidth}{$\\displaystyle ${q.latex}$}\n\\label{eq:${q.id}}\n\\end{equation}\n${e(q.description)}`).join('\n')}\n${s.tables.map(table => renderTexTable(table, zh)).join('\n')}`).join('\n\n')}
${appendix.length ? `\\section*{${zh ? '证据与局限' : 'Evidence and limitations'}}\n${appendix.join('\n\n')}` : ''}
${sourceCount ? '{\\small\n\\bibliographystyle{unsrt}\n\\bibliography{references}\n}' : ''}
\\end{document}
`;
}

function renderMarkdown({ brief, paper, review, sources, evidence }, references) {
  const t = (en, zh) => paper.language === 'chinese' ? zh : en;
  const text = ['# ' + paper.title];
  if (brief.exampleOrigin) text.push('> ' + t('Archived Codex run', 'Codex 运行存档') + ' · ' + brief.exampleOrigin.completedOn);
  else if (brief.demo) text.push('> ' + t('Illustrative example', '演示样例'));
  text.push('> ' + (paper.status === 'proposal' ? t('Research proposal; experiments not run.', '研究提案，实验尚未开展。') : t('Empirical draft based on user-supplied evidence.', '实证初稿，依据用户提供的证据。')));
  text.push('## ' + t('Abstract', '摘要'), paper.abstract);
  for (const section of paper.sections) {
    text.push('## ' + section.title);
    for (const p of section.paragraphs) {
      const citations = p.citationIds.length ? ' [' + p.citationIds.join(', ') + ']' : '';
      const origin = p.evidenceIds.length ? ' (' + t('Supplied evidence', '用户提供的证据') + ' · ' + p.evidenceIds.join(', ') + ')' : '';
      text.push(p.text + citations + origin);
    }
    for (const q of section.equations) text.push('$$\n' + q.latex + '\n$$', q.description);
    for (const tb of section.tables) {
      const caption = tb.kind === 'planned' ? t('Planned', '计划') : t('Supplied results', '用户提供的结果');
      const row = values => '| ' + values.map(value => value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ') + ' |';
      text.push(tb.caption + ' (' + caption + ')', [row(tb.columns), row(tb.columns.map(() => '---')), ...tb.rows.map(row)].join('\n'));
    }
  }
  if (references.length) text.push('## ' + t('References', '参考文献'),
    references.map(s => `- [${s.id}] ${s.authors.join(', ')} (${s.year}). ${s.title}. ${s.url}`).join('\n'));
  const notes = manuscriptNotes(paper, review, sources);
  if (notes.length || evidence.items.length) text.push('## ' + t('Evidence and limitations', '证据与局限'));
  for (const group of notes) text.push('### ' + group.heading, group.items.map(item => '- ' + item).join('\n'));
  if (evidence.items.length) text.push('### ' + t('Supplied evidence', '用户提供的证据'),
    evidence.items.map(item => `- [${item.id}] ${item.description} · ${item.value} · ${item.source}`).join('\n'));
  return text.join('\n\n') + '\n';
}

export async function renderProject(dir) {
  const p = await validatedArtifacts(dir), e = texEscape;
  const references = bibliography(p.paper, p.sources);
  const warnings = [...p.sources.limitations, ...p.paper.limitations, ...p.review.limitations, ...p.review.issues.map(i => i.message)];
  const report = { schemaVersion: 1, projectId: p.brief.id, generatedAt: stamp(), demo: p.brief.demo, ...(p.brief.exampleOrigin && { exampleOrigin: p.brief.exampleOrigin }), status: p.paper.status, checks: { schema: 'passed', citationIds: 'resolved', resultEvidenceIds: 'resolved', scientificCorrectness: 'not-independently-verified', citationSupport: 'agent-reviewed-not-independently-verified', pdf: 'not-compiled' }, sources: p.sources.sources, searchLog: p.sources.searchLog, suppliedEvidence: p.evidence.items, limitations: [...new Set(warnings)] };
  if (p.outline.precisionPlan) {
    report.precisionPlan = p.outline.precisionPlan;
    report.precisionCheck = precisionCheck(p.outline.precisionPlan);
  }
  const length = manuscriptLength(p.brief.idea, p.paper);
  if (length) report.manuscriptLength = length;
  const markdown = renderMarkdown(p, references);
  const bib = references.map(s => `@misc{${s.id},\n  title = {${e(s.title)}},\n  author = {${s.authors.map(e).join(' and ')}},\n  year = {${s.year}},\n  howpublished = {\\url{${e(s.url)}}},\n  note = {Accessed ${e(s.accessedAt)}; read level: ${e(s.readLevel)}}${s.doi ? `,\n  doi = {${e(s.doi)}}` : ''}\n}`).join('\n\n') + '\n';
  // Rendering has no model calls or host TeX execution. It can always be repeated from JSON.
  for (const [name, content] of Object.entries({ 'paper.md': markdown, 'main.tex': renderTex(p.paper, references.length, p), 'references.bib': bib })) await atomic(path.join(p.dir, name), content);
  const pdf = await pdfStatus(p.dir);
  await atomic(path.join(p.dir, 'paper.html'), renderHtml({ ...p, pdf: pdf.receipt }));
  report.checks.pdf = pdf.status;
  if (pdf.receipt) report.pdf = pdf.receipt;
  await writeJson(path.join(p.dir, 'evidence-report.json'), report);
  return p;
}

export const EXPORT_FILES = ['brief.json', 'evidence.json', 'sources.json', 'outline.json', 'paper.json', 'review.json', 'paper.md', 'paper.html', 'main.tex', 'references.bib', 'evidence-report.json'];
export async function exportProject(dir) {
  const p = await renderProject(dir);
  const entries = EXPORT_FILES.map(name => ({ name, file: path.join(p.dir, name) }));
  const report = await readJson(path.join(p.dir, 'evidence-report.json'));
  if (report.pdf) entries.push({ name: 'paper.pdf', file: path.join(p.dir, 'paper.pdf') });
  entries.push({ name: 'BUILD.txt', data: 'Compile main.tex with XeLaTeX + BibTeX (for example latexmk -xelatex main.tex) in your own trusted environment. A PDF is included when its saved build record matches the current source and PDF bytes. Evidence and citation support still require verification.\n' });
  await writeZip(path.join(p.dir, 'paper.zip'), entries);
  return p;
}
export async function finishProject(dir) {
  const p = await validatedArtifacts(dir);
  for (const stage of STAGES) if (p.state.stages[stage].status !== 'succeeded' || p.state.stages[stage].outputHash !== hash(p[stage]) || p.state.stages[stage].inputHash !== inputHash(stage, await contextFor(p.dir, stage))) throw new Error(`Checkpoint is stale or missing for ${stage}; run checkpoint --stage ${stage} before finishing`);
  await exportProject(p.dir);
  p.state.status = 'completed'; p.state.completedAt = stamp();
  await saveState(p.dir, p.state);
  return p;
}
