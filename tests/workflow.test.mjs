import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProject, readJson, writeJson, checkpoint, loadProject, withLock } from '../skills/researchgpt/scripts/lib/storage.mjs';
import { runWorkflow, reviseProject, historyProject, restoreProject } from '../skills/researchgpt/scripts/lib/workflow.mjs';
import { finishProject } from '../skills/researchgpt/scripts/lib/render.mjs';
import { normalizeStage, validateStage } from '../skills/researchgpt/scripts/lib/schema.mjs';
import { adapterCommand, observeCodexEvent, parseResponse, runProcess } from '../skills/researchgpt/scripts/lib/agent.mjs';
import { installSkill } from '../skills/researchgpt/scripts/lib/install.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const example = JSON.parse(await fs.readFile(path.join(root, 'skills/researchgpt/assets/example.json'), 'utf8'));
const copy = value => structuredClone(value);
async function workspace(t, options = {}) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  return createProject(example.idea, { out: path.join(temp, 'paper'), ...options });
}
const fake = async (_, stage) => copy(example[stage]);

test('full workflow produces readable, editable artifacts and a real ZIP', async t => {
  const dir = await workspace(t);
  await runWorkflow(dir, { invoke: fake });
  assert.equal((await loadProject(dir)).state.status, 'completed');
  const html = await fs.readFile(path.join(dir, 'paper.html'), 'utf8');
  assert.match(html, /experiments not run/);
  assert.match(html, /ref-ai-scientist-v2/);
  assert.match(html, /data-section="method"/);
  const zip = await fs.readFile(path.join(dir, 'paper.zip'));
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.includes(Buffer.from('references.bib')));
  assert.ok(!zip.includes(Buffer.from('prompt.txt')));
  assert.ok(!zip.includes(Buffer.from('diagnostics.log')));
  assert.equal((await readJson(path.join(dir, 'evidence-report.json'))).checks.scientificCorrectness, 'not-independently-verified');
});

test('failed stage preserves valid earlier outputs and resume skips them', async t => {
  const dir = await workspace(t), calls = [];
  await assert.rejects(runWorkflow(dir, { invoke: async (p, s) => { calls.push(s); if (s === 'paper') throw new Error('provider unavailable'); return fake(p, s); } }), /paper failed/);
  assert.equal((await loadProject(dir)).state.status, 'failed');
  assert.equal((await loadProject(dir)).state.stages.outline.status, 'succeeded');
  const resumed = [];
  await runWorkflow(dir, { invoke: async (p, s) => { resumed.push(s); return fake(p, s); } });
  assert.deepEqual(resumed, ['paper', 'review']);
  const recovered = (await loadProject(dir)).state.stages.paper;
  assert.equal(recovered.attempts, 2);
  assert.equal(recovered.error, undefined);
  assert.equal(recovered.failedAt, undefined);
  const noCalls = [];
  await runWorkflow(dir, { invoke: async (p, s) => { noCalls.push(s); return fake(p, s); } });
  assert.deepEqual(noCalls, []);
});

test('review refinements are checkpointed without causing another model call on resume', async t => {
  const dir = await workspace(t);
  await runWorkflow(dir, { invoke: async (p, s) => { const result = await fake(p, s); if (s === 'review') result.paper.abstract += ' Reviewed for clarity.'; return result; } });
  assert.match((await readJson(path.join(dir, 'paper.json'))).abstract, /Reviewed for clarity/);
  await runWorkflow(dir, { invoke: () => { throw new Error('must not be called'); } });
});

test('result claims require supplied evidence, and unknown citations fail', () => {
  const data = copy(example.paper), context = { sources: example.sources, outline: example.outline };
  data.sections[2].paragraphs[0].kind = 'result';
  assert.throws(() => validateStage('paper', data, context), /require supplied evidence/);
  data.sections[2].paragraphs[0].kind = 'proposal'; data.sections[0].paragraphs[0].citationIds = ['made-up'];
  assert.throws(() => validateStage('paper', data, context), /Unknown citation/);
  data.status = 'empirical-draft';
  assert.throws(() => validateStage('paper', data, context), /requires supplied evidence/);
});

