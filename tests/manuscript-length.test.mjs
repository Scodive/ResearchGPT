import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promptFor } from '../skills/researchgpt/scripts/lib/agent.mjs';
import { createProject } from '../skills/researchgpt/scripts/lib/storage.mjs';
import { runWorkflow } from '../skills/researchgpt/scripts/lib/workflow.mjs';
import { manuscriptLength, requestedLength } from '../skills/researchgpt/scripts/lib/manuscript-length.mjs';

test('only explicit manuscript lengths trigger measurement, with ranges and direction preserved', () => {
  assert.deepEqual(requestedLength('写约800字中文研究提案。每组600条样本'), { unit:'han-characters', kind:'approximate', target:800 });
  assert.deepEqual(requestedLength('Please write a 650–800-word short paper.'), { unit:'words', kind:'range', min:650, max:800 });
  assert.equal(requestedLength('Write at least 1200 words about attribution.').kind, 'minimum');
  assert.equal(requestedLength('字数不超过800字').kind, 'maximum');
  for (const text of ['评估800字测试样本。', 'Write a study on 800-word samples.', 'Write a 200-word abstract.', '写200字的摘要。', '写800字节的解析器']) {
    assert.equal(requestedLength(text), null);
  }
});

test('paper and review prompts share scope and API/Codex receive actual draft counts', () => {
  const brief = { idea:'写约800字中文研究提案' };
  const paper = { abstract:'科学。', sections:[{title:'标题', paragraphs:[{text:'方法与局限。'}], tables:[{caption:'表格'}] }], limitations:['附注'] };
  assert.deepEqual(manuscriptLength(brief.idea, paper), { unit:'han-characters', kind:'approximate', target:800, scope:'abstract-and-body-paragraphs', actual:7 });
  for (const api of [true,false]) {
    assert.match(promptFor('paper', { brief }, {api}), /approximate 800 Han characters/);
    assert.match(promptFor('review', { brief, paper }, {api}), /current draft measures 7 Han characters/);
  }
  const en = { abstract:'Evidence-linked methods.', sections:[{paragraphs:[{text:"They don't overclaim."}]}] };
  assert.equal(manuscriptLength('Write a 200-word paper', en).actual, 5);
});

test('the evidence report measures the final reviewed prose and records unmet targets', async t => {
  const temp = await mkdtemp(path.join(tmpdir(), 'researchgpt-length-'));
  t.after(() => rm(temp, {recursive:true,force:true}));
  const dir = await createProject('写约800字中文研究提案', {language:'chinese',out:path.join(temp,'paper')});
  const fixture = JSON.parse(await readFile(new URL('../skills/researchgpt/assets/example.json',import.meta.url)));
  fixture.paper.language = 'chinese';
  fixture.paper.abstract = '原稿。';
  fixture.review.paper = structuredClone(fixture.paper);
  fixture.review.paper.abstract = '甲'.repeat(1159);
  await runWorkflow(dir, { invoke:async (_,stage) => fixture[stage] });
  const report = JSON.parse(await readFile(path.join(dir,'evidence-report.json'),'utf8'));
  assert.equal(report.manuscriptLength.target, 800);
  assert.equal(report.manuscriptLength.actual, 1159);
  assert.equal(report.manuscriptLength.scope, 'abstract-and-body-paragraphs');
});
