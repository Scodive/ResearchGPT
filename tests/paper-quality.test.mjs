import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateStage } from '../skills/researchgpt/scripts/lib/schema.mjs';
import { EXPORT_FILES, renderTex } from '../skills/researchgpt/scripts/lib/render.mjs';

const example = JSON.parse(await readFile(new URL('../skills/researchgpt/assets/example.json', import.meta.url)));

test('math arrays accept plain alignment and reject programmable column specifications', () => {
  const paper = structuredClone(example.paper);
  const equation = { id: 'procedure', latex: String.raw`\begin{array}{lr}a&b\\c&d\end{array}`, description: 'Two steps' };
  paper.sections[0].equations.push(equation);
  validateStage('paper', paper, example);
  equation.latex = String.raw`\#\{i:y_i=1\}\quad 10\%`;
  validateStage('paper', paper, example);
  equation.latex = String.raw`x\\#1`;
  assert.throws(() => validateStage('paper', paper, example), /Unsafe TeX/);
  equation.latex = String.raw`\begin{array}{>{x}l}a\end{array}`;
  assert.throws(() => validateStage('paper', paper, example), /Unsafe TeX/);
});

test('long comparison tables retain every field in a page-breaking print layout', () => {
  const paper = structuredClone(example.paper);
  paper.sections[0].tables.push({ id: 'systems', caption: 'Comparison', columns: ['System', 'Identity', 'Support', 'Cost', 'Reuse'], rows: [['Baseline', 'Identifier', 'Passage', 'Tokens', 'Documents']], kind: 'planned', evidenceIds: [] });
  const tex = renderTex(paper, 0);
  assert.ok(tex.includes('\\begin{longtable}'));
  assert.ok(tex.includes('\\textbf{System: Baseline}'));
  assert.ok(tex.includes('Reuse & Documents'));
  assert.ok(EXPORT_FILES.includes('evidence.json'));
});

test('uncited retrieval candidates stay in the evidence inventory only', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { createProject } = await import('../skills/researchgpt/scripts/lib/storage.mjs');
  const { runWorkflow } = await import('../skills/researchgpt/scripts/lib/workflow.mjs');
  const temp = await mkdtemp(path.join(tmpdir(), 'researchgpt-refs-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dir = await createProject(example.idea, {out: path.join(temp, 'project')});
  const artifacts = structuredClone(example);
  artifacts.sources.sources.unshift({...artifacts.sources.sources[0], id: 'unrelated', title: 'Irrelevant Candidate'});
  await runWorkflow(dir, {invoke: async (_, stage) => artifacts[stage]});
  for (const filename of ['paper.html','paper.md','references.bib']) {
    assert.doesNotMatch(await readFile(path.join(dir, filename), 'utf8'), /Irrelevant Candidate/);
  }
  assert.doesNotMatch(await readFile(path.join(dir, 'main.tex'), 'utf8'), /\\nocite/);
  assert.match(await readFile(path.join(dir, 'evidence-report.json'), 'utf8'), /Irrelevant Candidate/);
});

test('the offline reader typesets math and retains readable TeX on conversion failure', async () => {
  const { renderHtml } = await import('../skills/researchgpt/scripts/lib/render.mjs');
  const paper = structuredClone(example.paper);
  paper.sections[0].equations = [
    { id: 'fraction', latex: String.raw`\frac{x}{y}`, description: 'A ratio' },
    { id: 'fallback', latex: String.raw`\unknownMathOperator{x}`, description: 'Custom notation' }
  ];
  const html = renderHtml({ ...example, paper, brief: { id: 'sample', createdAt: '2026-12-01', demo: true }, evidence:{items:[]} });
  assert.match(html, /id="fraction" class="equation"><math[^>]+>[\s\S]*?<mfrac/);
  assert.match(html, /id="fallback" class="equation"><pre>\\unknownMathOperator/);
});

test('export preserves a matching PDF receipt and omits a stale PDF', async t => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { createExampleProject } = await import('../skills/researchgpt/scripts/lib/example.mjs');
  const { recordCompiledPdf } = await import('../skills/researchgpt/scripts/lib/pdf-receipt.mjs');
  const { exportProject } = await import('../skills/researchgpt/scripts/lib/render.mjs');
  const temp = await mkdtemp(path.join(tmpdir(), 'researchgpt-pdf-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dir = await createExampleProject(path.join(temp, 'manuscript'));
  const pdf = path.join(dir,'paper.pdf');
  const zip = path.join(dir,'paper.zip');
  await writeFile(pdf, '%PDF-fixture-original');
  await recordCompiledPdf(dir, 'verified-local-build');
  await exportProject(dir);
  assert.ok((await readFile(zip)).includes(Buffer.from('%PDF-fixture-original')));
  await writeFile(pdf, '%PDF-fixture-unverified');
  await exportProject(dir);
  assert.ok(!(await readFile(zip)).includes(Buffer.from('%PDF-fixture-unverified')));
  assert.equal(JSON.parse(await readFile(path.join(dir, 'evidence-report.json'))).checks.pdf, 'stale-pdf');
});

test('registered Markdown citations are rendered once while unmatched source links survive', async () => {
  const { normalizeStage } = await import('../skills/researchgpt/scripts/lib/schema.mjs');
  const source = {id:'citefix', url:'https://aclanthology.org/2025.acl-industry.23/'};
  const paper = structuredClone(example.paper);
  const block = paper.sections[0].paragraphs[0];
  block.citationIds = ['citefix'];
  block.text = '参见 [CiteFix](' + source.url + ') 和 [数据](https://unregistered.org/) 的说明。[CiteFix](https://aclanthology.org/2025.acl-industry.23.pdf)';
  const value = normalizeStage('paper', paper, { sources:{sources:[source]} });
  assert.equal(value.sections[0].paragraphs[0].text, '参见 CiteFix 和 [数据](https://unregistered.org/) 的说明。');
});

test('one-command PDF mode rejects an invalid image before invoking the model', async t => {
  const { tmpdir } = await import('node:os');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const path = await import('node:path');
  const { createProject, loadProject } = await import('../skills/researchgpt/scripts/lib/storage.mjs');
  const { runWorkflow } = await import('../skills/researchgpt/scripts/lib/workflow.mjs');
  const temp = await mkdtemp(path.join(tmpdir(), 'researchgpt-pdf-preflight-'));
  t.after(() => rm(temp, { recursive:true, force:true }));
  const dir = await createProject('test', { out:path.join(temp, 'paper') });
  let calls = 0;
  await assert.rejects(runWorkflow(dir, { image: '--bad', invoke: () => { calls++; } }), /trusted Docker image/);
  assert.equal(calls, 0);
  assert.equal((await loadProject(dir)).state.stages.sources.attempts, 0);
});