test('unresolved review errors block completion and preserve the previous successful paper', async t => {
  const dir = await workspace(t); await runWorkflow(dir, { invoke: fake });
  const before = await fs.readFile(path.join(dir, 'paper.json'), 'utf8');
  const bad = copy(example.review); bad.paper.title = 'Replacement'; bad.issues.push({ severity: 'error', message: 'Unsupported conclusion', sectionId: null });
  await assert.rejects(checkpoint(dir, 'review', bad), /unresolved errors/);
  assert.equal(await fs.readFile(path.join(dir, 'paper.json'), 'utf8'), before);
});

test('scoped revision forbids unrelated section edits and can restore previous text', async t => {
  const dir = await workspace(t); await runWorkflow(dir, { invoke: fake });
  await reviseProject(dir, 'method', 'Clarify the validator');
  const bad = copy(example.paper); bad.sections[0].paragraphs[0].text = 'Unrelated change';
  await assert.rejects(checkpoint(dir, 'paper', bad), /unrelated section/);
  const good = copy(example.paper); good.sections[2].paragraphs[0].text += ' Validation is deterministic.';
  await checkpoint(dir, 'paper', good);
  const review = copy(example.review); review.paper = good; await checkpoint(dir, 'review', review); await finishProject(dir);
  const history = await historyProject(dir); assert.ok(history.length);
  await restoreProject(dir, history.at(-1).id); await finishProject(dir);
  assert.deepEqual(await readJson(path.join(dir, 'paper.json')), example.paper);
});

test('tampered source metadata invalidates downstream checkpoints on resume', async t => {
  const dir = await workspace(t); await runWorkflow(dir, { invoke: fake });
  const sources = copy(example.sources); sources.sources[0].title += ' modified'; await writeJson(path.join(dir, 'sources.json'), sources);
  const calls = []; await runWorkflow(dir, { invoke: async (p, s) => { calls.push(s); return fake(p, s); } });
  assert.deepEqual(calls, ['sources', 'outline', 'paper', 'review']);
});

test('overlapping runs are refused and locks are released after errors', async t => {
  const dir = await workspace(t);
  await withLock(dir, async () => { await assert.rejects(withLock(dir, async () => {}), /active run/); });
  await assert.rejects(withLock(dir, async () => { throw new Error('failure'); }), /failure/);
  await withLock(dir, async () => {});
});

