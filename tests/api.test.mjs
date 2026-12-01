import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveApiConfig, requestCompletion } from '../skills/researchgpt/scripts/lib/api.mjs';
import { runWorkflow } from '../skills/researchgpt/scripts/lib/workflow.mjs';
import { createProject, readJson } from '../skills/researchgpt/scripts/lib/storage.mjs';
import { applyReviewPatch } from '../skills/researchgpt/scripts/lib/api-review.mjs';
import { validateStage } from '../skills/researchgpt/scripts/lib/schema.mjs';

const fixture = JSON.parse(await fs.readFile(new URL('../skills/researchgpt/assets/example.json', import.meta.url)));
const api = { provider: 'deepseek', apiKey: 'fixture-credential-for-tests' };
const response = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const emptyPatch = () => ({ schemaVersion: 1, abstract: null, paragraphs: [], equations: [], tables: [], removeBlockIds: [], paperLimitations: null, issues: [], limitations: [] });

test('API review replaces only explicit blocks, rejects duplicate/unknown edits and preserves final validation', () => {
  const original = fixture.paper.sections[0].paragraphs[0];
  const block = { ...original, text: original.text + ' An edited sentence.' };
  const patch = { ...emptyPatch(), paragraphs: [block], abstract: 'Reviewed abstract.', paperLimitations: ['New limitation.'] };
  const reviewed = applyReviewPatch(fixture.paper, patch);
  assert.equal(reviewed.paper.sections[0].paragraphs[0].text, block.text);
  assert.deepEqual(reviewed.paper.sections.slice(1), fixture.paper.sections.slice(1));
  assert.equal(reviewed.paper.abstract, patch.abstract);
  assert.deepEqual(reviewed.paper.limitations, patch.paperLimitations);
  assert.deepEqual(applyReviewPatch(fixture.paper, emptyPatch()).paper, fixture.paper);
  assert.throws(() => applyReviewPatch(fixture.paper, { ...patch, paragraphs: [block, block] }), /Duplicate review edit/);
  assert.throws(() => applyReviewPatch(fixture.paper, { ...patch, removeBlockIds: [block.id] }), /Duplicate review edit/);
  assert.throws(() => applyReviewPatch(fixture.paper, { ...patch, removeBlockIds: ['unknown'] }), /unknown block/);
  const manuscript = structuredClone(fixture.paper);
  const table = { id: 'score-template', caption: 'Planned result', columns: ['Metric'], rows: [['Pending']], kind: 'planned', evidenceIds: [] };
  manuscript.sections[0].tables.push(table);
  const shortened = applyReviewPatch(manuscript, { ...patch, removeBlockIds: [table.id] });
  assert.ok(!shortened.paper.sections.flatMap(section => section.tables).some(t => t.id === table.id));
  assert.throws(() => applyReviewPatch(fixture.paper, { ...patch, paragraphs: [{ ...block, id: 'unknown' }] }), /unknown block/);
  assert.throws(() => applyReviewPatch(fixture.paper, { ...patch, paper: fixture.paper }), /unknown field/);
  const wrong = applyReviewPatch(fixture.paper, { ...patch, paragraphs: [{ ...block, citationIds: ['absent'] }] });
  assert.throws(() => validateStage('review', wrong, fixture), /Unknown citation/);
  const blocked = applyReviewPatch(fixture.paper, { ...patch, issues: [{ severity: 'error', sectionId: null, message: 'Missing justification.' }] });
  assert.throws(() => validateStage('review', blocked, fixture), /unresolved errors/);
});

test('API presets select their own credential and refuse ambiguous or insecure targets', () => {
  const openai = resolveApiConfig(undefined, { OPENAI_API_KEY: 'openai-fixture' });
  assert.equal(new URL(openai.endpoint).pathname, '/v1/chat/completions');
  assert.equal(openai.model, 'gpt-4.1-mini');
  assert.equal(resolveApiConfig(undefined, { DEEPSEEK_API_KEY: 'deepseek-fixture' }).model, 'deepseek-flash');
  assert.throws(() => resolveApiConfig(undefined, { OPENAI_API_KEY: 'a', DEEPSEEK_API_KEY: 'b' }), /Both/);
  const env = { RESEARCHGPT_BASE_URL: 'https://model.invalid/backend/v1/', RESEARCHGPT_MODEL: 'local', OPENAI_API_KEY: 'wrong-key' };
  assert.throws(() => resolveApiConfig(undefined, env), /valid API key/);
  assert.throws(() => resolveApiConfig({ provider: 'openai' }, env), /valid API key/);
  const custom = resolveApiConfig(undefined, { ...env, RESEARCHGPT_API_KEY: 'its-own-key' });
  assert.equal(custom.endpoint, 'https://model.invalid/backend/v1/chat/completions');
  for (const base of ['http://model.invalid', 'https://username:pw@model.invalid', 'https://model.invalid/?token=secret']) {
    assert.throws(() => resolveApiConfig(undefined, { ...env, RESEARCHGPT_BASE_URL: base }), /HTTPS API base/);
  }
  assert.equal(resolveApiConfig(undefined, { ...env, RESEARCHGPT_BASE_URL: 'http://127.0.0.1:1234/v1', RESEARCHGPT_API_KEY: 'local' }).endpoint, 'http://127.0.0.1:1234/v1/chat/completions');
});

