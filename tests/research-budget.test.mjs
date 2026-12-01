import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { researchBudget } from '../skills/researchgpt/scripts/lib/research-budget.mjs';
import { promptFor } from '../skills/researchgpt/scripts/lib/agent.mjs';
import { contextFor, createProject } from '../skills/researchgpt/scripts/lib/storage.mjs';
import { retrieveSources } from '../skills/researchgpt/scripts/lib/literature.mjs';

test('short-format requests, explicit scope and broad surveys have distinct budgets', () => {
  const budget = idea => researchBudget({ idea }).maxSources;
  assert.equal(budget('请围绕两三篇最相关的原始研究，写约800字的中文短论文提案'), 3);
  assert.equal(budget('写约800字中文研究提案'), 3);
  assert.equal(budget('Write a 750-word research proposal'), 3);
  assert.equal(budget('Draft a proposal on predicting the next 500 words.'), 10);
  assert.equal(budget('评估模型对800字文本的理解并调研可用方法'), 10);
  assert.equal(budget('撰写5000字的研究提案'), 10);
  assert.equal(budget('写约800字中文研究提案，系统性综述现有评估'), 20);
  assert.equal(budget('写约800字中文研究提案，引用15篇文献'), 15);
  assert.equal(budget('Write a short proposal with 15 primary sources'), 15);
  assert.ok(budget('写一篇短稿，全面检索短时记忆文献') > 3);
  assert.ok(budget('A short paper: consult at least 12 papers') >= 12);
  assert.ok(budget('A short proposal covering at least ten references') >= 10);
  assert.ok(budget('请写短稿，但至少30篇参考文献') >= 30);
  assert.equal(budget('Can agents distinguish claims across 3 papers?'), 10);
  assert.equal(budget('Can agents summarize short-term memory studies?'), 10);
  assert.equal(researchBudget({idea: '短稿', maxSources: 18}).maxSources, 18);
  for (const bad of [0, -1, 501, '2.5']) assert.throws(() => researchBudget({maxSources:bad}), /1 to 500/);
});

test('a workspace retains explicit budgets in CLI and Skill stage prompts', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'researchgpt-budget-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const project = await createProject('a short paper', {out:path.join(dir,'project'),'max-sources':'5'});
  const context = await contextFor(project, 'sources');
  assert.equal(context.brief.maxSources, 5);
  assert.match(promptFor('sources', context), /at most 5 primary sources and make at most 8/);
  assert.match(promptFor('review', context), /Only reopen a recorded primary source/);
});

test('the API caps both catalog rows requested and retained records', async () => {
  const item = { title:['Method'], author:[{family:'Author'}], type:'journal-article', issued:{'date-parts':[[2024]]} };
  const fetchImpl = async url => {
    assert.equal(url.searchParams.get('rows'), '6');
    return Response.json({message:{items:Array.from({length:9}, (_,i)=>({...item, DOI:'10.1234/test'+i}))}});
  };
  const result = await retrieveSources('verification', {maxSources:3, fetchImpl});
  assert.equal(result.sources.length, 3);
});

test('new source ledgers enforce their stored cap without invalidating old workspaces', async () => {
  const { validateStage } = await import('../skills/researchgpt/scripts/lib/schema.mjs');
  const { readFile } = await import('node:fs/promises');
  const sample = JSON.parse(await readFile(new URL('../skills/researchgpt/assets/example.json', import.meta.url)));
  const ledger = { ...sample.sources, sources: ['a','b','c','d'].map(id => ({ ...sample.sources.sources[0], id })) };
  assert.throws(() => validateStage('sources', ledger, { brief:{ maxSources:3 } }), /at most 3/);
  validateStage('sources', ledger, { brief:{ idea:'short paper' } });
  assert.match(promptFor('sources', { brief:{ idea:'short paper' }}), /"maxItems":3/);
});