test('credential-bearing URLs and unsafe TeX are rejected; prose is escaped', async t => {
  const sources = copy(example.sources); sources.sources[0].url = 'https://arxiv.org/?api_key=secret';
  assert.throws(() => validateStage('sources', sources), /Access-bearing/);
  const paper = copy(example.paper); paper.sections[2].equations = [{ id: 'eq-one', latex: '\\input{/etc/passwd}', description: 'bad' }];
  assert.throws(() => validateStage('paper', paper, { sources: example.sources, outline: example.outline }), /Unsafe TeX/);
  const dir = await workspace(t);
  await runWorkflow(dir, { invoke: async (p, s) => { const v = await fake(p, s); if (s === 'paper') v.sections[0].paragraphs[0].text = '<script>steal()</script>'; if (s === 'review') v.paper.sections[0].paragraphs[0].text = '<script>steal()</script>'; return v; } });
  const html = await fs.readFile(path.join(dir, 'paper.html'), 'utf8');
  assert.ok(!html.includes('<script>steal()'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('source and table contract errors are meaningful', () => {
  assert.throws(() => validateStage('sources', { schemaVersion: 1, sources: [], searchLog: [], limitations: [] }), /retrieval limitation/);
  const paper = copy(example.paper); paper.sections[0].tables = [{ id: 'table-one', caption: 'Plan', columns: ['a', 'b'], rows: [['one']], kind: 'planned', evidenceIds: [] }];
  assert.throws(() => validateStage('paper', paper, { sources: example.sources }), /row widths/);
});

test('model front matter and numbering are normalized without changing scientific prose', () => {
  const draft = copy(example.paper);
  draft.sections.unshift({ ...copy(draft.sections[0]), id: 'abstract', title: 'Abstract' });
  draft.sections[1].title = '1. Introduction';
  const normalized = normalizeStage('paper', draft);
  assert.equal(normalized.sections.length, example.paper.sections.length);
  assert.deepEqual(normalized, example.paper);
  assert.equal(draft.sections[0].id, 'abstract');
});

test('structured Codex events expose actual usage and safe progress only', () => {
  assert.deepEqual(observeCodexEvent({ type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 300, secret: 'do not copy' } }), { usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 300 } });
  assert.deepEqual(observeCodexEvent({ type: 'item.started', item: { type: 'web_search', query: 'private research text' } }), { message: 'searching literature' });
});

test('mathematical aligned environments are allowed without enabling file-reading environments', () => {
  const paper = copy(example.paper);
  paper.sections[2].equations = [{ id: 'eq-one', latex: '\\begin{aligned}a&=b+c\\\\d&=e\\end{aligned}', description: 'Aligned equations' }];
  assert.doesNotThrow(() => validateStage('paper', paper, { sources: example.sources, outline: example.outline }));
  paper.sections[2].equations[0].latex = '\\begin{filecontents}{secret}bad\\end{filecontents}';
  assert.throws(() => validateStage('paper', paper, { sources: example.sources }), /Unsafe TeX/);
});

test('host arguments are shell-free and prompts use stdin', async () => {
  const c = adapterCommand('codex', '/tmp/a b/schema.json', '/tmp/a b/response.json');
  assert.equal(c.args.at(-1), '-'); assert.ok(c.args.includes('read-only'));
  const d = adapterCommand('dsh', 's', 'o'); assert.deepEqual(d.args.slice(0, 3), ['headless', '--permission-mode', 'read-only']);
  const payload = 'idea $(touch /tmp/do-not-run) `echo secret`';
  const result = await runProcess(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { input: payload });
  assert.equal(result.stdout, payload);
  assert.deepEqual(parseResponse('```json\n{"ok":true}\n```'), { ok: true });
  assert.throws(() => parseResponse('partial {'), /complete JSON/);
});

test('timeout kills the process and reports a recoverable failure', async () => {
  await assert.rejects(runProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeoutMs: 30 }), /deadline/);
});

test('streamed Chinese output survives a UTF-8 sequence split across chunks', async () => {
  const result = await runProcess(process.execPath, ['-e', "const b=Buffer.from('研究与论文');process.stdout.write(b.subarray(0,1));setTimeout(()=>process.stdout.write(b.subarray(1)),20)"]);
  assert.equal(result.stdout, '研究与论文');
});

test('Chinese manuscript and supplied empirical evidence render with explicit provenance', async t => {
  const dir = await workspace(t, { language: 'chinese' });
  const evidence = { schemaVersion: 1, items: [{ id: 'run-one', description: 'Test-only supplied measurement', source: 'unit fixture', value: '81%' }] };
  await writeJson(path.join(dir, 'evidence.json'), evidence);
  const manuscript = copy(example.paper); manuscript.language = 'chinese'; manuscript.status = 'empirical-draft'; manuscript.title = '证据可追溯的研究稿件';
  manuscript.sections[2].paragraphs[0] = { id: 'method-p1', text: '测试输入提供的结果是 81%，未独立核实。', kind: 'result', citationIds: [], evidenceIds: ['run-one'] };
  await runWorkflow(dir, { invoke: async (p, s) => { if (s === 'paper') return copy(manuscript); if (s === 'review') return { ...copy(example.review), paper: copy(manuscript) }; return fake(p, s); } });
  assert.match(await fs.readFile(path.join(dir, 'main.tex'), 'utf8'), /ctexart/);
  assert.match(await fs.readFile(path.join(dir, 'paper.html'), 'utf8'), /用户提供的证据/);
  assert.equal((await readJson(path.join(dir, 'evidence-report.json'))).suppliedEvidence[0].value, '81%');
});