test('API errors preserve status without logging provider bodies or retrying', async t => {
  const config = resolveApiConfig(api);
  const transport = t.mock.method(globalThis, 'fetch', async () => new Response(api.apiKey, { status: 401 }));
  await assert.rejects(requestCompletion(config, 'json'), e => /HTTP 401/.test(e.message) && !e.message.includes(api.apiKey));
  assert.equal(transport.mock.callCount(), 1);
  transport.mock.mockImplementation(async () => response({ choices: [{ finish_reason: 'length' }] }));
  await assert.rejects(requestCompletion(config, 'json'), /truncated/);
  transport.mock.mockImplementation(async () => response({ choices: [{ message: { content: '  ' } }] }));
  await assert.rejects(requestCompletion(config, 'json'), /no JSON content/);
  transport.mock.mockImplementation(async () => response({ choices: [{ message: { content: api.apiKey } }] }));
  await assert.rejects(requestCompletion(config, 'json'), /credential/);
});

test('BYOK workflow retrieves bibliographic records, generates all exports, and resumes without another request', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-api-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const dir = await createProject('测试研究想法', { out: path.join(temp, 'run') });
  const requests = [];
  const expectedQuery = 'citation verification';
  const transport = t.mock.method(globalThis, 'fetch', async (url, request) => {
    const target = new URL(url);
    if (target.hostname === 'api.crossref.org') {
      assert.equal(target.searchParams.get('query.bibliographic'), expectedQuery);
      assert.equal(request.headers.Authorization, undefined);
      return response({ message: { items: [{ DOI: '10.1234/fixture', type: 'proceedings-article', title: ['Fixture Title'], author: [{ family: 'Doe' }], issued: { 'date-parts': [[2020]] } }] } });
    }
    assert.equal(target.hostname, 'api.deepseek.com');
    assert.equal(target.pathname, '/chat/completions');
    assert.equal(request.headers.Authorization, 'Bearer ' + api.apiKey);
    assert.equal(request.redirect, 'error');
    const body = JSON.parse(request.body);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.ok(!request.body.includes(api.apiKey));
    const prompt = body.messages[1].content;
    const stage = ['sources', 'outline', 'paper', 'review'][requests.length];
    requests.push(stage);
    let value = { query: expectedQuery };
    if (stage === 'sources') {
      assert.deepEqual(body.thinking, { type: 'disabled' });
      assert.equal(body.max_tokens, 256);
    } else {
      assert.match(prompt, /Fixture Title/);
      const sources = await readJson(path.join(dir, 'sources.json'));
      value = stage === 'review' ? emptyPatch() : JSON.parse(JSON.stringify(fixture[stage]).replaceAll('ai-scientist-v2', sources.sources[0].id));
    }
    return response({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } });
  });
  const project = await runWorkflow(dir, { agent: 'api', api });
  assert.equal(project.state.status, 'completed');
  assert.deepEqual(requests, ['sources', 'outline', 'paper', 'review']);
  assert.equal((await readJson(path.join(dir, 'sources.json'))).sources[0].readLevel, 'metadata');
  assert.ok((await fs.stat(path.join(dir, 'paper.zip'))).size > 0);
  const attempts = path.join(dir, '.researchgpt/attempts');
  for (const attempt of await fs.readdir(attempts)) {
    const files = path.join(attempts, attempt);
    const metrics = await readJson(path.join(files, 'metrics.json'));
    assert.equal(metrics.usage.total_tokens, 12);
    for (const file of await fs.readdir(files)) assert.ok(!(await fs.readFile(path.join(files, file), 'utf8')).includes(api.apiKey));
  }
  await runWorkflow(dir);
  assert.equal(transport.mock.callCount(), 5);
});