test('offline retrieval limitation produces a proposal without a broken empty bibliography', async t => {
  const dir = await workspace(t), data = copy(example);
  data.sources = { schemaVersion: 1, sources: [], searchLog: [], limitations: ['Research tools unavailable in this test.'] };
  data.outline.sections.forEach(s => s.citationIds = []);
  data.paper.sections.forEach(s => s.paragraphs.forEach(p => p.citationIds = []));
  data.review.paper = copy(data.paper);
  await runWorkflow(dir, { invoke: async (_, s) => copy(data[s]) });
  assert.ok(!(await fs.readFile(path.join(dir, 'main.tex'), 'utf8')).includes('\\bibliography{'));
  assert.match(await fs.readFile(path.join(dir, 'paper.html'), 'utf8'), /Research tools unavailable/);
});

test('skill installation is self-contained, idempotent, and refuses overwrite', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-install-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const out = path.join(temp, '.agents/skills/researchgpt');
  assert.equal((await installSkill({ out })).changed, true);
  const help = await runProcess(process.execPath, [path.join(out, 'scripts/researchgpt.mjs'), '--help']);
  assert.match(help.stdout, /ResearchGPT 2.0.0/);
  assert.equal((await installSkill({ out })).changed, false);
  await fs.appendFile(path.join(out, 'SKILL.md'), '\nUser modification\n');
  await assert.rejects(installSkill({ out }), /not overwritten/);
});

test('invalid evidence import cannot erase an existing output directory', async t => {
  const dir = await workspace(t); await fs.writeFile(path.join(dir, 'user.txt'), 'keep');
  await assert.rejects(createProject('idea', { out: dir, evidence: '/missing.json' }), /already exists/);
  assert.equal(await fs.readFile(path.join(dir, 'user.txt'), 'utf8'), 'keep');
});

test('changed evidence cannot be finalized against old input checkpoints', async t => {
  const dir = await workspace(t); await runWorkflow(dir, { invoke: fake });
  await writeJson(path.join(dir, 'evidence.json'), { schemaVersion: 1, items: [{ id: 'run-one', description: 'Updated input', source: 'user log', value: 'Actual supplied value' }] });
  await assert.rejects(finishProject(dir), /stale or missing/);
});

test('installed CLI works through an npm-style executable symlink', { skip: process.platform === 'win32' }, async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-bin-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const bin = path.join(temp, 'researchgpt'); await fs.symlink(path.join(root, 'skills/researchgpt/scripts/researchgpt.mjs'), bin);
  const result = await runProcess(process.execPath, [bin, '--version']); assert.equal(result.stdout.trim(), '2.0.0');
});

test('real subprocess CLI orchestration accepts Codex and DSH contracts without a model call', { skip: process.platform === 'win32' }, async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-adapter-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const stub = `#!${process.execPath}\nimport fs from 'node:fs';\nlet input='';for await(const chunk of process.stdin)input+=chunk;const stage=input.match(/ResearchGPT v2 — (\\w+) stage/)[1];const fixture=JSON.parse(fs.readFileSync(process.env.RESEARCHGPT_TEST_FIXTURE,'utf8'));const data=JSON.stringify(fixture[stage]);const i=process.argv.indexOf('--output-last-message');if(i>=0)fs.writeFileSync(process.argv[i+1],data);else process.stdout.write(data);\n`;
  for (const agent of ['codex', 'dsh']) {
    const file = path.join(temp, agent); await fs.writeFile(file, stub, { mode: 0o755 });
    const out = path.join(temp, `paper ${agent}`);
    const result = await runProcess(process.execPath, [path.join(root, 'skills/researchgpt/scripts/researchgpt.mjs'), 'An idea with $() and quotes', '--agent', agent, '--out', out], { timeoutMs: 15000, env: { ...process.env, PATH: temp + path.delimiter + process.env.PATH, RESEARCHGPT_TEST_FIXTURE: path.join(root, 'skills/researchgpt/assets/example.json') } });
    assert.equal(JSON.parse(result.stdout).status, 'completed');
    assert.equal((await loadProject(out)).state.agent, agent);
  }
});
